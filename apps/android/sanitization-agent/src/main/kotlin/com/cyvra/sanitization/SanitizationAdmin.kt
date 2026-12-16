package com.cyvra.sanitization

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * Structured outcome of attempting [DevicePolicyManager.wipeData] on-device.
 * Ensures the broadcast receiver NEVER crashes silently or misreports a
 * `SecurityException` as a successful wipe.
 */
data class WipeAttemptResult(
    val triggered: Boolean,
    val status: String,
    val isDeviceOwner: Boolean,
    val isAdminActive: Boolean,
    val error: String? = null,
)

/**
 * Device-admin component for the wipe proof.
 *
 * PROOF OF CONCEPT. This class exists so that the operator can run
 * `dpm set-device-owner` against a test device and then prove that a purge is
 * verifiable end to end. It is not a sanitization implementation and must not be
 * confused with one: it performs a factory reset, which governed §29 treats as one
 * sanitization *method* whose verification contract is not yet ratified.
 *
 * Adheres to:
 * - Governed `CYVRA_CORE_ENGINE_JOURNEY_FINAL_V2` §2 (P4 consent gate: install +
 *   device-owner enrolment)
 * - `CYVRA_CAPABILITY_MATRIX_V1.md` §4 row 22 (Sanitization, PUR-DO-WIPE,
 *   `CONDITIONAL`) and §6 (non-interactive reset is RESTRICTED)
 *
 * Side-effect policy: [onEnabled] and [onDisabled] **log only**. Enrolment is a
 * human-in-the-loop step performed over adb; the agent must never react to becoming
 * device owner beyond recording that it happened. Nothing here is triggered by a
 * lifecycle callback.
 */
class SanitizationAdmin : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        Log.i(TAG, "device owner enabled")
    }

    override fun onDisabled(context: Context, intent: Intent) {
        Log.i(TAG, "device owner disabled")
    }

    /**
     * Erases every user on this device, including internal storage.
     *
     * The flags argument is `0` deliberately: `WIPE_EXTERNAL_STORAGE` is not set and
     * `WIPE_RESET_PROTECTION_DATA` is not set, so this is a factory reset and nothing
     * more — it does not touch removable media and does not alter bootloader state.
     *
     * There is no confirmation step and no undo. This returns before the wipe completes;
     * the device is already committed the moment the call is made.
     */
    fun triggerWipe(context: Context) {
        val result = triggerWipeWithResult(context)
        if (!result.triggered) {
            throw SecurityException(result.error ?: "DevicePolicyManager.wipeData(0) refused (${result.status})")
        }
    }

    /**
     * Pre-checks Device Owner / Active Admin privilege before calling [DevicePolicyManager.wipeData],
     * returning a structured [WipeAttemptResult] so the Host workstation receives exact truth
     * instead of a silent `am broadcast` success on a `SecurityException`.
     */
    fun triggerWipeWithResult(context: Context): WipeAttemptResult {
        val manager = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            ?: return WipeAttemptResult(
                triggered = false,
                status = "FAILED_DPM_UNAVAILABLE",
                isDeviceOwner = false,
                isAdminActive = false,
                error = "Android DevicePolicyManager service is unavailable on this device.",
            )

        val isDO = try {
            manager.isDeviceOwnerApp(context.packageName)
        } catch (_: Throwable) {
            false
        }
        val isAdmin = try {
            manager.isAdminActive(component(context))
        } catch (_: Throwable) {
            false
        }

        if (!isDO && !isAdmin) {
            Log.e(TAG, "WIPE REFUSED: agent is neither Device Owner nor Active Device Admin")
            return WipeAttemptResult(
                triggered = false,
                status = "FAILED_NOT_DEVICE_OWNER",
                isDeviceOwner = false,
                isAdminActive = false,
                error = "CYVRA Sanitization Agent is not enrolled as Device Owner or Active Device Admin. " +
                    "Remove active user accounts, enable OEM USB security/permission monitoring toggle if required, " +
                    "and enroll Device Owner (dpm set-device-owner) or use Assisted Platform Reset.",
            )
        }

        return try {
            Log.w(TAG, "wipe requested (isDeviceOwner=$isDO, isAdminActive=$isAdmin, sdk=${Build.VERSION.SDK_INT}) - no confirmation, no undo")
            if (isDO && Build.VERSION.SDK_INT >= 34) {
                try {
                    // Android 14–16 (API 34–36) official Device Owner full-device factory wipe API
                    manager.wipeDevice(0)
                } catch (_: NoSuchMethodError) {
                    @Suppress("DEPRECATION")
                    manager.wipeData(0)
                }
            } else {
                @Suppress("DEPRECATION")
                manager.wipeData(0)
            }
            WipeAttemptResult(
                triggered = true,
                status = "WIPED_TRIGGERED",
                isDeviceOwner = isDO,
                isAdminActive = isAdmin,
                error = null,
            )
        } catch (se: SecurityException) {
            Log.e(TAG, "WIPE FAILED SecurityException: ${se.message}")
            WipeAttemptResult(
                triggered = false,
                status = "FAILED_SECURITY_EXCEPTION",
                isDeviceOwner = isDO,
                isAdminActive = isAdmin,
                error = "Android OS rejected DevicePolicyManager.wipeData(0): ${se.message ?: "SecurityException"}",
            )
        } catch (t: Throwable) {
            Log.e(TAG, "WIPE FAILED Throwable: ${t.message}")
            WipeAttemptResult(
                triggered = false,
                status = "FAILED_EXCEPTION",
                isDeviceOwner = isDO,
                isAdminActive = isAdmin,
                error = "DevicePolicyManager.wipeData(0) failed: ${t.javaClass.simpleName}: ${t.message ?: "unknown"}",
            )
        }
    }

    companion object {
        private const val TAG = "CyvraSanitization"

        /** The admin component, needed by `dpm set-device-owner`. */
        fun component(context: Context) =
            android.content.ComponentName(context, SanitizationAdmin::class.java)
    }
}
