package cyvra.mobile.host.intelligence

import kotlinx.serialization.Serializable
import java.security.MessageDigest

/**
 * Audited task classes handled by CYVRA's Self-Healing Multi-Strategy Engine.
 * Every executable command maps to a signed strategy ID in [SignedPlaybookCatalog] —
 * AI/ML never generates arbitrary shell strings.
 */
@Serializable
enum class IntelligenceTaskType {
    AUDIO_PROBE,
    ACCOUNTS_INTENT,
    DEV_OPTIONS_INTENT,
    ACCOUNT_PARSER,
    DO_ENROLLMENT,
    APK_INSTALL,
    WIPE_EXECUTION,
    CLONE_USER_CLEANUP,
}

/**
 * Strictly allowlisted one-click remediation actions that the AI Copilot or
 * Operator UI may execute against a connected handset.
 */
@Serializable
enum class SafeRemediationAction(
    val label: String,
    val plainEnglishTooltip: String,
) {
    OPEN_ACCOUNTS(
        label = "Open Accounts Screen on Phone",
        plainEnglishTooltip = "Automatically opens the Accounts & Users screen on this phone so you can sign out Google or OEM FRP accounts.",
    ),
    OPEN_DEV_OPTIONS(
        label = "Open Developer Options on Phone",
        plainEnglishTooltip = "Opens Developer Options directly on this phone so you can enable OEM permission toggles (such as ColorOS Disable permission monitoring).",
    ),
    RECHECK_READINESS(
        label = "Re-Check Device Readiness",
        plainEnglishTooltip = "Runs an immediate fresh check of accounts, OEM toggles, cloned profiles, and Device Owner enrollment on this slot.",
    ),
    AUTO_ENROLL_DO(
        label = "Auto-Enroll Zero-Touch Agent",
        plainEnglishTooltip = "Enrolls the CYVRA agent as Device Owner over USB so CYVRA can wipe this phone silently with zero manual Factory Reset tapping.",
    ),
    DEPLOY_AGENT_BYPASS_SDK(
        label = "Re-Install Agent (Adaptive SDK Mode)",
        plainEnglishTooltip = "Re-deploys the CYVRA agent using Android 14–16 compatibility flags if an OEM security policy blocked installation.",
    ),
    RECOVER_ADB_SESSION(
        label = "Refresh USB / ADB Connection",
        plainEnglishTooltip = "Refreshes the device's USB diagnostic probe without disconnecting other phones on the 50-device bench.",
    ),
}

@Serializable
data class PlaybookStrategy(
    val id: String,
    val taskType: IntelligenceTaskType,
    val title: String,
    val plainEnglishDescription: String,
    val preferredFamilies: Set<OemFamily>,
    val minApi: Int = 26,
    val maxApi: Int = 40,
    val basePriority: Double = 0.5,
)

/**
 * Signed, auditable catalog of verified multi-OEM command strategies (Android 8–16).
 */
object SignedPlaybookCatalog {
    const val CATALOG_VERSION = "3.0.0-seed.1"

