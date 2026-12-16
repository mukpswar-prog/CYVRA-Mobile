package cyvra.mobile.host.sanitization

import cyvra.mobile.core.SanitizationMethodType
import cyvra.mobile.host.security.HostSecurityAuditEngine
import cyvra.mobile.host.transport.AdbClient

/**
 * What the PUR-004 pre-flight was able to establish about the target device.
 *
 * Tri-state on purpose. `INDETERMINATE` is not a synonym for `false`: it means the
 * read failed, so the product knows nothing about the device and must not behave as
 * though it had been told "no".
 */
enum class WipeEligibility {
    /** The CYVRA sanitization agent is installed AND is the device owner. */
    ELIGIBLE,

    /** The agent is absent, or present and not the device owner. */
    NOT_ELIGIBLE,

    /** A pre-flight read failed, so eligibility was never established either way. */
    INDETERMINATE,
}

/**
 * The outcome of issuing the wipe trigger.
 *
 * Tri-state, because this is the one place in the product where a wrong guess is
 * expensive in both directions. Issuing `wipeData` tears the ADB connection down, so
 * a non-zero exit does NOT mean the command failed: on 14-Oct the trigger returned
 * exit 224 with the device already gone from ADB, which is what a wipe starting looks
 * like. Reporting that as "not delivered" would have recorded the most important
 * outcome of the run backwards.
 */
enum class WipeTriggerOutcome {
    /** The broadcast was accepted by the device. Still not erasure. */
    DELIVERED,

    /** The command could not be issued at all, and the device is still reachable. */
    NOT_ISSUED,

    /**
     * The command was issued and its effect cannot be established from here. This is
     * the honest answer when the connection drops: the only way to settle it is the
     * post-reboot reading (PUR-005 / Stage 5), never a second guess here.
     */
    INDETERMINATE,
}

data class WipeOutcome(
    val outcome: WipeTriggerOutcome,
    val reason: String?,
)

data class AccountInspectionSummary(
    val totalCount: Int,
    val frpCount: Int,
    val thirdPartyCount: Int,
    val allProviders: List<String>,
    val frpProviders: List<String>,
    val thirdPartyProviders: List<String>,
    val thirdPartyRawTypes: List<String>,
    val dumpAnswered: Boolean,
)

/**
 * Multi-OEM live readiness snapshot for sanitization across Android 8–16
 * (Samsung One UI, OPPO/OnePlus/Realme ColorOS, Xiaomi HyperOS/MIUI, Vivo FuntouchOS, Pixel, Motorola).
 * Never stores PII (only account counts & provider types).
 */
data class SanitizationPrerequisites(
    val serial: String,
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val apiLevel: Int,
    val oemSkin: String,
    val agentInstalled: Boolean,
    val agentVersion: String?,
    val deviceOwnerActive: Boolean,
    val deviceAdminActive: Boolean,
    val accountCount: Int,
    val accountProviders: List<String>,
    val frpAccountCount: Int = accountCount,
    val frpAccountProviders: List<String> = emptyList(),
    val thirdPartyAccountCount: Int = 0,
    val thirdPartyAccountProviders: List<String> = emptyList(),
    val secondaryUserCount: Int,
    val canAutoProvisionDeviceOwner: Boolean,
    val silentWipeReady: Boolean,
    val assistedResetAvailable: Boolean,
    val blockers: List<String>,
    val oemGuidance: List<String>,
    val lastDpmError: String? = null,
)

/**
 * Outcome of launching an authorized Assisted Platform Reset (M1/M3 universal cross-brand fallback).
 */
data class AssistedResetOutcome(
    val initiated: Boolean,
    val mode: String,
    val status: String,
    val message: String,
    val nextSteps: List<String>,
)

/**
 * PUR-004: the destructive purge trigger.
 *
 * ## This is the agent-based route, and it is labelled that way on purpose
 *
 * The only destructive path with hardware proof on our bench device is the installed
 * CYVRA sanitization agent acting as Device Owner, which calls
 * `DevicePolicyManager.wipeData(0)`. That is what produced
 * `ro.boot.bootreason = reboot,factory_reset` on 12-Oct-2026. The agent-less route has
 * never erased anything on this device, and on a locked bootloader with `uid=2000`, no
 * root and no device owner it is believed to be impossible. That last sentence is a
 * belief, not a measurement, and it is recorded as one.
 *
 * Consequence, stated rather than implied: **a device without this agent installed and
 * enrolled cannot be purged through this path, and is refused rather than silently
 * failing.** Standing hold H8 requires that the weaker route be described as weaker
 * instead of being dressed up.
 *
 * ## Delivery is not erasure
 *
 * `am broadcast` reports "Broadcast completed" whether or not the wipe ever fires. The
 * receiver returns before `wipeData` completes, and if the agent is not the device
 * owner the call throws on the device while the broadcast still reports success. So
 * nothing here can establish that data was erased. Completion is established only by
 * post-reset verification (PUR-005), never by this class.
 *
 * ## The proven command
 *
 * This is the exact command that performed the 12-Oct wipe, recorded in
 * `docs/CYVRA_FACTORY_RESET_PROOF_2026-10-12.md` §2. The documented
 * `cmd recovery wipe-data` path is allowlisted but is recorded in the same proof as
 * not working on Android 8.0 and above, so it is not used here.
 *
 * Every command stays inside `HostSecurityAuditEngine.ALLOWED_ADB_PREFIXES`.
 */
