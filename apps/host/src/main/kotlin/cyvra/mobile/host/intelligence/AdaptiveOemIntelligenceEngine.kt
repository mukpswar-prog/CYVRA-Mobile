package cyvra.mobile.host.intelligence

import kotlinx.serialization.Serializable
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedDeque
import kotlin.math.exp
import kotlin.math.roundToInt

@Serializable
data class StrategyPrediction(
    val strategyId: String,
    val title: String,
    val confidencePercent: Int,
    val source: String, // LEARNED_EXACT | ML_SIMILARITY | FLEET_PLAYBOOK | CATALOG_PRIOR
    val rationale: String,
)

@Serializable
data class SelfHealingEvent(
    val timestampUtc: String,
    val oemLabel: String,
    val taskType: IntelligenceTaskType,
    val failedStrategyId: String?,
    val winningStrategyId: String,
    val errorSignature: String,
    val summary: String,
    val oemFamily: OemFamily = OemFamily.GENERIC_AOSP,
    val manufacturer: String = "Unknown",
    val modelFamily: String = "UNKNOWN",
    val androidApi: Int = 34,
    val oemSkinMajor: Int = 0,
    val latencyMs: Long = 0L,
    val recovered: Boolean = true,
)

@Serializable
data class AiDiagnosisResult(
    val headline: String,
    val plainEnglishRootCause: String,
    val oemMenuPath: String,
    val stepByStepFix: List<String>,
    val safeActions: List<SafeRemediationAction>,
    val confidencePercent: Int,
    val source: String, // LOCAL_EXPERT_ENGINE | CLOUD_GEMINI_COPILOT
    val learnedRuleMatch: String? = null,
)

data class SelfHealingAttemptResult<T>(
    val value: T?,
    val winningStrategyId: String?,
    val failedStrategies: List<Pair<String, String>>,
    val selfHealed: Boolean,
)

/**
 * CYVRA Adaptive OEM Intelligence Engine (v3.0.0)
 *
 * Combines:
 * - Layer 1: Universal OEM Fingerprinting (Android 8–16 across 9 OEM families)
 * - Layer 2: On-Device ML Similarity Strategy Predictor + Self-Healing Runner + Local Learning Store
 * - Layer 4 (Offline): Deterministic Multi-OEM Knowledge Graph Troubleshooter
 */
