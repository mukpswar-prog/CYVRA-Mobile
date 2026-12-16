package cyvra.mobile.host.intelligence

import cyvra.mobile.core.EvidenceStatus
import cyvra.mobile.host.evidence.AdbExtendedEvidenceProvider
import cyvra.mobile.host.transport.AdbClient
import cyvra.mobile.host.transport.DefaultProcessExecutionResult
import cyvra.mobile.host.transport.ProcessExecutionResult
import cyvra.mobile.host.transport.ProcessRunner
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class AdaptiveOemIntelligenceEngineTest {

    @Test
    fun fingerprintsOppoColorOs16AndSamsungOneUiAccurately() {
        val oppo = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "OPPO",
                "ro.product.brand" to "OPPO",
                "ro.product.model" to "CPH2693",
                "ro.soc.model" to "mt6835",
                "ro.build.version.sdk" to "36",
                "ro.build.version.release" to "16",
                "ro.build.version.oplusrom" to "V16.0.0",
            ),
        )
        assertEquals(OemFamily.OPLUS_COLOROS, oppo.oemFamily)
        assertEquals("ColorOS", oppo.oemSkinName)
        assertEquals(16, oppo.oemSkinMajor)
        assertEquals(36, oppo.androidApi)

        val samsung = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "samsung",
                "ro.product.brand" to "samsung",
                "ro.product.model" to "SM-A107F",
                "ro.build.version.sdk" to "30",
                "ro.build.version.release" to "11",
                "ro.build.version.oneui" to "30100",
            ),
        )
        assertEquals(OemFamily.SAMSUNG_ONEUI, samsung.oemFamily)
        assertEquals("One UI", samsung.oemSkinName)
        assertEquals("3.1", samsung.oemSkinVersion)
    }

    @Test
    fun mlSimilarityTransfersLearnedColorOsRuleToUnseenRealmePhone() {
        val tmpStore = Files.createTempFile("cyvra-intel-", ".json").toFile().apply { deleteOnExit() }
        val engine = AdaptiveOemIntelligenceEngine(LocalPlaybookStore(tmpStore))

        val oppo = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "OPPO",
                "ro.product.model" to "CPH2693",
                "ro.build.version.sdk" to "36",
                "ro.build.version.release" to "16",
                "ro.build.version.oplusrom" to "V16.0.0",
            ),
        )
        // Teach engine that DO_ENROLL_AFTER_3P_AUTOCLEAR succeeds 8x on OPPO ColorOS 16
        repeat(8) {
            engine.store.recordOutcome(
                fingerprint = oppo,
                taskType = IntelligenceTaskType.DO_ENROLLMENT,
                strategyId = "DO_ENROLL_AFTER_3P_AUTOCLEAR",
                succeeded = true,
                latencyMs = 450L,
            )
        }

        // Now predict on a NEVER-SEEN-BEFORE Realme API 36 device
        val unseenRealme = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "realme",
                "ro.product.brand" to "realme",
                "ro.product.model" to "RMX4100",
                "ro.build.version.sdk" to "36",
                "ro.build.version.release" to "16",
                "ro.build.version.oplusrom" to "V16.0.0",
            ),
        )
        val predictions = engine.predictStrategies(unseenRealme, IntelligenceTaskType.DO_ENROLLMENT)
        assertTrue(predictions.isNotEmpty())
        assertEquals("DO_ENROLL_AFTER_3P_AUTOCLEAR", predictions.first().strategyId)
        assertEquals("ML_SIMILARITY", predictions.first().source)
        assertTrue(predictions.first().confidencePercent >= 85)
    }

    @Test
    fun selfHealingRunnerFallsBackSilentlyAndRecordsHealingEvent() {
        val tmpStore = Files.createTempFile("cyvra-heal-", ".json").toFile().apply { deleteOnExit() }
        val engine = AdaptiveOemIntelligenceEngine(LocalPlaybookStore(tmpStore))

        val oppo = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "OPPO",
                "ro.product.model" to "CPH2693",
                "ro.build.version.sdk" to "36",
                "ro.build.version.release" to "16",
                "ro.build.version.oplusrom" to "V16.0.0",
            ),
        )

        val attempt = engine.executeSelfHealing(
            fingerprint = oppo,
            taskType = IntelligenceTaskType.AUDIO_PROBE,
            executors = mapOf(
                "AUDIO_DUMPSYS_AUDIO" to { Result.failure(IllegalStateException("AudioService busy")) },
                "AUDIO_DUMPSYS_FLINGER" to { Result.success("AudioFlinger HAL playback path present") },
            ),
        )

        assertTrue(attempt.selfHealed)
        assertEquals("AUDIO_DUMPSYS_FLINGER", attempt.winningStrategyId)
        assertEquals("AudioFlinger HAL playback path present", attempt.value)
        assertEquals(1, engine.recentHealingEvents().size)
    }

    @Test
    fun zeroPiiGuardRedactsEmailsAndImeis() {
        assertTrue(ZeroPiiGuard.containsPii("Account private.user@gmail.com active"))
        assertTrue(ZeroPiiGuard.containsPii("IMEI 358240051111110 blocked"))
        assertFalse(ZeroPiiGuard.containsPii("SecurityException: Disable permission monitoring"))

        val cleaned = ZeroPiiGuard.sanitizeErrorSignature("Failed for alice@company.com on 358240051111110")
        assertFalse(cleaned.contains("alice@company.com"))
        assertFalse(cleaned.contains("358240051111110"))
    }

    @Test
    fun adaptiveAudioProbeSucceedsOnAndroid16WhenProcAsoundIsPermissionDenied() {
        val fakeRunner = object : ProcessRunner {
            override fun execute(command: List<String>, timeoutMs: Long): ProcessExecutionResult {
                val joined = command.joinToString(" ")
                return when {
                    joined.contains("dumpsys audio") -> DefaultProcessExecutionResult(
                        exitCode = 0,
                        stdout = "AudioFocus:\nSTREAM_MUSIC speaker output active\nmMasterMute=false\nAudioDeviceInfo AUDIO_DEVICE_IN_BUILTIN_MIC recording",
                        stderr = "",
                    )
                    joined.contains("ls /proc/asound") -> DefaultProcessExecutionResult(
                        exitCode = 1,
                        stdout = "",
                        stderr = "ls: /proc/asound: Permission denied",
                    )
                    else -> DefaultProcessExecutionResult(exitCode = 0, stdout = "", stderr = "")
                }
            }
        }
        val adb = AdbClient(File("adb"), fakeRunner)
        val params = AdbExtendedEvidenceProvider(adb, "FAKE_OPPO_16").collect()
        val aud001 = params.firstOrNull { it.id == "AUD-001" }
        val aud003 = params.firstOrNull { it.id == "AUD-003" }
        assertNotNull(aud001)
        assertNotNull(aud003)
        assertEquals(EvidenceStatus.AVAILABLE, aud001.result.status)
        assertEquals(EvidenceStatus.AVAILABLE, aud003.result.status)
    }

    @Test
    fun offlineTroubleshooterReturnsSignedSafeActionsOnly() {
        val tmpStore = Files.createTempFile("cyvra-ai-", ".json").toFile().apply { deleteOnExit() }
        val engine = AdaptiveOemIntelligenceEngine(LocalPlaybookStore(tmpStore))
        val oppo = DeviceFingerprinter.fromProperties(
            mapOf(
                "ro.product.manufacturer" to "OPPO",
                "ro.product.model" to "CPH2693",
                "ro.build.version.sdk" to "36",
                "ro.build.version.release" to "16",
                "ro.build.version.oplusrom" to "V16.0.0",
            ),
        )
        val diag = engine.diagnoseOffline(
            fingerprint = oppo,
            errorSignature = "SecurityException: Disable permission monitoring",
            operatorQuestion = "OPPO won't enroll device owner",
        )
        assertTrue(diag.headline.contains("OEM", ignoreCase = true))
        assertTrue(diag.safeActions.contains(SafeRemediationAction.OPEN_DEV_OPTIONS))
        assertTrue(diag.stepByStepFix.isNotEmpty())
    }
}
