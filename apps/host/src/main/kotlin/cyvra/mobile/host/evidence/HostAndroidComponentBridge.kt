package cyvra.mobile.host.evidence

import cyvra.mobile.core.AndroidComponentBridge
import cyvra.mobile.core.AndroidComponentEvidencePayload
import cyvra.mobile.core.AndroidComponentExecutionResult
import cyvra.mobile.host.transport.AdbClient
import kotlinx.serialization.json.Json
import java.util.UUID

/**
 * Host-side implementation of [AndroidComponentBridge] using controlled ADB transport.
 * Communicates with the optional supporting APK (`co.in.cyvra.mobile`) on the device.
 * Follows Freeze Guide §2, §5, §19, and §48:
 * - APK is an optional supporting component, NOT the sole scanner.
 * - Source is explicitly preserved as "ANDROID_COMPONENT".
 * - If APK is missing or not installed, the bridge reports `isInstalled = false` gracefully
 *   without crashing the host or halting ADB generic evidence collection.
 */
class HostAndroidComponentBridge(
    private val adbClient: AdbClient,
    private val serial: String,
    private val packageName: String = DEFAULT_PACKAGE_NAME,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : AndroidComponentBridge {

    companion object {
        const val DEFAULT_PACKAGE_NAME = "co.in.cyvra.mobile"
        const val SANITIZATION_PACKAGE_NAME = "com.cyvra.sanitization"
        const val COMPONENT_RECEIVER_ACTION = "co.in.cyvra.mobile.COLLECT_EVIDENCE"
        const val COMPONENT_DATA_PATH = "/sdcard/Android/data/co.in.cyvra.mobile/files/cyvra-component-evidence.json"

        internal fun isCanonicalUuid(value: String): Boolean {
            if (value.isBlank()) return false
            val parsed = runCatching { UUID.fromString(value) }.getOrNull() ?: return false
            return parsed.toString() == value
        }

        /**
         * Extracts the `data="..."` string emitted by `am broadcast` when the receiver
         * returns structured JSON via `setResultData(...)`.
         */
        internal fun extractBroadcastResultData(stdout: String): String? {
            val marker = "data=\""
            val startIdx = stdout.indexOf(marker)
            if (startIdx < 0) return null
            val contentStart = startIdx + marker.length
            val endIdx = stdout.lastIndexOf('"')
            if (endIdx <= contentStart) return null
            return stdout.substring(contentStart, endIdx).trim()
        }

        /**
         * Resolves the bundled hardware evidence agent APK (`co.in.cyvra.mobile`).
         */
        fun locateHardwareAgentApk(): java.io.File? {
            val prop = System.getProperty("cyvra.hw.agent.apk")?.trim()?.takeIf { it.isNotEmpty() }
            if (prop != null) {
                val f = java.io.File(prop)
                if (f.isFile) return f
            }
            val env = System.getenv("CYVRA_HW_AGENT_APK")?.trim()?.takeIf { it.isNotEmpty() }
            if (env != null) {
                val f = java.io.File(env)
                if (f.isFile) return f
            }
            // 3. Installation root (-Dcyvra.install=) - where Tauri bundles .resources/
            val installRoot = System.getProperty("cyvra.install")?.trim()?.takeIf { it.isNotEmpty() }
            if (installRoot != null) {
                val installCandidates = listOf(
                    java.io.File(installRoot, "resources/agent/cyvra-hw-agent.apk"),
                    java.io.File(installRoot, "resources/agent/cyvra-component-agent.apk"),
                    java.io.File(installRoot, "agent/cyvra-hw-agent.apk"),
                    java.io.File(installRoot, "agent/cyvra-component-agent.apk"),
                    java.io.File(installRoot, "resources/agent/cyvra-agent.apk"),
                )
                installCandidates.firstOrNull { it.isFile }?.let { return it }

                for (dirName in listOf("resources/agent", "agent")) {
                    val dir = java.io.File(installRoot, dirName)
                    if (dir.isDirectory) {
                        val apk = dir.listFiles { _, name -> name.contains("hw", ignoreCase = true) && name.endsWith(".apk", ignoreCase = true) }?.firstOrNull()
                        if (apk != null && apk.isFile) return apk
                    }
                }
            }
            // 4. State home (-Dcyvra.home=)
            val home = System.getProperty("cyvra.home")?.trim()?.takeIf { it.isNotEmpty() }
            if (home != null) {
                val candidates = listOf(
                    java.io.File(home, "resources/agent/cyvra-hw-agent.apk"),
                    java.io.File(home, "resources/agent/cyvra-component-agent.apk"),
                    java.io.File(home, "agent/cyvra-hw-agent.apk"),
                    java.io.File(home, "agent/cyvra-component-agent.apk"),
                )
                candidates.firstOrNull { it.isFile }?.let { return it }
            }
            // 5. Development tree fallbacks
            val devCandidates = listOf(
                java.io.File("apps/desktop/src-tauri/.resources/agent/cyvra-hw-agent.apk"),
                java.io.File("apps/desktop/src-tauri/.resources/agent/cyvra-component-agent.apk"),
                java.io.File("apps/android/app/build/outputs/apk/release/app-release.apk"),
                java.io.File("apps/android/app/build/outputs/apk/release/app-release-unsigned.apk"),
                java.io.File("../apps/desktop/src-tauri/.resources/agent/cyvra-hw-agent.apk"),
            )
            return devCandidates.firstOrNull { it.isFile }
        }

        fun locateBundledAgentApk(): java.io.File? = locateHardwareAgentApk()
    }

    /** Returns the installed package name for the hardware evidence receiver. */
    fun detectInstalledPackage(): String? {
        val result = adbClient.runShell(serial, "pm list packages $packageName")
        if (result.isSuccess && result.stdout.lines().any { it.trim() == "package:$packageName" }) {
            return packageName
        }
        return null
    }

    override fun checkInstalled(): Boolean {
        return detectInstalledPackage() != null
    }

    /**
     * Live agent installation reconciliation across USB port disconnects/reconnects.
     *
     * Never assumes prior installation state: queries `pm list packages` live on [serial],
     * and if the CYVRA Android Component is absent and a bundled APK is available on the
     * workstation, deploys it via `adb -s <serial> install -r -t <apk>`.
     */
    fun ensureInstalledOrDeploy(explicitApkFile: java.io.File? = locateBundledAgentApk()): Pair<Boolean, String> {
        val detected = detectInstalledPackage()
        if (detected != null) {
            return true to "INSTALLED"
        }
        val apk = explicitApkFile?.takeIf { it.isFile }
            ?: return false to "AGENT_PAYLOAD_MISSING"
        val installResult = adbClient.installApk(serial, apk)
        if (!installResult.isSuccess) {
            val err = installResult.stderr.ifBlank { installResult.stdout }.trim()
            return false to "INSTALLATION_FAILED: $err"
        }
        val verified = detectInstalledPackage()
        return if (verified != null) {
            true to "DEPLOYED"
        } else {
            false to "DEPLOY_UNVERIFIED"
        }
    }

    override fun getComponentVersion(): String? {
        val target = detectInstalledPackage() ?: packageName
        val result = adbClient.runShell(serial, "dumpsys package $target")
        if (!result.isSuccess) return null
        return result.stdout.lines()
            .firstOrNull { it.trim().startsWith("versionName=") }
            ?.substringAfter("versionName=")
            ?.trim()
    }

    /**
     * Executes evidence collection on the Android Component.
     * 1. Checks installation.
     * 2. Broadcasts the trigger intent with session UUID and deviceLifecycleId.
     * 3. Pulls or reads the component-generated JSON.
     * 4. Deserializes into [AndroidComponentEvidencePayload] with source "ANDROID_COMPONENT".
     */
    override fun triggerEvidenceCollection(
        sessionUuid: String,
        deviceLifecycleId: String,
    ): AndroidComponentExecutionResult {
        if (!checkInstalled()) {
            return AndroidComponentExecutionResult(
                isInstalled = false,
                isExecutable = false,
                error = "CYVRA Android Component ($packageName) is not installed on device",
            )
        }

        val targetPkg = detectInstalledPackage() ?: packageName
        val version = getComponentVersion()

        if (targetPkg == SANITIZATION_PACKAGE_NAME) {
            return AndroidComponentExecutionResult(
                isInstalled = true,
                packageVersion = version,
                isExecutable = false,
                error = "On-device evidence receiver not present in sanitization agent package ($targetPkg); falling back to host-side S2 evidence",
            )
        }

        // Send ordered broadcast with --include-stopped-packages and the resolved Android
        // manifest component class (`cyvra.mobile.ComponentEvidenceReceiver` under package
        // `co.in.cyvra.mobile`) so Android 14-16 & ColorOS wake and deliver reliably.
        val receiverComponent = if (targetPkg == DEFAULT_PACKAGE_NAME) {
            "$targetPkg/cyvra.mobile.ComponentEvidenceReceiver"
        } else {
            "$targetPkg/.ComponentEvidenceReceiver"
        }
        val triggerCmd = "am broadcast --include-stopped-packages -f 0x01000020 -a $COMPONENT_RECEIVER_ACTION " +
                "-n $receiverComponent " +
                "--es sessionUuid \"$sessionUuid\" --es deviceLifecycleId \"$deviceLifecycleId\""

        val triggerResult = adbClient.runShell(serial, triggerCmd)

        // Prefer inline ordered-broadcast resultData when returned (bypasses Android 14-16
        // scoped-storage external files restrictions on OEM builds such as ColorOS 16).
        val inlinePayload = extractBroadcastResultData(triggerResult.stdout)

        val rawJsonPayload = if (!inlinePayload.isNullOrBlank() && inlinePayload.trimStart().startsWith("{")) {
            inlinePayload.trim()
        } else {
            // Fall back to reading the output JSON file generated by the component
            // (polling retry up to 5 seconds for slower devices).
            var readResult = adbClient.runShell(serial, "cat $COMPONENT_DATA_PATH")
            var attempts = 0
            while ((!readResult.isSuccess || readResult.stdout.isBlank()) && attempts < 20) {
                try { Thread.sleep(250) } catch (_: InterruptedException) { break }
                readResult = adbClient.runShell(serial, "cat $COMPONENT_DATA_PATH")
                attempts++
            }
            if (!readResult.isSuccess || readResult.stdout.isBlank()) {
                return AndroidComponentExecutionResult(
                    isInstalled = true,
                    packageVersion = version,
                    isExecutable = triggerResult.isSuccess,
                    error = "Android Component triggered but evidence output could not be read: ${readResult.stderr.ifBlank { "File absent" }}",
                )
            }
            readResult.stdout.trim()
        }

        return try {
            val payload = json.decodeFromString<AndroidComponentEvidencePayload>(rawJsonPayload)
            when {
                !isCanonicalUuid(deviceLifecycleId) || !isCanonicalUuid(payload.deviceLifecycleId) ->
                    AndroidComponentExecutionResult(
                        isInstalled = true,
                        packageVersion = version,
                        isExecutable = true,
                        payload = null,
                        error = "Android Component evidence rejected: invalid or missing deviceLifecycleId '${payload.deviceLifecycleId}'",
                    )
                !isCanonicalUuid(sessionUuid) || !isCanonicalUuid(payload.sessionUuid) ->
                    AndroidComponentExecutionResult(
                        isInstalled = true,
                        packageVersion = version,
                        isExecutable = true,
                        payload = null,
                        error = "Android Component evidence rejected: invalid or missing sessionUuid '${payload.sessionUuid}'",
                    )
                payload.deviceLifecycleId != deviceLifecycleId || payload.sessionUuid != sessionUuid ->
                    AndroidComponentExecutionResult(
                        isInstalled = true,
                        packageVersion = version,
                        isExecutable = true,
                        payload = null,
                        error = "Android Component evidence rejected: lifecycle/session ownership mismatch " +
                            "(expected lifecycle=$deviceLifecycleId session=$sessionUuid, " +
                            "got lifecycle=${payload.deviceLifecycleId} session=${payload.sessionUuid})",
                    )
                else ->
                    AndroidComponentExecutionResult(
                        isInstalled = true,
                        packageVersion = version,
                        isExecutable = true,
                        payload = payload,
                    )
            }
        } catch (e: Exception) {
            AndroidComponentExecutionResult(
                isInstalled = true,
                packageVersion = version,
                isExecutable = true,
                error = "Failed to parse Android Component evidence JSON: ${e.message}",
            )
        }
    }
}