class AdaptiveOemIntelligenceEngine(
    val store: LocalPlaybookStore = LocalPlaybookStore(),
) {
    private val fingerprintsBySerial = ConcurrentHashMap<String, DeviceFingerprint>()
    private val recentEvents = ConcurrentLinkedDeque<SelfHealingEvent>()

    fun cacheFingerprint(serial: String, fingerprint: DeviceFingerprint) {
        fingerprintsBySerial[serial] = fingerprint
    }

    fun fingerprintFor(serial: String): DeviceFingerprint? = fingerprintsBySerial[serial]

    fun recentHealingEvents(limit: Int = 25): List<SelfHealingEvent> =
        recentEvents.take(limit)

    /**
     * Weighted Feature-Similarity + Bayesian Beta Posterior ML Predictor.
     *
     * Even for a brand-new never-seen-before phone model (e.g., Realme Android 16),
     * feature similarity matches previously learned ColorOS/Oplus API 36 devices
     * and predicts the highest-probability strategy on attempt #1.
     */
    fun predictStrategies(
        fingerprint: DeviceFingerprint,
        taskType: IntelligenceTaskType,
    ): List<StrategyPrediction> {
        val candidates = SignedPlaybookCatalog.byTask(taskType)
            .filter { fingerprint.androidApi in it.minApi..it.maxApi }
            .ifEmpty { SignedPlaybookCatalog.byTask(taskType) }

        val learned = store.allRecords().filter { it.taskType == taskType }

        return candidates.map { strategy ->
            val familyPrior = if (fingerprint.oemFamily in strategy.preferredFamilies) {
                strategy.basePriority
            } else {
                (strategy.basePriority * 0.72).coerceIn(0.15, 0.90)
            }

            var weightedSuccesses = 0.0
            var weightedTotal = 0.0
            var exactMatchCount = 0
            var fleetBacked = false
            var bestSimilarity = 0.0

            for (rec in learned) {
                if (rec.strategyId != strategy.id) continue
                val sim = featureSimilarity(fingerprint, rec)
                if (sim < 0.20) continue
                if (sim > bestSimilarity) bestSimilarity = sim
                if (sim >= 0.95) exactMatchCount += rec.attempts
                if (rec.source == "FLEET_PLAYBOOK") fleetBacked = true
                weightedSuccesses += rec.successes * sim
                weightedTotal += rec.attempts * sim
            }

            // Bayesian Beta posterior centered on catalog familyPrior (pseudo-count = 4)
            val priorAlpha = familyPrior * 4.0
            val priorBeta = (1.0 - familyPrior) * 4.0
            val posterior = (weightedSuccesses + priorAlpha) / (weightedTotal + priorAlpha + priorBeta)
            val confidence = (posterior * 100.0).roundToInt().coerceIn(15, 99)

            val (source, rationale) = when {
                exactMatchCount > 0 -> "LEARNED_EXACT" to
                    "Verified directly on ${fingerprint.manufacturer} ${fingerprint.model} (API ${fingerprint.androidApi}) across $exactMatchCount run(s)."
                weightedTotal >= 0.5 && fleetBacked -> "FLEET_PLAYBOOK" to
                    "Matched via CYVRA Fleet Playbook (${(bestSimilarity * 100).roundToInt()}% OS/OEM similarity to ${fingerprint.oemSkinName})."
                weightedTotal >= 0.5 -> "ML_SIMILARITY" to
                    "Predicted via ML similarity (${(bestSimilarity * 100).roundToInt()}% match to previously learned ${fingerprint.oemFamily.displayName} phones)."
                else -> "CATALOG_PRIOR" to
                    "Signed CYVRA Multi-OEM Catalog default for ${fingerprint.oemSkinName} (Android ${fingerprint.androidRelease})."
            }

            StrategyPrediction(
                strategyId = strategy.id,
                title = strategy.title,
                confidencePercent = confidence,
                source = source,
                rationale = rationale,
            )
        }.sortedByDescending { it.confidencePercent }
    }

    /**
     * Self-Healing Multi-Strategy Execution Engine.
     *
     * Executes candidate handlers in ML-predicted order. If Strategy #1 fails on an
     * unfamiliar OEM/SELinux build, silently falls back to Strategy #2 -> #3, records
     * the winning strategy in [LocalPlaybookStore], and emits a transparent healing event.
     */
    fun <T> executeSelfHealing(
        fingerprint: DeviceFingerprint,
        taskType: IntelligenceTaskType,
        executors: Map<String, () -> Result<T>>,
    ): SelfHealingAttemptResult<T> {
        val ranked = predictStrategies(fingerprint, taskType)
            .map { it.strategyId }
            .filter { executors.containsKey(it) }
            .ifEmpty { executors.keys.toList() }

        val failed = mutableListOf<Pair<String, String>>()
        for (strategyId in ranked) {
            val runner = executors[strategyId] ?: continue
            val start = System.currentTimeMillis()
            val outcome = runCatching { runner() }.getOrElse { Result.failure(it) }
            val elapsed = System.currentTimeMillis() - start

            if (outcome.isSuccess) {
                store.recordOutcome(
                    fingerprint = fingerprint,
                    taskType = taskType,
                    strategyId = strategyId,
                    succeeded = true,
                    latencyMs = elapsed,
                )
                val healed = failed.isNotEmpty()
                if (healed) {
                    val firstFail = failed.first()
                    addHealingEvent(
                        SelfHealingEvent(
                            timestampUtc = Instant.now().toString(),
                            oemLabel = "${fingerprint.manufacturer} ${fingerprint.model} (${fingerprint.oemSkinName} · API ${fingerprint.androidApi})",
                            taskType = taskType,
                            failedStrategyId = firstFail.first,
                            winningStrategyId = strategyId,
                            errorSignature = firstFail.second,
                            summary = "Auto-recovered ${taskType.name.lowercase().replace('_', ' ')}: switched from ${firstFail.first} to $strategyId and learned rule locally.",
                            oemFamily = fingerprint.oemFamily,
                            manufacturer = fingerprint.manufacturer,
                            modelFamily = fingerprint.modelFamily,
                            androidApi = fingerprint.androidApi,
                            oemSkinMajor = fingerprint.oemSkinMajor,
                            latencyMs = elapsed,
                            recovered = true,
                        ),
                    )
                }
                return SelfHealingAttemptResult(
                    value = outcome.getOrNull(),
                    winningStrategyId = strategyId,
                    failedStrategies = failed,
                    selfHealed = healed,
                )
            } else {
                val errSig = ZeroPiiGuard.sanitizeErrorSignature(outcome.exceptionOrNull()?.message ?: "EXECUTION_FAILED")
                failed += strategyId to errSig
                store.recordOutcome(
                    fingerprint = fingerprint,
                    taskType = taskType,
                    strategyId = strategyId,
                    succeeded = false,
                    latencyMs = elapsed,
                    errorSignature = errSig,
                )
            }
        }

        if (failed.isNotEmpty()) {
            val firstFail = failed.first()
            addHealingEvent(
                SelfHealingEvent(
                    timestampUtc = Instant.now().toString(),
                    oemLabel = "${fingerprint.manufacturer} ${fingerprint.model} (${fingerprint.oemSkinName} · API ${fingerprint.androidApi})",
                    taskType = taskType,
                    failedStrategyId = firstFail.first,
                    winningStrategyId = "UNMITIGATED",
                    errorSignature = firstFail.second,
                    summary = "All ${failed.size} signed strategies failed for ${taskType.name.lowercase().replace('_', ' ')} on ${fingerprint.oemSkinName} (API ${fingerprint.androidApi}). Escalated to R&D backlog.",
                    oemFamily = fingerprint.oemFamily,
                    manufacturer = fingerprint.manufacturer,
                    modelFamily = fingerprint.modelFamily,
                    androidApi = fingerprint.androidApi,
                    oemSkinMajor = fingerprint.oemSkinMajor,
                    latencyMs = 0L,
                    recovered = false,
                ),
            )
        }

        return SelfHealingAttemptResult(
            value = null,
            winningStrategyId = null,
            failedStrategies = failed,
            selfHealed = false,
        )
    }

    /**
     * Offline Expert Multi-OEM Troubleshooter (works 100% without internet).
     * Always restricts executable recommendations to [SafeRemediationAction].
     */
    fun diagnoseOffline(
        fingerprint: DeviceFingerprint?,
        errorSignature: String?,
        operatorQuestion: String?,
    ): AiDiagnosisResult {
        val combined = "${errorSignature.orEmpty()} ${operatorQuestion.orEmpty()}".lowercase()
        val family = fingerprint?.oemFamily ?: inferFamilyFromText(combined)
        val api = fingerprint?.androidApi ?: 34
        val skinLabel = fingerprint?.let { "${it.oemSkinName} ${it.oemSkinVersion} (Android ${it.androidRelease})" }
            ?: family.displayName

        val learnedHint = fingerprint?.let { fp ->
            val top = predictStrategies(fp, IntelligenceTaskType.DO_ENROLLMENT).firstOrNull()
            top?.let { "${it.title} (${it.confidencePercent}% ML confidence)" }
        }

        // 1. FRP / Account Lock Diagnosis
        if (combined.contains("account") || combined.contains("frp") || combined.contains("blocked_not_eligible") ||
            combined.contains("already some accounts")) {
            return AiDiagnosisResult(
                headline = "Android FRP Anti-Theft Lock Active ($skinLabel)",
                plainEnglishRootCause = "Android OS blocks zero-touch Device Owner enrollment while a Google or manufacturer owner account is signed in. This is a built-in Android anti-theft lock (FRP). You only need to sign out Google/OEM accounts — CYVRA automatically clears remaining third-party app accounts.",
                oemMenuPath = accountsMenuPath(family, api),
                stepByStepFix = listOf(
                    "Click 'Open Accounts Screen on Phone' below to jump directly to Accounts on the handset.",
                    "Sign out ONLY Google / OEM (Samsung, OPPO/HeyTap, Xiaomi, Vivo) accounts shown in Pre-Check.",
                    "Keep Live Auto-Watcher ON: CYVRA will automatically enroll Device Owner as soon as FRP accounts reach 0.",
                    "If prompted on OPPO/Xiaomi, ensure the OEM USB permission toggle in Developer Options is enabled.",
                ),
                safeActions = listOf(
                    SafeRemediationAction.OPEN_ACCOUNTS,
                    SafeRemediationAction.OPEN_DEV_OPTIONS,
                    SafeRemediationAction.RECHECK_READINESS,
                    SafeRemediationAction.AUTO_ENROLL_DO,
                ),
                confidencePercent = 97,
                source = "LOCAL_EXPERT_ENGINE",
                learnedRuleMatch = learnedHint,
            )
        }

        // 2. Permission Monitoring / SecurityException / ColorOS / MIUI toggle
        if (combined.contains("permission monitoring") || combined.contains("securityexception") ||
            combined.contains("not allowed to set the device owner") || combined.contains("coloros") ||
            combined.contains("miui") || combined.contains("hyperos") || combined.contains("device owner")) {
            return AiDiagnosisResult(
                headline = "OEM USB Security Toggle Required ($skinLabel)",
                plainEnglishRootCause = "${family.displayName} blocks USB Device Owner enrollment by default until one extra Developer Options switch is turned on.",
                oemMenuPath = devOptionsMenuPath(family, api),
                stepByStepFix = listOf(
                    "Click 'Open Developer Options on Phone' below.",
                    oemToggleStep(family),
                    "Verify 0 Google/OEM FRP accounts and 0 Dual/Cloned app profiles exist.",
                    "Click 'Auto-Enroll Zero-Touch Agent' — CYVRA will enroll immediately and remember this device profile.",
                ),
                safeActions = listOf(
                    SafeRemediationAction.OPEN_DEV_OPTIONS,
                    SafeRemediationAction.OPEN_ACCOUNTS,
                    SafeRemediationAction.AUTO_ENROLL_DO,
                    SafeRemediationAction.RECHECK_READINESS,
                ),
                confidencePercent = 96,
                source = "LOCAL_EXPERT_ENGINE",
                learnedRuleMatch = learnedHint,
            )
        }

        // 3. Cloned / Dual App / Secondary User
        if (combined.contains("secondary") || combined.contains("clone") || combined.contains("dual") ||
            combined.contains("multiple users") || combined.contains("999") || combined.contains("secure folder")) {
            return AiDiagnosisResult(
                headline = "Secondary / Cloned App Profile Blocking Wipe ($skinLabel)",
                plainEnglishRootCause = "Android does not allow Device Owner enrollment when a second user profile, Work Profile, Samsung Secure Folder, or Cloned/Dual App space (user 999) exists.",
                oemMenuPath = cloneProfileMenuPath(family),
                stepByStepFix = listOf(
                    "Open ${cloneProfileMenuPath(family)} on the phone.",
                    "Remove/disable any Cloned Apps, Dual Messenger, Work Profile, or Guest user.",
                    "Click 'Re-Check Device Readiness' — CYVRA will verify 0 secondary profiles and unlock zero-touch wipe.",
                ),
                safeActions = listOf(
                    SafeRemediationAction.RECHECK_READINESS,
                    SafeRemediationAction.AUTO_ENROLL_DO,
                ),
                confidencePercent = 95,
                source = "LOCAL_EXPERT_ENGINE",
                learnedRuleMatch = learnedHint,
            )
        }

        // 4. Unauthorized / USB / Driver / Offline
        if (combined.contains("unauthorized") || combined.contains("offline") || combined.contains("usb") ||
            combined.contains("driver") || combined.contains("not detected")) {
            return AiDiagnosisResult(
                headline = "USB Debugging Trust or Cable/Driver Handshake Needed",
                plainEnglishRootCause = "The phone is physically connected over USB, but Android has not yet approved this workstation's RSA debugging key (or USB mode is set to Charging Only).",
                oemMenuPath = "Phone Screen Prompt → 'Allow USB debugging' (check 'Always allow from this computer')",
                stepByStepFix = listOf(
                    "Unlock the phone screen and tap 'Allow' on the 'Allow USB debugging?' popup.",
                    "Swipe down the notification shade and change USB mode from 'Charging only' to 'File Transfer (MTP)'.",
                    "If no popup appears: Open Developer Options → tap 'Revoke USB debugging authorizations' → unplug and replug the cable.",
                    "Click 'Refresh USB / ADB Connection' below.",
                ),
                safeActions = listOf(
                    SafeRemediationAction.RECOVER_ADB_SESSION,
                    SafeRemediationAction.RECHECK_READINESS,
                ),
                confidencePercent = 94,
                source = "LOCAL_EXPERT_ENGINE",
                learnedRuleMatch = learnedHint,
            )
        }

        // 5. APK install / SDK block / Agent missing
        if (combined.contains("install_failed") || combined.contains("agent") || combined.contains("sdk") ||
            combined.contains("filtered")) {
            return AiDiagnosisResult(
                headline = "Adaptive Agent Re-Deployment Recommended ($skinLabel)",
                plainEnglishRootCause = "Android 14–16 OEM security policies occasionally block standard APK installs or restrict package visibility until the agent is installed with updated compatibility flags.",
                oemMenuPath = devOptionsMenuPath(family, api),
                stepByStepFix = listOf(
                    "Ensure 'Verify apps over USB' is turned OFF in Developer Options (if present).",
                    "Click 'Re-Install Agent (Adaptive SDK Mode)' below so CYVRA deploys v3.0.0 with Android 14–16 compatibility flags and full package visibility.",
                    "Click 'Re-Check Device Readiness' to verify agent health.",
                ),
                safeActions = listOf(
                    SafeRemediationAction.DEPLOY_AGENT_BYPASS_SDK,
                    SafeRemediationAction.OPEN_DEV_OPTIONS,
                    SafeRemediationAction.RECHECK_READINESS,
                ),
                confidencePercent = 92,
                source = "LOCAL_EXPERT_ENGINE",
                learnedRuleMatch = learnedHint,
            )
        }

        // 6. General OEM Pre-Flight Guidance
        return AiDiagnosisResult(
            headline = "Multi-OEM Pre-Check & Adaptive Readiness ($skinLabel)",
            plainEnglishRootCause = "CYVRA Adaptive Intelligence matched ${family.displayName} (Android API $api). Running a fresh Pre-Check verifies FRP accounts, OEM security toggles, and Device Owner readiness before scanning or wiping.",
            oemMenuPath = devOptionsMenuPath(family, api),
            stepByStepFix = listOf(
                "Step 1: Confirm USB Debugging is ON and 'Always allow' was tapped on the phone.",
                "Step 2: ${oemToggleStep(family)}",
                "Step 3: Sign out only Google/OEM FRP accounts — CYVRA auto-clears remaining 3rd-party app accounts.",
                "Step 4: Click 'Re-Check Device Readiness' or enable Live Auto-Watcher (2.5s).",
            ),
            safeActions = listOf(
                SafeRemediationAction.RECHECK_READINESS,
                SafeRemediationAction.OPEN_ACCOUNTS,
                SafeRemediationAction.OPEN_DEV_OPTIONS,
                SafeRemediationAction.AUTO_ENROLL_DO,
            ),
            confidencePercent = 90,
            source = "LOCAL_EXPERT_ENGINE",
            learnedRuleMatch = learnedHint,
        )
    }

    private fun featureSimilarity(fp: DeviceFingerprint, rec: LearnedStrategyStat): Double {
        var score = 0.0
        if (fp.oemFamily == rec.oemFamily) score += 0.40
        if (fp.manufacturer.equals(rec.manufacturer, ignoreCase = true)) score += 0.15
        if (fp.modelFamily.equals(rec.modelFamily, ignoreCase = true)) score += 0.15
        val apiDiff = (fp.androidApi - rec.androidApi).toDouble()
        score += 0.20 * exp(-(apiDiff * apiDiff) / 18.0)
        if (fp.oemSkinMajor > 0 && fp.oemSkinMajor == rec.oemSkinMajor) score += 0.10
        return score.coerceIn(0.0, 1.0)
    }

    private fun addHealingEvent(event: SelfHealingEvent) {
        recentEvents.addFirst(event)
        while (recentEvents.size > 40) {
            recentEvents.pollLast()
        }
    }

    private fun inferFamilyFromText(text: String): OemFamily = when {
        text.contains("oppo") || text.contains("coloros") || text.contains("oneplus") || text.contains("realme") -> OemFamily.OPLUS_COLOROS
        text.contains("samsung") || text.contains("one ui") || text.contains("knox") -> OemFamily.SAMSUNG_ONEUI
        text.contains("xiaomi") || text.contains("redmi") || text.contains("poco") || text.contains("miui") || text.contains("hyperos") -> OemFamily.XIAOMI_HYPEROS
        text.contains("vivo") || text.contains("iqoo") || text.contains("funtouch") -> OemFamily.VIVO_FUNTOUCH
        text.contains("pixel") || text.contains("google") -> OemFamily.GOOGLE_PIXEL
        text.contains("moto") -> OemFamily.MOTOROLA_MYUX
        else -> OemFamily.GENERIC_AOSP
    }

    companion object {
        fun accountsMenuPath(family: OemFamily, api: Int): String = when (family) {
            OemFamily.OPLUS_COLOROS -> if (api >= 34) "Settings → Users & accounts → Google / HeyTap" else "Settings → Users & accounts"
            OemFamily.SAMSUNG_ONEUI -> "Settings → Accounts and backup → Manage accounts"
            OemFamily.XIAOMI_HYPEROS -> "Settings → Accounts & sync (plus Xiaomi Account at top of Settings)"
            OemFamily.VIVO_FUNTOUCH -> "Settings → Accounts"
            OemFamily.GOOGLE_PIXEL, OemFamily.MOTOROLA_MYUX, OemFamily.NOTHING_OS -> "Settings → Passwords & accounts"
            OemFamily.HUAWEI_HONOR -> "Settings → Users & accounts"
            OemFamily.GENERIC_AOSP -> "Settings → Accounts / Passwords & accounts"
        }

        fun devOptionsMenuPath(family: OemFamily, api: Int): String = when (family) {
            OemFamily.OPLUS_COLOROS -> if (api >= 34) "Settings → System & update → Developer options" else "Settings → Additional settings → Developer options"
            OemFamily.SAMSUNG_ONEUI -> "Settings → Developer options (at bottom of Settings)"
            OemFamily.XIAOMI_HYPEROS -> "Settings → Additional settings → Developer options"
            OemFamily.VIVO_FUNTOUCH -> "Settings → System → Developer options"
            else -> "Settings → System → Developer options"
        }

        fun oemToggleStep(family: OemFamily): String = when (family) {
            OemFamily.OPLUS_COLOROS -> "Scroll to the bottom of Developer Options and turn ON 'Disable permission monitoring'."
            OemFamily.XIAOMI_HYPEROS -> "In Developer Options, turn ON both 'USB debugging' AND 'USB debugging (Security settings)' (and 'Install via USB')."
            OemFamily.SAMSUNG_ONEUI -> "Confirm USB Debugging is ON; if Secure Folder or Work Profile exists, uninstall/disable it."
            OemFamily.VIVO_FUNTOUCH -> "Confirm USB Debugging and 'USB debugging (Security settings)' (if shown) are ON."
            else -> "Confirm USB Debugging is ON (no extra OEM toggle required on stock Android)."
        }

        fun cloneProfileMenuPath(family: OemFamily): String = when (family) {
            OemFamily.OPLUS_COLOROS -> "Settings → Apps → App Cloner (and Settings → Users & accounts → Multiple users)"
            OemFamily.SAMSUNG_ONEUI -> "Settings → Security and privacy → Secure Folder (and Advanced features → Dual Messenger)"
            OemFamily.XIAOMI_HYPEROS -> "Settings → Apps → Dual apps (and Additional settings → Second space)"
            OemFamily.VIVO_FUNTOUCH -> "Settings → Apps → App Clone (and System → Multiple users)"
            else -> "Settings → System → Multiple users"
        }
    }
}
