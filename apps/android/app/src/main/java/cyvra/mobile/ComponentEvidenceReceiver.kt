package cyvra.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.util.DisplayMetrics
import cyvra.mobile.core.AndroidComponentEvidencePayload
import cyvra.mobile.core.ComponentBatteryExtras
import cyvra.mobile.core.ComponentDisplayMetrics
import cyvra.mobile.core.FeatureFact
import cyvra.mobile.core.PermissionFact
import cyvra.mobile.core.S1ApplicationInventoryCollector
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

/**
 * BroadcastReceiver triggered by the Windows Host via ADB:
 * `am broadcast -a co.in.cyvra.mobile.COLLECT_EVIDENCE --es sessionUuid "..." --es deviceLifecycleId "..."`
 *
 * Collects on-device component evidence, serializes it, and saves it
 * to app-private storage for the host to read.
 * Source is explicitly "ANDROID_COMPONENT" (§19).
 */
class ComponentEvidenceReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_COLLECT_EVIDENCE) return

        val sessionUuid = intent.getStringExtra("sessionUuid") ?: "unknown-session"
        val deviceLifecycleId = intent.getStringExtra("deviceLifecycleId") ?: "unknown-lifecycle"

        val payload = collectComponentPayload(context, sessionUuid, deviceLifecycleId)
        val json = Json { prettyPrint = true }
        val serialized = json.encodeToString(payload)

        // Write to accessible external files dir so ADB pull/cat can retrieve it
        try {
            val externalDir = context.getExternalFilesDir(null)
            if (externalDir != null) {
                if (!externalDir.exists()) externalDir.mkdirs()
                val targetFile = File(externalDir, EVIDENCE_FILENAME)
                targetFile.writeText(serialized)
            }
        } catch (_: Throwable) {
            // Best effort; fallback below delivers inline via ordered broadcast resultData
        }

        // Also expose via ordered broadcast resultData when safely under Binder transaction limit
        // so Android 14-16 / ColorOS scoped-storage rules cannot block host retrieval.
        try {
            setResultCode(android.app.Activity.RESULT_OK)
            if (serialized.length <= MAX_INLINE_RESULT_CHARS) {
                setResultData(serialized)
            }
        } catch (_: Throwable) {
            // Non-ordered broadcast; file path above remains authoritative
        }
    }

    private fun collectComponentPayload(
        context: Context,
        sessionUuid: String,
        deviceLifecycleId: String,
    ): AndroidComponentEvidencePayload {
        // One collection instant shared by the component facts and the S1 inventory, so
        // both describe the same pass over the device rather than two different moments.
        val collectedAt = java.time.Instant.now().toString()

        val dm: DisplayMetrics = context.resources.displayMetrics
        val displayMetrics = ComponentDisplayMetrics(
            densityDpi = dm.densityDpi,
            widthPixels = dm.widthPixels,
            heightPixels = dm.heightPixels,
            smallestScreenWidthDp = context.resources.configuration.smallestScreenWidthDp,
            xdpi = dm.xdpi,
            ydpi = dm.ydpi,
        )

        // Query BatteryManager sticky intent for runtime hardware metrics
        val ifilter = IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        val batteryStatus: Intent? = context.registerReceiver(null, ifilter)

        val level: Int = batteryStatus?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale: Int = batteryStatus?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val percent = if (level >= 0 && scale > 0) (level * 100) / scale else -1
        val isPresent = batteryStatus?.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true) ?: false
        val tech = batteryStatus?.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)
        val temp = batteryStatus?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1)
        val voltage = batteryStatus?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1)

        val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
        val chargeCounter = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            bm?.getLongProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
        } else null

        val batteryExtras = ComponentBatteryExtras(
            isPresent = isPresent,
            technology = tech,
            temperatureDeciCelsius = if (temp != null && temp > 0) temp else null,
            voltageMilliVolts = if (voltage != null && voltage > 0) voltage else null,
            chargeCounterUah = if (chargeCounter != null && chargeCounter > 0) chargeCounter else null,
            capacityPercent = percent,
        )

        val pm = context.packageManager
        val flags = listOf(
            PackageManager.FEATURE_CAMERA,
            PackageManager.FEATURE_CAMERA_FRONT,
            PackageManager.FEATURE_CAMERA_ANY,
            PackageManager.FEATURE_TOUCHSCREEN,
            PackageManager.FEATURE_MICROPHONE,
            PackageManager.FEATURE_WIFI,
            PackageManager.FEATURE_BLUETOOTH,
            PackageManager.FEATURE_TELEPHONY,
            PackageManager.FEATURE_AUDIO_OUTPUT,
            PackageManager.FEATURE_SENSOR_ACCELEROMETER,
            PackageManager.FEATURE_SENSOR_GYROSCOPE,
            PackageManager.FEATURE_SENSOR_PROXIMITY,
            PackageManager.FEATURE_SENSOR_LIGHT,
            PackageManager.FEATURE_SENSOR_COMPASS,
        )
        val declaredFeatures = flags.map { name ->
            FeatureFact(
                feature = name,
                declared = pm.hasSystemFeature(name),
                state = "DECLARED",
            )
        }

        val runtimePermissions = listOf(
            PermissionFact(
                "android.permission.CAMERA",
                context.checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED,
            ),
            PermissionFact(
                "android.permission.RECORD_AUDIO",
                context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED,
            ),
        )

        // S1 device-side installed-application inventory, collected in this same pass
        // through PackageManager. No ADB and no host is involved: this is the phone's own
        // view, so it works with USB connected, ADB OFF, or no workstation at all.
        //
        // The collector records honestly that enumeration is FILTERED by Android package
        // visibility and covers only the profile visible to this application; it never
        // reports COMPLETE. A failure here degrades only this field to null - the
        // component evidence above is still written, so one optional source can never
        // destroy the rest (DEVICE_EVIDENCE_ARCHITECTURE §17).
        val applicationInventory = try {
            S1ApplicationInventoryCollector(
                source = PackageManagerPackageMetadataSource(context),
                collectedAt = collectedAt,
            ).collect()
        } catch (e: Exception) {
            null
        }

        return AndroidComponentEvidencePayload(
            componentVersion = "2.2.0",
            collectedAt = collectedAt,
            source = "ANDROID_COMPONENT",
            deviceLifecycleId = deviceLifecycleId,
            sessionUuid = sessionUuid,
            displayMetrics = displayMetrics,
            batteryExtras = batteryExtras,
            runtimePermissions = runtimePermissions,
            declaredFeatures = declaredFeatures,
            applicationInventory = applicationInventory,
            limitations = listOf("Collected via on-device supporting Android Component (S1/APK)."),
        )
    }

    companion object {
        const val ACTION_COLLECT_EVIDENCE = "co.in.cyvra.mobile.COLLECT_EVIDENCE"
        const val EVIDENCE_FILENAME = "cyvra-component-evidence.json"
        private const val MAX_INLINE_RESULT_CHARS = 180_000
    }
}