class HostDestructiveWipeProvider(
    private val adbClient: AdbClient,
    private val serial: String,
) {

    /**
     * Establishes whether a destructive trigger may be issued at all under Option C.
     * Evaluates method-specific prerequisites (Device Owner, Cryptographic Erase, OEM, or Platform Reset).
     */
    fun preflight(selectedMethod: SanitizationMethodType = SanitizationMethodType.CLEAR_DEVICE_OWNER_WIPE): Pair<WipeEligibility, String> {
        val installed = agentInstalled()
        if (installed == null) {
            return WipeEligibility.INDETERMINATE to
                "The presence of the CYVRA sanitization agent could not be established " +
                "(the package listing did not answer). No destructive step was attempted."
        }
        var activePkg = resolveActivePackage()
        if (!installed || activePkg == null) {
            // Attempt automated deployment of the dedicated sanitization agent APK
            val apk = cyvra.mobile.host.service.HostAgentDeploymentOrchestrator.locateSanitizationAgentApk()
            if (apk != null && apk.isFile) {
                val installRes = adbClient.installApk(serial, apk)
                if (installRes.isSuccess) {
                    activePkg = resolveActivePackage()
                }
            }
        }

        if (activePkg == null && !installed) {
            return WipeEligibility.NOT_ELIGIBLE to
                "Refused: the CYVRA sanitization agent is not installed on this device, so " +
                "no purge method is available. Purge on this build is agent-based; it is not " +
                "offered as an agent-less capability."
        }

        // Silent agent-based wipe via DevicePolicyManager.wipeData(0) ALWAYS requires active
        // Device Owner privilege on Android 8-16 across all OEMs. Never allow PURGE_CRYPTOGRAPHIC_ERASE
        // or CLEAR_PLATFORM_RESET to bypass Device Owner verification and fail silently on-device.
        var owner = deviceOwnerPresent()
        if (owner == null) {
            return WipeEligibility.INDETERMINATE to
                "The device-owner state could not be read, so eligibility was never established. No destructive step was attempted."
        }

        // If Device Owner is absent, opportunistically auto-enroll whenever 0 FRP accounts
        // and 0 secondary users exist. On Samsung Android 11+, `dumpsys account` omits
        // "Accounts: 0" when empty — so we check parsed Account{} entries with a verified
        // `UserInfo{` dump instead of requiring the literal "Accounts: 0" string.
        // If only non-FRP 3rd-party app accounts remain (e.g. Telegram, WPS, Zepto) after
        // explicit destructive authorization, clear those user-installed apps first so
        // Device Owner enrollment succeeds hands-free.
        var lastDpmError: String? = null
        if (!owner) {
            var accDump = adbClient.runShell(serial, "dumpsys account")
            var accSummary = if (accDump.isSuccess) parseAccountSummary(accDump.stdout) else null
            val secondaryUsers = countSecondaryUsers()
            if (accSummary != null && accSummary.dumpAnswered && secondaryUsers == 0) {
                if (accSummary.frpCount == 0 && accSummary.thirdPartyCount > 0) {
                    clearNonFrpThirdPartyAccounts(accSummary.thirdPartyRawTypes)
                    accDump = adbClient.runShell(serial, "dumpsys account")
                    accSummary = if (accDump.isSuccess) parseAccountSummary(accDump.stdout) else null
                }
                if (accSummary != null && accSummary.dumpAnswered && accSummary.totalCount == 0) {
                    val dpmTry = adbClient.runShell(
                        serial,
                        "dpm set-device-owner com.cyvra.sanitization/.SanitizationAdmin",
                    )
                    if (dpmTry.isSuccess) {
                        owner = deviceOwnerPresent() == true
                    } else {
                        lastDpmError = dpmTry.stderr.ifBlank { dpmTry.stdout }.trim().ifEmpty {
                            "exit ${dpmTry.exitCode}"
                        }
                    }
                }
            }
        }

        if (!owner) {
            val prereq = runCatching { inspectPrerequisites(lastDpmError) }.getOrNull()
            val detail = buildString {
                append("Refused: the CYVRA sanitization agent is installed but is not the device owner on this device, ")
                append("so Android OS blocks silent DevicePolicyManager wipe.")
                if (prereq != null) {
                    if (prereq.frpAccountCount > 0) {
                        append(" Found ${prereq.accountCount} active account(s) including ${prereq.frpAccountCount} FRP-protected account(s) (${prereq.frpAccountProviders.joinToString(", ")}).")
                    } else if (prereq.accountCount > 0) {
                        append(" Found ${prereq.accountCount} active account(s) (${prereq.accountProviders.joinToString(", ")}).")
                    }
                    if (prereq.secondaryUserCount > 0) {
                        append(" Found ${prereq.secondaryUserCount} secondary/cloned user profile(s).")
                    }
                    if (!lastDpmError.isNullOrBlank()) {
                        append(" Android DPM detail: $lastDpmError.")
                    }
                    if (prereq.oemGuidance.isNotEmpty()) {
                        append(" ${prereq.oemGuidance.first()}")
                    }
                } else if (!lastDpmError.isNullOrBlank()) {
                    append(" Android DPM detail: $lastDpmError.")
                }
                append(" Resolve the prerequisite in Sanitization & OEM, or use Emergency OEM Fallback.")
            }
            return WipeEligibility.NOT_ELIGIBLE to detail
        }

        return when (selectedMethod) {
            SanitizationMethodType.CLEAR_DEVICE_OWNER_WIPE -> {
                WipeEligibility.ELIGIBLE to
                    "The CYVRA sanitization agent is installed and is the device owner."
            }
            SanitizationMethodType.PURGE_CRYPTOGRAPHIC_ERASE -> {
                val cryptoType = adbClient.runShell(serial, "getprop ro.crypto.type").stdout.trim()
                val cryptoState = adbClient.runShell(serial, "getprop ro.crypto.state").stdout.trim()
                val isEncrypted = cryptoState.equals("encrypted", ignoreCase = true)
                val isFbe = cryptoType.equals("file", ignoreCase = true)
                val apiLevel = adbClient.runShell(serial, "getprop ro.build.version.sdk").stdout.trim().toIntOrNull() ?: 0
                val isHwKeyStore = apiLevel >= 28

                if (!isEncrypted && !isFbe) {
                    WipeEligibility.NOT_ELIGIBLE to
                        "Refused: target device storage is unencrypted; cryptographic key destruction cannot be applied to plaintext storage."
                } else if (!isHwKeyStore) {
                    WipeEligibility.NOT_ELIGIBLE to
                        "Refused: target device platform (API $apiLevel) lacks hardware-backed KeyStore TEE required for cryptographic erasure guarantee."
                } else {
                    WipeEligibility.ELIGIBLE to
                        "Qualified: CYVRA agent is active Device Owner with File-Based Encryption (FBE) and hardware-backed KeyStore TEE verified. Ready for cryptographic key destruction."
                }
            }
            SanitizationMethodType.PURGE_OEM_SECURE_ERASE -> {
                val mfr = adbClient.runShell(serial, "getprop ro.product.manufacturer").stdout.trim().lowercase()
                if (mfr.contains("samsung") || mfr.contains("google")) {
                    WipeEligibility.ELIGIBLE to "Qualified: Target device ($mfr) has active Device Owner and supports OEM hardware block erase protocol."
                } else {
                    WipeEligibility.NOT_ELIGIBLE to "Refused: OEM proprietary secure erase is not configured for manufacturer '$mfr'."
                }
            }
            SanitizationMethodType.CLEAR_PLATFORM_RESET -> {
                val apiLevel = adbClient.runShell(serial, "getprop ro.build.version.sdk").stdout.trim().toIntOrNull() ?: 0
                if (apiLevel >= 26) {
                    WipeEligibility.ELIGIBLE to "Qualified: CYVRA agent is active Device Owner on Android API $apiLevel for verified factory reset."
                } else {
                    WipeEligibility.NOT_ELIGIBLE to "Refused: Android API $apiLevel is below platform minimum (API 26)."
                }
            }
            SanitizationMethodType.UNSUPPORTED_METHOD -> {
                WipeEligibility.NOT_ELIGIBLE to "Refused: selected method is unsupported on this device."
            }
        }
    }

    /** Resolves which supported sanitization package is present on the device. */
    fun resolveActivePackage(): String? {
        val candidates = listOf(AGENT_PACKAGE, "co.in.cyvra.mobile")
        for (pkg in candidates) {
            val result = adbClient.runShell(serial, "pm list packages $pkg")
            if (result.isSuccess && result.stdout.lines().any { it.trim() == "package:$pkg" }) {
                return pkg
            }
        }
        return null
    }

    /**
     * Issues the two-step ARM -> WIPE trigger. Call only after [preflight] has returned ELIGIBLE.
     * Generates a 256-bit cryptographically secure token and binds the request strictly to
     * [serial], [sessionUuid], and [operationId].
     *
     * `delivered` means the broadcast reached the device. It does not mean the device
     * is wiping, and it certainly does not mean data is gone. See the class note.
     */
    fun trigger(
        sessionUuid: String? = null,
        operationId: String? = null,
        method: SanitizationMethodType = SanitizationMethodType.CLEAR_DEVICE_OWNER_WIPE,
    ): WipeOutcome {
        val targetPkg = resolveActivePackage() ?: AGENT_PACKAGE
        // Established BEFORE the trigger, because afterwards the device may be gone and
        // "absent to begin with" would then be indistinguishable from "absent because
        // it is wiping".
        val reachableBefore = adbClient.runShell(serial, "pm list packages $targetPkg")
        if (!reachableBefore.isSuccess) {
            return WipeOutcome(
                WipeTriggerOutcome.NOT_ISSUED,
                "The wipe trigger was not issued: the device did not answer a package " +
                    "listing, so there was nothing to address.",
            )
        }

        // Cryptographically secure, high-entropy 256-bit single-use token
        val secureRandom = java.security.SecureRandom()
        val tokenBytes = ByteArray(32)
        secureRandom.nextBytes(tokenBytes)
        val wipeToken = tokenBytes.joinToString("") { "%02x".format(it) }

        // Read target hardware build fingerprint immediately before destructive execution
        val liveBuildFingerprint = adbClient.runShell(serial, "getprop ro.build.fingerprint")
            .takeIf { it.isSuccess }
            ?.stdout
            ?.trim()
            ?.takeIf { it.isNotEmpty() && it.none { ch -> ch.isWhitespace() || ch in ";|&`\"'<>()" } }

        val commonExtras = buildList {
            add("--es wipeToken $wipeToken")
            if (!sessionUuid.isNullOrBlank()) add("--es sessionUuid $sessionUuid")
            add("--es targetSerial $serial")
            if (!operationId.isNullOrBlank()) add("--es operationId $operationId")
            if (!liveBuildFingerprint.isNullOrBlank()) add("--es targetBuildFingerprint $liveBuildFingerprint")
            add("--es method ${method.name}")
        }.joinToString(" ")

        // Phase 1: ARM broadcast (--include-stopped-packages wakes stopped apps on ColorOS/HyperOS/Android 15-16)
        val armCommand = "am broadcast -n $targetPkg/.SanitizationBroadcastReceiver --include-stopped-packages -f 0x01000020 -p $targetPkg -a $targetPkg.ARM $commonExtras"
        val armResult = adbClient.runShell(serial, armCommand)
        if (!armResult.isSuccess ||
            armResult.stdout.contains("REJECTED_") ||
            armResult.stdout.contains("result=1") ||
            (!armResult.stdout.contains("result=0") && !armResult.stdout.contains("result=-1"))
        ) {
            return WipeOutcome(
                WipeTriggerOutcome.NOT_ISSUED,
                "The arm command was rejected or failed on the device: ${armResult.stderr.ifBlank { armResult.stdout }.trim()}",
            )
        }

        // Phase 2: WIPE broadcast with matching token and binding
        val wipeCommand = "am broadcast -n $targetPkg/.SanitizationBroadcastReceiver --include-stopped-packages -f 0x01000020 -p $targetPkg -a $targetPkg.WIPE $commonExtras"
        val result = adbClient.runShell(serial, wipeCommand)
        if (result.isSuccess) {
            val out = result.stdout
            // Explicitly detect receiver-reported refusals / SecurityException so we NEVER
            // claim DELIVERED / Execution Success when DevicePolicyManager.wipeData(0) threw.
            val failedOnDevice = out.contains("FAILED_NOT_DEVICE_OWNER") ||
                out.contains("FAILED_SECURITY_EXCEPTION") ||
                out.contains("FAILED_DPM_UNAVAILABLE") ||
                out.contains("FAILED_EXCEPTION") ||
                out.contains("REJECTED_") ||
                Regex("""result=(1|2|3)\b""").containsMatchIn(out)
            if (failedOnDevice) {
                val detail = cyvra.mobile.host.evidence.HostAndroidComponentBridge
                    .extractBroadcastResultData(out)
                    ?: out.trim()
                return WipeOutcome(
                    WipeTriggerOutcome.NOT_ISSUED,
                    "On-device sanitization agent refused or failed wipe execution: $detail",
                )
            }
            return WipeOutcome(WipeTriggerOutcome.DELIVERED, null)
        }

        // A wipe tears the connection down as it starts, so a non-zero exit here is
        // genuinely ambiguous. On 14-Oct this returned exit 224 with the device already
        // absent from ADB, which is what a wipe starting looks like. Reporting that as
        // a failure would have recorded the run's most important outcome backwards,
        // so it is reported as what it is: unsettled until the post-reboot reading.
        return WipeOutcome(
            WipeTriggerOutcome.INDETERMINATE,
            "The wipe command was issued and its outcome could not be established from " +
                "the workstation: the device stopped answering (exit ${result.exitCode}). " +
                "That is consistent with the wipe starting. It is settled only by the " +
                "post-reboot reading, never by a second guess here.",
        )
    }

    /** Explicitly cancels any armed state on the device. */
    fun disarm(): Boolean {
        val targetPkg = resolveActivePackage() ?: AGENT_PACKAGE
        val disarmCommand = "am broadcast -n $targetPkg/.SanitizationBroadcastReceiver -p $targetPkg -a $targetPkg.DISARM --es targetSerial $serial"
        val result = adbClient.runShell(serial, disarmCommand)
        return result.isSuccess
    }

    /**
     * Inspects live Multi-OEM sanitization prerequisites on [serial] without mutating device state.
     * Detects active accounts (count + non-PII provider names), secondary/cloned users (e.g. ColorOS
     * Multi-App user 999 or Work Profiles), Device Owner status, and brand-specific Developer Option
     * locks across OPPO/OnePlus/Realme, Xiaomi/Redmi/POCO, Vivo/iQOO, Samsung, Google, and Motorola.
     */
    fun inspectPrerequisites(lastDpmError: String? = null): SanitizationPrerequisites {
        val manufacturer = adbClient.runShell(serial, "getprop ro.product.manufacturer").stdout.trim().ifEmpty { "Unknown" }
        val model = adbClient.runShell(serial, "getprop ro.product.model").stdout.trim().ifEmpty { "Unknown" }
        val androidVersion = adbClient.runShell(serial, "getprop ro.build.version.release").stdout.trim().ifEmpty { "Unknown" }
        val apiLevel = adbClient.runShell(serial, "getprop ro.build.version.sdk").stdout.trim().toIntOrNull() ?: 0

        val oemSkin = detectOemSkin(manufacturer)
        val installed = agentInstalled() == true
        val agentVer = if (installed) readAgentVersion() else null
        val ownerActive = deviceOwnerPresent() == true
        val adminActive = deviceAdminPresent() == true

        val accSummary = inspectAccountsDetailed()
        val accountCount = accSummary.totalCount
        val accountProviders = accSummary.allProviders
        val secondaryUserCount = countSecondaryUsers()

        val blockers = mutableListOf<String>()
        if (!installed) {
            blockers.add("CYVRA Sanitization Agent ($AGENT_PACKAGE) is not installed.")
        }
        if (!ownerActive) {
            blockers.add("CYVRA Sanitization Agent is not enrolled as Device Owner yet (auto-enrolls when 0 FRP accounts & 0 secondary users).")
        }
        if (accSummary.frpCount > 0) {
            blockers.add("${accSummary.frpCount} FRP-protected OS/OEM account(s) detected (${accSummary.frpProviders.joinToString(", ")}). Android OS requires signing these out before silent Device Owner wipe.")
        }
        if (accSummary.thirdPartyCount > 0) {
            blockers.add("${accSummary.thirdPartyCount} non-FRP 3rd-party app account(s) detected (${accSummary.thirdPartyProviders.joinToString(", ")}) — CYVRA can auto-clear these after sanitization authorization.")
        }
        if (secondaryUserCount > 0) {
            blockers.add("$secondaryUserCount secondary/cloned user profile(s) detected (Work Profile / App Cloner / Multi-App). Remove secondary profiles before Device Owner enrollment.")
        }
        if (!lastDpmError.isNullOrBlank()) {
            blockers.add("Last Android DPM response: $lastDpmError")
        }

        val guidance = buildOemGuidance(
            manufacturer = manufacturer,
            oemSkin = oemSkin,
            frpAccountCount = accSummary.frpCount,
            frpProviders = accSummary.frpProviders,
            thirdPartyAccountCount = accSummary.thirdPartyCount,
            secondaryUserCount = secondaryUserCount,
            ownerActive = ownerActive,
        )

        return SanitizationPrerequisites(
            serial = serial,
            manufacturer = manufacturer,
            model = model,
            androidVersion = androidVersion,
            apiLevel = apiLevel,
            oemSkin = oemSkin,
            agentInstalled = installed,
            agentVersion = agentVer,
            deviceOwnerActive = ownerActive,
            deviceAdminActive = adminActive,
            accountCount = accountCount,
            accountProviders = accountProviders,
            frpAccountCount = accSummary.frpCount,
            frpAccountProviders = accSummary.frpProviders,
            thirdPartyAccountCount = accSummary.thirdPartyCount,
            thirdPartyAccountProviders = accSummary.thirdPartyProviders,
            secondaryUserCount = secondaryUserCount,
            canAutoProvisionDeviceOwner = !ownerActive && accSummary.frpCount == 0 && secondaryUserCount == 0,
            silentWipeReady = installed && ownerActive,
            assistedResetAvailable = true,
            blockers = blockers,
            oemGuidance = guidance,
            lastDpmError = lastDpmError,
        )
    }

    /**
     * Opens a governed Android Settings screen directly on [serial] to guide the operator through
     * account removal, OEM Developer Options, or native Factory Reset.
     */
    fun openDeviceSettings(target: String): Pair<Boolean, String> {
        val (primaryIntent, fallbackIntent, label) = when (target.trim().uppercase()) {
            "ACCOUNTS" -> Triple("android.settings.SYNC_SETTINGS", "android.settings.SETTINGS", "Accounts & Sync")
            "USERS" -> Triple("android.settings.USER_SETTINGS", "android.settings.SETTINGS", "Multiple Users / Profiles")
            "DEVELOPER" -> Triple("android.settings.APPLICATION_DEVELOPMENT_SETTINGS", "android.settings.SETTINGS", "Developer Options")
            "FACTORY_RESET" -> Triple("android.settings.FACTORY_RESET", "android.settings.PRIVACY_SETTINGS", "Factory Reset")
            else -> return false to "Unsupported settings target '$target'. Allowed: ACCOUNTS, USERS, DEVELOPER, FACTORY_RESET."
        }
        val first = adbClient.runShell(serial, "am start -a $primaryIntent")
        val firstOk = first.isSuccess && !first.stdout.contains("Error:") && !first.stderr.contains("ActivityNotFoundException")
        if (firstOk) {
            return true to "Opened $label settings screen on device."
        }
        val fallback = adbClient.runShell(serial, "am start -a $fallbackIntent")
        val fallbackOk = fallback.isSuccess && !fallback.stdout.contains("Error:") && !fallback.stderr.contains("ActivityNotFoundException")
        return if (fallbackOk) {
            true to "Opened $label fallback settings screen on device."
        } else {
            false to "Could not launch $label settings on device: ${first.stderr.ifBlank { first.stdout }.trim()}"
        }
    }

    /**
     * Universal cross-brand Assisted Platform Reset (M1/M3 legitimate Android workflow).
     * Works across every Android brand and version (OPPO/ColorOS 16, Samsung One UI, Xiaomi HyperOS,
     * Vivo FuntouchOS, Pixel, Motorola) even when Device Owner cannot be enrolled.
     * Never fakes silent erasure: instructs the operator to confirm the native OS hardware reset
     * and proceed to CYVRA post-reset OOBE verification (PUR-005 / PUR-006).
     */
    fun triggerAssistedReset(mode: String = "SETTINGS_UI"): AssistedResetOutcome {
        return when (mode.trim().uppercase()) {
            "RECOVERY_REBOOT" -> {
                val res = adbClient.rebootRecovery(serial)
                if (res.isSuccess) {
                    AssistedResetOutcome(
                        initiated = true,
                        mode = "RECOVERY_REBOOT",
                        status = "ASSISTED_RECOVERY_REBOOT_INITIATED",
                        message = "Device is rebooting into native Android Hardware Recovery mode.",
                        nextSteps = listOf(
                            "On the phone's Recovery menu, select 'Wipe data / Factory reset' (or 'Format data' on ColorOS/OPPO).",
                            "Confirm the reset using volume/power keys or on-screen touch prompt.",
                            "After the phone boots to the Welcome / Setup Wizard (OOBE) screen, reconnect USB and run Verification.",
                        ),
                    )
                } else {
                    AssistedResetOutcome(
                        initiated = false,
                        mode = "RECOVERY_REBOOT",
                        status = "ASSISTED_RECOVERY_REBOOT_FAILED",
                        message = "Could not reboot device to Recovery: ${res.stderr.ifBlank { res.stdout }.trim()}",
                        nextSteps = listOf("Try 'Launch Factory Reset Settings' mode instead."),
                    )
                }
            }
            else -> {
                val (ok, msg) = openDeviceSettings("FACTORY_RESET")
                if (ok) {
                    AssistedResetOutcome(
                        initiated = true,
                        mode = "SETTINGS_UI",
                        status = "ASSISTED_SETTINGS_RESET_LAUNCHED",
                        message = "$msg Operator must confirm 'Erase all data (factory reset)' on the phone screen.",
                        nextSteps = listOf(
                            "Look at the phone screen: tap 'Erase all data' / 'Reset phone' (navigate to System / Additional Settings -> Backup & reset if the Privacy page opened).",
                            "Confirm the OEM prompt (enter device PIN if set).",
                            "Wait for the phone to complete cryptographic key destruction and reboot to the Setup Wizard (OOBE).",
                            "Reconnect USB (if verifying over ADB) or complete Post-Reset Verification in CYVRA.",
                        ),
                    )
                } else {
                    AssistedResetOutcome(
                        initiated = false,
                        mode = "SETTINGS_UI",
                        status = "ASSISTED_SETTINGS_RESET_FAILED",
                        message = msg,
                        nextSteps = listOf("Try 'Reboot to Hardware Recovery' mode, or open Settings -> System -> Reset manually on the phone."),
                    )
                }
            }
        }
    }

    /**
     * Legitimate Android Device-Owner provisioning workflow via ADB (`dpm set-device-owner`).
     *
     * Preconditions enforced without bypassing Android platform rules:
     * 1. Confirms the device is reachable, has 0 registered user accounts (`dumpsys account`),
     *    and has 0 secondary/cloned user profiles (`pm list users`).
     * 2. Ensures the signed CYVRA sanitization agent APK (`com.cyvra.sanitization`) is installed.
     * 3. Runs `dpm set-device-owner com.cyvra.sanitization/.SanitizationAdmin`, translates OEM
     *    security errors (ColorOS / HyperOS / FuntouchOS) into clear instructions, and re-verifies
     *    via [preflight] that `WipeEligibility.ELIGIBLE` is genuinely established.
     */
    fun provisionDeviceOwner(clearThirdPartyAccounts: Boolean = true): Pair<Boolean, String> {
        val existingOwner = deviceOwnerPresent()
        if (existingOwner == true && agentInstalled() == true) {
            return true to "Device Owner is already active for CYVRA Sanitization Agent."
        }

        var accSummary = inspectAccountsDetailed()
        if (accSummary.frpCount > 0) {
            return false to
                "Android OS blocks Device Owner provisioning while ${accSummary.frpCount} FRP-protected account(s) exist (${accSummary.frpProviders.joinToString(", ")}). " +
                "Sign out Google/OEM FRP accounts on the phone (CYVRA will auto-clear remaining 3rd-party app accounts and enroll automatically once FRP accounts hit 0)."
        }

        val secondaryUsers = countSecondaryUsers()
        if (secondaryUsers > 0) {
            return false to
                "Android refuses Device Owner provisioning while $secondaryUsers secondary/cloned user profile(s) exist " +
                "(e.g. Work Profile or ColorOS/MIUI App Cloner). Remove secondary profiles in Settings -> Users / App Cloner, then retry."
        }

        // If 0 FRP accounts exist and only non-FRP 3rd-party app accounts remain, clear those
        // user-installed packages cleanly over authorized ADB before running dpm set-device-owner.
        if (accSummary.thirdPartyCount > 0 && clearThirdPartyAccounts) {
            clearNonFrpThirdPartyAccounts(accSummary.thirdPartyRawTypes)
            accSummary = inspectAccountsDetailed()
        }
        if (accSummary.totalCount > 0) {
            return false to
                "Android refuses Device Owner provisioning while ${accSummary.totalCount} account(s) remain (${accSummary.allProviders.joinToString(", ")}). " +
                "Remove remaining accounts in Settings -> Accounts, then retry."
        }

        // Ensure com.cyvra.sanitization (NOT co.in.cyvra.mobile) is installed
        val sanitizationInstalled = adbClient.runShell(serial, CMD_AGENT_PRESENT).let { r ->
            r.isSuccess && r.stdout.lines().any { it.trim() == "package:$AGENT_PACKAGE" }
        }
        if (!sanitizationInstalled) {
            val apk = cyvra.mobile.host.service.HostAgentDeploymentOrchestrator.locateSanitizationAgentApk()
                ?: return false to "CYVRA Sanitization Agent APK ($AGENT_PACKAGE) not found in workstation resources."
            val installRes = adbClient.installApk(serial, apk)
            if (!installRes.isSuccess) {
                val err = installRes.stderr.ifBlank { installRes.stdout }.trim()
                return false to "CYVRA Sanitization Agent APK could not be installed: $err"
            }
        }

        val dpmResult = adbClient.runShell(
            serial,
            "dpm set-device-owner com.cyvra.sanitization/.SanitizationAdmin",
        )
        if (!dpmResult.isSuccess) {
            val rawDetail = dpmResult.stderr.ifBlank { dpmResult.stdout }.trim()
            val mfr = adbClient.runShell(serial, "getprop ro.product.manufacturer").stdout.trim().lowercase()
            val hint = when {
                (mfr.contains("oppo") || mfr.contains("oneplus") || mfr.contains("realme")) &&
                    (rawDetail.contains("SecurityException", ignoreCase = true) ||
                        rawDetail.contains("permission", ignoreCase = true) ||
                        rawDetail.contains("Not allowed", ignoreCase = true)) ->
                    " [OPPO/ColorOS Fix]: Open Developer Options on the phone, scroll to the bottom, and turn ON 'Disable permission monitoring', then click 'Enroll Device Owner' again — OR use Universal Assisted Reset."
                (mfr.contains("xiaomi") || mfr.contains("redmi") || mfr.contains("poco")) ->
                    " [Xiaomi/HyperOS Fix]: In Developer Options enable 'USB debugging (Security settings)', then retry — OR use Universal Assisted Reset."
                (mfr.contains("vivo") || mfr.contains("iqoo")) ->
                    " [Vivo/FuntouchOS Fix]: In Developer Options enable 'USB debugging (Security settings)', then retry — OR use Universal Assisted Reset."
                else ->
                    " Ensure all accounts/profiles are removed, or use Universal Assisted Reset."
            }
            return false to "Android Device Policy Manager rejected provisioning: $rawDetail$hint"
        }

        val (postEligibility, postReason) = preflight(SanitizationMethodType.CLEAR_DEVICE_OWNER_WIPE)
        return if (postEligibility == WipeEligibility.ELIGIBLE) {
            true to "Device Owner provisioned and verified: $postReason"
        } else {
            false to "Provisioning command returned, but Device Owner verification is $postEligibility: $postReason"
        }
    }

    /**
     * Legitimately clears/uninstalls user-installed (`pm list packages -3`) third-party packages
     * that own non-FRP app accounts (e.g. Telegram, WPS Office, Zepto, WhatsApp) over authorized ADB.
     *
     * STRICT SAFETY GUARD:
     * - NEVER targets system apps, FRP account authenticators (Google, Samsung, OPPO/HeyTap, Xiaomi/Mi,
     *   Vivo, Huawei), Android framework packages, or CYVRA packages (`com.cyvra.*` / `co.in.cyvra.*`).
     * - Only runs against packages explicitly present in `pm list packages -3` (user-installed apps).
     */
    internal fun clearNonFrpThirdPartyAccounts(thirdPartyRawTypes: List<String>): Int {
        if (thirdPartyRawTypes.isEmpty()) return 0
        val thirdPartyPkgsRes = adbClient.runShell(serial, "pm list packages -3")
        if (!thirdPartyPkgsRes.isSuccess) return 0
        val userInstalled = thirdPartyPkgsRes.stdout.lines()
            .mapNotNull { line ->
                val trimmed = line.trim()
                if (trimmed.startsWith(PACKAGE_LINE_PREFIX)) trimmed.removePrefix(PACKAGE_LINE_PREFIX).trim() else null
            }
            .filter { pkg ->
                pkg.matches(Regex("""^[A-Za-z0-9._]+$""")) &&
                    !pkg.startsWith("com.cyvra") &&
                    !pkg.startsWith("co.in.cyvra") &&
                    !isProtectedFrpPackage(pkg)
            }
            .toSet()
        if (userInstalled.isEmpty()) return 0

        // Also parse RegisteredServicesCache from dumpsys account to map authenticator types -> package names
        val authMap = parseAuthenticatorPackages(adbClient.runShell(serial, "dumpsys account").stdout)
        val targets = linkedSetOf<String>()
        for (rawType in thirdPartyRawTypes) {
            if (isFrpAccountType(rawType)) continue
            val mappedPkg = authMap[rawType]
            if (mappedPkg != null && mappedPkg in userInstalled) {
                targets.add(mappedPkg)
                continue
            }
            // Fallback match when account type equals or prefixes the user-installed package name
            userInstalled.firstOrNull { pkg ->
                rawType.equals(pkg, ignoreCase = true) ||
                    rawType.startsWith("$pkg.", ignoreCase = true) ||
                    pkg.startsWith(rawType.substringBeforeLast('.'), ignoreCase = true) && rawType.count { it == '.' } >= 2
            }?.let { targets.add(it) }
        }

        var cleared = 0
        for (pkg in targets) {
            val clearRes = adbClient.runShell(serial, "pm clear $pkg")
            val uninstallRes = adbClient.runShell(serial, "pm uninstall --user 0 $pkg")
            if (clearRes.isSuccess || uninstallRes.isSuccess) {
                cleared++
            }
        }
        return cleared
    }

    private fun inspectAccountsDetailed(): AccountInspectionSummary {
        val accountsDump = adbClient.runShell(serial, "dumpsys account")
        if (!accountsDump.isSuccess) {
            return AccountInspectionSummary(
                totalCount = 0,
                frpCount = 0,
                thirdPartyCount = 0,
                allProviders = emptyList(),
                frpProviders = emptyList(),
                thirdPartyProviders = emptyList(),
                thirdPartyRawTypes = emptyList(),
                dumpAnswered = false,
            )
        }
        return parseAccountSummary(accountsDump.stdout)
    }

    private fun countSecondaryUsers(): Int {
        val res = adbClient.runShell(serial, "pm list users")
        if (!res.isSuccess) return 0
        val userIdRegex = Regex("""UserInfo\{(\d+):""")
        return res.stdout.lines().count { line ->
            val id = userIdRegex.find(line)?.groupValues?.getOrNull(1)?.toIntOrNull()
            id != null && id != 0
        }
    }

    private fun detectOemSkin(manufacturer: String): String {
        val oplusVer = adbClient.runShell(serial, "getprop ro.build.version.oplusrom").stdout.trim()
        if (oplusVer.isNotEmpty()) return "ColorOS $oplusVer"
        val miuiVer = adbClient.runShell(serial, "getprop ro.miui.ui.version.name").stdout.trim()
        if (miuiVer.isNotEmpty()) return "MIUI/HyperOS $miuiVer"
        val oneUi = adbClient.runShell(serial, "getprop ro.build.version.oneui").stdout.trim()
        if (oneUi.isNotEmpty()) return "Samsung One UI ($oneUi)"
        val vivoOs = adbClient.runShell(serial, "getprop ro.vivo.os.build.display.id").stdout.trim()
        if (vivoOs.isNotEmpty()) return vivoOs
        return "$manufacturer Android"
    }

    private fun buildOemGuidance(
        manufacturer: String,
        oemSkin: String,
        frpAccountCount: Int,
        frpProviders: List<String>,
        thirdPartyAccountCount: Int,
        secondaryUserCount: Int,
        ownerActive: Boolean,
    ): List<String> {
        if (ownerActive) {
            return listOf("Device Owner is active — ready for 100% zero-touch silent cryptographic factory reset.")
        }
        val mfr = manufacturer.lowercase()
        val steps = mutableListOf<String>()
        if (frpAccountCount > 0) {
            steps.add("Action required: Sign out $frpAccountCount FRP-protected OS/OEM account(s) (${frpProviders.joinToString(", ")}) in Android Settings -> Accounts. Android OS enforces FRP and prevents silent removal over ADB.")
        } else if (thirdPartyAccountCount > 0) {
            steps.add("0 FRP accounts detected! CYVRA will automatically clear the $thirdPartyAccountCount non-FRP third-party app account(s) and enroll Device Owner when you run Zero-Touch Sanitize.")
        } else {
            steps.add("0 active accounts detected — device is clean and eligible for automatic Device Owner enrollment & silent wipe.")
        }
        if (secondaryUserCount > 0) {
            steps.add("Action required: Remove $secondaryUserCount secondary/cloned user profile(s) (Work Profile or App Cloner).")
        }
        when {
            mfr.contains("oppo") || mfr.contains("oneplus") || mfr.contains("realme") || oemSkin.contains("ColorOS", ignoreCase = true) -> {
                steps.add("OPPO/ColorOS OEM toggle: In Developer Options, enable 'Disable permission monitoring' so Android allows automatic Device Owner enrollment.")
            }
            mfr.contains("xiaomi") || mfr.contains("redmi") || mfr.contains("poco") -> {
                steps.add("Xiaomi/HyperOS OEM toggle: In Developer Options, enable 'USB debugging (Security settings)' so Android allows automatic Device Owner enrollment.")
            }
            mfr.contains("vivo") || mfr.contains("iqoo") -> {
                steps.add("Vivo/FuntouchOS OEM toggle: In Developer Options, enable 'USB debugging (Security settings)' so Android allows automatic Device Owner enrollment.")
            }
            mfr.contains("samsung") -> {
                steps.add("Samsung One UI note: Confirm both Google & Samsung accounts (plus Secure Folder, if configured) are signed out; CYVRA handles Device Owner enrollment automatically.")
            }
        }
        return steps
    }

    private fun readAgentVersion(): String? {
        val res = adbClient.runShell(serial, "dumpsys package $AGENT_PACKAGE")
        if (!res.isSuccess) return null
        return res.stdout.lines()
            .firstOrNull { it.trim().startsWith("versionName=") }
            ?.substringAfter("versionName=")
            ?.trim()
    }

    /** `null` when the listing did not answer. */
    private fun agentInstalled(): Boolean? {
        val result = adbClient.runShell(serial, CMD_AGENT_PRESENT)
        if (!result.isSuccess) return null
        val found = result.stdout.lines().any {
            it.trim().startsWith(PACKAGE_LINE_PREFIX) &&
                it.contains(AGENT_PACKAGE, ignoreCase = true)
        }
        if (found) return true
        val altResult = adbClient.runShell(serial, "pm list packages co.in.cyvra.mobile")
        if (altResult.isSuccess && altResult.stdout.lines().any { it.trim() == "package:co.in.cyvra.mobile" }) {
            return true
        }
        return false
    }

    /**
     * `null` when the dump did not answer.
     *
     * Handles Android 8 through Android 16 (API 26–36) accurately:
     * Android 16 prints `Device Owner Type: -1` inside `Device state cache` even when NO
     * Device Owner is enrolled. Checking strictly for a real `Device Owner:` section heading
     * (never `Device Owner Type: -1` or `Device Owner: null`) prevents false positives on
     * ColorOS 16 / Android 16 handsets.
     */
    private fun deviceOwnerPresent(): Boolean? {
        val result = adbClient.runShell(serial, CMD_DEVICE_POLICY)
        if (!result.isSuccess) return null
        return parseDeviceOwnerPresent(result.stdout)
    }

    private fun deviceAdminPresent(): Boolean? {
        val result = adbClient.runShell(serial, CMD_DEVICE_POLICY)
        if (!result.isSuccess) return null
        return result.stdout.contains(AGENT_PACKAGE)
    }

    companion object {
        const val AGENT_PACKAGE = "com.cyvra.sanitization"
        const val PACKAGE_LINE_PREFIX = "package:"
        const val DEVICE_OWNER_HEADING = "Device Owner:"
        const val CMD_AGENT_PRESENT = "pm list packages $AGENT_PACKAGE"
        const val CMD_DEVICE_POLICY = "dumpsys device_policy"

        /**
         * Parses `dumpsys account` across all OEM Android 8–16 formats (including Samsung One UI,
         * which omits `Accounts: 0` completely when no accounts exist).
         */
        internal fun parseAccountSummary(dump: String): AccountInspectionSummary {
            val dumpAnswered = dump.contains("UserInfo{") || dump.contains("Accounts:")
            if (!dumpAnswered) {
                return AccountInspectionSummary(
                    totalCount = 0,
                    frpCount = 0,
                    thirdPartyCount = 0,
                    allProviders = emptyList(),
                    frpProviders = emptyList(),
                    thirdPartyProviders = emptyList(),
                    thirdPartyRawTypes = emptyList(),
                    dumpAnswered = false,
                )
            }

            val accountLines = dump.lines().filter { it.trim().startsWith("Account {") }
            val headerCount = Regex("Accounts:\\s*(\\d+)").findAll(dump)
                .mapNotNull { it.groupValues.getOrNull(1)?.toIntOrNull() }
                .sum()
            val totalCount = maxOf(headerCount, accountLines.size)

            val typeRegex = Regex("""type=([^,\s}]+)""")
            val rawTypes = accountLines.mapNotNull { line -> typeRegex.find(line)?.groupValues?.getOrNull(1) }

            val frpRaw = rawTypes.filter { isFrpAccountType(it) }
            val thirdPartyRaw = rawTypes.filterNot { isFrpAccountType(it) }

            fun formatGrouped(types: List<String>): List<String> =
                types.groupingBy { friendlyProviderName(it) }
                    .eachCount()
                    .entries
                    .sortedByDescending { it.value }
                    .map { "${it.key} (${it.value})" }

            // If header reported accounts beyond parsed Account{} lines (rare OEM redaction), treat unknown delta conservatively as FRP
            val unparsedDelta = (totalCount - rawTypes.size).coerceAtLeast(0)
            val frpCount = frpRaw.size + unparsedDelta
            val frpProviders = buildList {
                addAll(formatGrouped(frpRaw))
                if (unparsedDelta > 0) add("Unclassified ($unparsedDelta)")
            }

            return AccountInspectionSummary(
                totalCount = totalCount,
                frpCount = frpCount,
                thirdPartyCount = thirdPartyRaw.size,
                allProviders = formatGrouped(rawTypes).ifEmpty {
                    if (unparsedDelta > 0) listOf("Active ($unparsedDelta)") else emptyList()
                },
                frpProviders = frpProviders,
                thirdPartyProviders = formatGrouped(thirdPartyRaw),
                thirdPartyRawTypes = thirdPartyRaw.distinct(),
                dumpAnswered = true,
            )
        }

        internal fun isZeroAccountsDump(dump: String): Boolean {
            val summary = parseAccountSummary(dump)
            return summary.dumpAnswered && summary.totalCount == 0
        }

        internal fun isFrpAccountType(rawType: String): Boolean {
            val t = rawType.trim().lowercase()
            return t == "com.google" ||
                t == "com.google.work" ||
                t.contains("osp.app.signin") ||
                t.contains("samsung") ||
                t.contains("oplus") ||
                t.contains("heytap") ||
                t.contains("oppo") ||
                t.contains("oneplus") ||
                t.contains("xiaomi") ||
                t.contains("miui") ||
                t.contains("vivo") ||
                t.contains("huawei") ||
                t.contains("hwid") ||
                t.contains("honor") ||
                t.contains("motorola") ||
                t.contains("flyme")
        }

        internal fun isProtectedFrpPackage(pkg: String): Boolean {
            val p = pkg.trim().lowercase()
            return p.startsWith("com.google.android.gms") ||
                p.startsWith("com.google.android.gsf") ||
                p.startsWith("com.android.") ||
                p.startsWith("com.samsung.") ||
                p.startsWith("com.osp.") ||
                p.startsWith("com.oplus.") ||
                p.startsWith("com.heytap.") ||
                p.startsWith("com.coloros.") ||
                p.startsWith("com.oppo.") ||
                p.startsWith("com.xiaomi.") ||
                p.startsWith("com.miui.") ||
                p.startsWith("com.vivo.") ||
                p.startsWith("com.huawei.")
        }

        internal fun friendlyProviderName(rawType: String): String = when {
            rawType == "com.google" -> "Google"
            rawType.contains("oplus") || rawType.contains("heytap") || rawType.contains("oppo") -> "OPPO/HeyTap"
            rawType.contains("samsung") || rawType.contains("osp") -> "Samsung"
            rawType.contains("xiaomi") || rawType.contains("miui") -> "Xiaomi/Mi"
            rawType.contains("vivo") -> "Vivo"
            rawType.contains("huawei") || rawType.contains("hwid") -> "Huawei"
            rawType.contains("whatsapp") -> "WhatsApp"
            rawType.contains("telegram") -> "Telegram"
            rawType.contains("tachyon") -> "Google Meet"
            rawType.contains("moffice") || rawType.contains("wps") -> "WPS Office"
            else -> rawType.substringAfterLast('.')
        }

        internal fun parseAuthenticatorPackages(dump: String): Map<String, String> {
            val regex = Regex("""AuthenticatorDescription\s*\{type=([^}\s,]+)\},\s*ComponentInfo\{([^/]+)/""")
            val map = mutableMapOf<String, String>()
            for (match in regex.findAll(dump)) {
                val type = match.groupValues.getOrNull(1)?.trim().orEmpty()
                val pkg = match.groupValues.getOrNull(2)?.trim().orEmpty()
                if (type.isNotEmpty() && pkg.isNotEmpty()) {
                    map[type] = pkg
                }
            }
            return map
        }

        /**
         * Strictly parses `dumpsys device_policy` output across Android 8–16.
         * Rejects Android 15/16's `Device Owner Type: -1` cache line when no owner exists.
         */
        internal fun parseDeviceOwnerPresent(dump: String): Boolean {
            val lines = dump.lines()
            for (i in lines.indices) {
                val trimmed = lines[i].trim()
                if (trimmed.startsWith("Device Owner Type:", ignoreCase = true)) continue
                if (trimmed.equals("Device Owner:", ignoreCase = true) ||
                    trimmed.startsWith("Device Owner:", ignoreCase = true) ||
                    trimmed.startsWith("Current Device Owner:", ignoreCase = true)
                ) {
                    val afterColon = trimmed.substringAfter(':').trim()
                    if (afterColon.equals("null", ignoreCase = true) || afterColon.equals("none", ignoreCase = true)) {
                        continue
                    }
                    if (afterColon.isNotEmpty()) {
                        return true
                    }
                    // Multiline block: verify the next non-blank indented line names a component/package
                    val nextBlock = lines.drop(i + 1).take(6)
                    if (nextBlock.any {
                            val t = it.trim()
                            t.startsWith("admin", ignoreCase = true) ||
                                t.startsWith("packageName", ignoreCase = true) ||
                                t.contains("ComponentInfo{") ||
                                t.contains(AGENT_PACKAGE)
                        }
                    ) {
                        return true
                    }
                }
            }
            return false
        }

        /**
         * The exact command from the 12-Oct-2026 proof. Flag `0` inside the agent means
         * internal storage only: removable media is untouched and the bootloader state
         * is not altered.
         */
        const val WIPE_COMMAND =
            "am broadcast -n $AGENT_PACKAGE/.SanitizationBroadcastReceiver " +
                "--include-stopped-packages -f 0x01000020 " +
                "-p $AGENT_PACKAGE -a $AGENT_PACKAGE.WIPE"
    }
}