    val strategies: List<PlaybookStrategy> = listOf(
        // --- AUDIO_PROBE (Fixes Android 14–16 SELinux /proc/asound Permission denied) ---
        PlaybookStrategy(
            id = "AUDIO_DUMPSYS_AUDIO",
            taskType = IntelligenceTaskType.AUDIO_PROBE,
            title = "Android AudioService Telemetry (dumpsys audio)",
            plainEnglishDescription = "Reads active speaker and microphone hardware paths via Android AudioService — works across SELinux-hardened Android 12–16 (ColorOS, One UI, HyperOS, Pixel).",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.92,
        ),
        PlaybookStrategy(
            id = "AUDIO_DUMPSYS_FLINGER",
            taskType = IntelligenceTaskType.AUDIO_PROBE,
            title = "AudioFlinger HAL Probe (dumpsys media.audio_flinger)",
            plainEnglishDescription = "Inspects low-level AudioFlinger HAL input/output streams when AudioService summary is restricted.",
            preferredFamilies = setOf(OemFamily.OPLUS_COLOROS, OemFamily.XIAOMI_HYPEROS, OemFamily.VIVO_FUNTOUCH, OemFamily.SAMSUNG_ONEUI),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.85,
        ),
        PlaybookStrategy(
            id = "AUDIO_PROC_ASOUND",
            taskType = IntelligenceTaskType.AUDIO_PROBE,
            title = "Legacy ALSA Interface (/proc/asound)",
            plainEnglishDescription = "Checks kernel ALSA sound card nodes on Android 8–11 devices where SELinux permits /proc/asound inspection.",
            preferredFamilies = setOf(OemFamily.SAMSUNG_ONEUI, OemFamily.GENERIC_AOSP, OemFamily.MOTOROLA_MYUX),
            minApi = 26,
            maxApi = 31,
            basePriority = 0.65,
        ),

        // --- ACCOUNTS_INTENT (OEM-specific Settings routing) ---
        PlaybookStrategy(
            id = "INTENT_SYNC_SETTINGS",
            taskType = IntelligenceTaskType.ACCOUNTS_INTENT,
            title = "Standard Android Accounts & Sync Screen",
            plainEnglishDescription = "Opens Android Settings -> Accounts directly via android.settings.SYNC_SETTINGS.",
            preferredFamilies = setOf(OemFamily.GOOGLE_PIXEL, OemFamily.SAMSUNG_ONEUI, OemFamily.MOTOROLA_MYUX, OemFamily.NOTHING_OS, OemFamily.GENERIC_AOSP),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.88,
        ),
        PlaybookStrategy(
            id = "INTENT_COLOROS_ACCOUNTS",
            taskType = IntelligenceTaskType.ACCOUNTS_INTENT,
            title = "ColorOS / Oplus Accounts Dashboard Intent",
            plainEnglishDescription = "Opens OPPO / OnePlus / Realme ColorOS Users & Accounts screen directly without landing on generic settings.",
            preferredFamilies = setOf(OemFamily.OPLUS_COLOROS),
            minApi = 30,
            maxApi = 40,
            basePriority = 0.95,
        ),
        PlaybookStrategy(
            id = "INTENT_SETTINGS_FALLBACK",
            taskType = IntelligenceTaskType.ACCOUNTS_INTENT,
            title = "Universal Android Settings Home Fallback",
            plainEnglishDescription = "Opens top-level Android Settings when an OEM restricts deep-link activities.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.55,
        ),

        // --- DEV_OPTIONS_INTENT ---
        PlaybookStrategy(
            id = "INTENT_DEV_OPTIONS_STANDARD",
            taskType = IntelligenceTaskType.DEV_OPTIONS_INTENT,
            title = "Direct Developer Options Activity",
            plainEnglishDescription = "Opens Developer Options immediately so OEM permission toggles can be switched in one tap.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.94,
        ),
        PlaybookStrategy(
            id = "INTENT_DEV_OPTIONS_SETTINGS_FALLBACK",
            taskType = IntelligenceTaskType.DEV_OPTIONS_INTENT,
            title = "Universal Settings Home Fallback",
            plainEnglishDescription = "Opens Settings root if the OEM blocks direct Developer Options intent launch.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.50,
        ),

        // --- ACCOUNT_PARSER ---
        PlaybookStrategy(
            id = "PARSER_SAMSUNG_OMITTED_ZERO",
            taskType = IntelligenceTaskType.ACCOUNT_PARSER,
            title = "Samsung Zero-Account Omission Parser",
            plainEnglishDescription = "Recognizes Samsung One UI dumpsys output that omits 'Accounts: 0' when zero accounts are signed in.",
            preferredFamilies = setOf(OemFamily.SAMSUNG_ONEUI),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.96,
        ),
        PlaybookStrategy(
            id = "PARSER_MULTI_OEM_FRP_SPLIT",
            taskType = IntelligenceTaskType.ACCOUNT_PARSER,
            title = "Multi-OEM FRP vs 3rd-Party Account Classifier",
            plainEnglishDescription = "Separates OS-enforced FRP accounts (Google, Samsung, OPPO/HeyTap, Xiaomi, Vivo) from auto-clearable 3rd-party app accounts.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.92,
        ),

        // --- DO_ENROLLMENT ---
        PlaybookStrategy(
            id = "DO_ENROLL_STANDARD_DPM",
            taskType = IntelligenceTaskType.DO_ENROLLMENT,
            title = "Direct Device Owner Enrollment (dpm set-device-owner)",
            plainEnglishDescription = "Silently binds CYVRA Sanitization Agent as Device Owner on clean 0-account devices.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.93,
        ),
        PlaybookStrategy(
            id = "DO_ENROLL_AFTER_3P_AUTOCLEAR",
            taskType = IntelligenceTaskType.DO_ENROLLMENT,
            title = "Auto-Clear Non-FRP 3rd-Party App Accounts + Enroll",
            plainEnglishDescription = "Automatically clears non-FRP third-party app accounts (Telegram, WPS, shopping apps) after destructive authorization, then enrolls Device Owner.",
            preferredFamilies = setOf(OemFamily.OPLUS_COLOROS, OemFamily.XIAOMI_HYPEROS, OemFamily.VIVO_FUNTOUCH, OemFamily.SAMSUNG_ONEUI),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.90,
        ),

        // --- APK_INSTALL ---
        PlaybookStrategy(
            id = "APK_INSTALL_GRANT_BYPASS_SDK",
            taskType = IntelligenceTaskType.APK_INSTALL,
            title = "Android 14–16 Compatible Install (-r -g --bypass-low-target-sdk-block)",
            plainEnglishDescription = "Installs and grants diagnostic permissions cleanly on Android 14–16 (ColorOS 15–16, One UI 6–7, HyperOS).",
            preferredFamilies = setOf(OemFamily.OPLUS_COLOROS, OemFamily.SAMSUNG_ONEUI, OemFamily.XIAOMI_HYPEROS, OemFamily.VIVO_FUNTOUCH, OemFamily.GOOGLE_PIXEL),
            minApi = 34,
            maxApi = 40,
            basePriority = 0.94,
        ),
        PlaybookStrategy(
            id = "APK_INSTALL_GRANT_STANDARD",
            taskType = IntelligenceTaskType.APK_INSTALL,
            title = "Standard ADB Install with Permission Grant (-r -g)",
            plainEnglishDescription = "Standard enterprise install for Android 8–13.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 40,
            basePriority = 0.88,
        ),

        // --- WIPE_EXECUTION ---
        PlaybookStrategy(
            id = "WIPE_DEVICE_API34_ZERO_TOUCH",
            taskType = IntelligenceTaskType.WIPE_EXECUTION,
            title = "Android 14–16 DevicePolicyManager.wipeDevice(0)",
            plainEnglishDescription = "Invokes modern API 34+ zero-touch cryptographic erasure directly from Device Owner.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 34,
            maxApi = 40,
            basePriority = 0.97,
        ),
        PlaybookStrategy(
            id = "WIPE_DATA_LEGACY_ZERO_TOUCH",
            taskType = IntelligenceTaskType.WIPE_EXECUTION,
            title = "Android 8–13 DevicePolicyManager.wipeData(0)",
            plainEnglishDescription = "Invokes classic API 26–33 zero-touch cryptographic erasure from Device Owner.",
            preferredFamilies = OemFamily.entries.toSet(),
            minApi = 26,
            maxApi = 33,
            basePriority = 0.95,
        ),
    )

    fun byTask(taskType: IntelligenceTaskType): List<PlaybookStrategy> =
        strategies.filter { it.taskType == taskType }

    fun byId(id: String): PlaybookStrategy? = strategies.firstOrNull { it.id == id }

    fun catalogSha256(): String {
        val canonical = strategies.joinToString("|") {
            "${it.id}:${it.taskType.name}:${it.minApi}:${it.maxApi}:${it.basePriority}"
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
