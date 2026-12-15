package cyvra.mobile.host.sanitization

import cyvra.mobile.host.security.HostSecurityAuditEngine
import cyvra.mobile.host.transport.AdbClient
import cyvra.mobile.host.transport.DefaultProcessExecutionResult
import cyvra.mobile.host.transport.ProcessRunner
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * PUR-004 agent-based destructive provider.
 *
 * The tests that matter here are the refusals. A wipe path earns trust by declining
 * correctly far more than by firing, so the ineligible and unreadable cases are
 * pinned separately and must never collapse into one another.
 */
class HostDestructiveWipeProviderTest {

    private val agentPresent = "package:com.cyvra.sanitization\n"
    private val ownerPresent =
        "Device Owner:\n  adminInfo: ComponentInfo{com.cyvra.sanitization/com.cyvra.sanitization.SanitizationAdmin}\n"
    private val ownerAbsent =
        "Device Admin:\n  adminInfo: ComponentInfo{com.android.settings/.Settings}\n"

    private fun provider(vararg replies: Pair<String, String>): HostDestructiveWipeProvider {
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            val hit = replies.firstOrNull { cmd.contains(it.first) }
            if (hit != null) {
                DefaultProcessExecutionResult(0, hit.second, "")
            } else {
                DefaultProcessExecutionResult(0, "", "")
            }
        }
        return HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "serial-123")
    }

    // ------------------------------------------------------------------ eligible

    @Test
    fun `an installed and enrolled agent is the only eligible state`() {
        val (eligibility, reason) = provider(
            "pm list packages" to agentPresent,
            "dumpsys device_policy" to ownerPresent,
        ).preflight()

        assertEquals(WipeEligibility.ELIGIBLE, eligibility)
        assertTrue(reason.contains("installed"), reason)
    }

    @Test
    fun `the trigger issues exactly the command the 12-Oct proof used`() {
        val issuedCommands = mutableListOf<String>()
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            issuedCommands.add(cmd)
            DefaultProcessExecutionResult(0, "Broadcast completed: result=-1", "")
        }
        val outcome = HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s")
            .trigger(sessionUuid = "sess-1", operationId = "op-1")

        assertEquals(WipeTriggerOutcome.DELIVERED, outcome.outcome)
        assertTrue(issuedCommands.any { it.contains("am broadcast -n com.cyvra.sanitization/") && it.contains("-a com.cyvra.sanitization.ARM") })
        assertTrue(issuedCommands.any { it.contains("am broadcast -n com.cyvra.sanitization/") && it.contains("-a com.cyvra.sanitization.WIPE") })
    }

    @Test
    fun `a connection that dies as the wipe starts is INDETERMINATE, never a failure`() {
        // This is the real 14-Oct case. The wipe tears the connection down, so the
        // trigger returns non-zero while the device is already gone from ADB.
        // Reporting that as "not issued" would have recorded the outcome backwards.
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            when {
                cmd.contains("pm list packages") ->
                    DefaultProcessExecutionResult(0, agentPresent, "")
                cmd.contains("-a com.cyvra.sanitization.ARM") ->
                    DefaultProcessExecutionResult(0, "Broadcast completed: result=0", "")
                cmd.contains("-a com.cyvra.sanitization.WIPE") ->
                    DefaultProcessExecutionResult(224, "", "")
                else -> DefaultProcessExecutionResult(0, "", "")
            }
        }
        val outcome = HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s")
            .trigger()

        assertEquals(WipeTriggerOutcome.INDETERMINATE, outcome.outcome)
        assertTrue(outcome.reason!!.contains("could not be established"), outcome.reason!!)
        assertTrue(outcome.reason!!.contains("post-reboot reading"), outcome.reason!!)
    }

    @Test
    fun `every command this provider issues stays inside the supported set`() {
        val security = HostSecurityAuditEngine()
        assertTrue(security.validateAdbCommandSafety("pm list packages com.cyvra.sanitization"))
        assertTrue(security.validateAdbCommandSafety("dumpsys device_policy"))
        assertTrue(
            security.validateAdbCommandSafety(
                "am broadcast -n com.cyvra.sanitization/.SanitizationBroadcastReceiver " +
                    "-p com.cyvra.sanitization -a com.cyvra.sanitization.WIPE",
            ),
        )
        // The allowlist admits our component and nothing broader.
        assertFalse(security.validateAdbCommandSafety("am broadcast -a android.intent.action.BOOT_COMPLETED"))
        assertFalse(security.validateAdbCommandSafety("am broadcast -n com.other.app/.Receiver"))
    }

    // ------------------------------------------------------------------ refusals

    @Test
    fun `a device without the agent is refused, and the reason names the route`() {
        val (eligibility, reason) = provider(
            "pm list packages" to "package:com.android.settings\n",
        ).preflight()

        assertEquals(WipeEligibility.NOT_ELIGIBLE, eligibility)
        assertTrue(reason.contains("not installed"), reason)
        // H8: the weaker route must be described as weaker, not implied away.
        assertTrue(reason.contains("agent-based"), reason)
        assertTrue(reason.contains("agent-less"), reason)
    }

    @Test
    fun `an installed agent that is not the device owner holds no wipe authority`() {
        val (eligibility, reason) = provider(
            "pm list packages" to agentPresent,
            "dumpsys device_policy" to ownerAbsent,
        ).preflight()

        assertEquals(WipeEligibility.NOT_ELIGIBLE, eligibility)
        assertTrue(reason.contains("not the device"), reason)
    }

    @Test
    fun `an unreadable device-owner dump is INDETERMINATE, never a no`() {
        // The package listing answers, the device-owner dump fails. Reporting
        // NOT_ELIGIBLE here would be a claim about the device made from a failed read.
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            when {
                cmd.contains("pm list packages") ->
                    DefaultProcessExecutionResult(0, agentPresent, "")
                cmd.contains("dumpsys device_policy") ->
                    DefaultProcessExecutionResult(1, "", "permission denied")
                else -> DefaultProcessExecutionResult(0, "", "")
            }
        }
        val (eligibility, reason) =
            HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s").preflight()

        assertEquals(WipeEligibility.INDETERMINATE, eligibility)
        assertTrue(reason.contains("could not be read"), reason)
        assertTrue(reason.contains("No destructive step was attempted"), reason)
    }

    @Test
    fun `an unreadable package listing is INDETERMINATE, never an absent agent`() {
        val runner = ProcessRunner { _, _ -> DefaultProcessExecutionResult(1, "", "device offline") }
        val (eligibility, reason) =
            HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s").preflight()

        assertEquals(WipeEligibility.INDETERMINATE, eligibility)
        assertTrue(reason.contains("could not be established"), reason)
    }

    @Test
    fun `a device that cannot be addressed at all is NOT_ISSUED`() {
        // The device never answers the pre-check, so nothing was sent to it. This is
        // distinct from INDETERMINATE: here we KNOW no trigger went out.
        val runner = ProcessRunner { _, _ -> DefaultProcessExecutionResult(1, "", "device offline") }
        val outcome = HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s").trigger()

        assertEquals(WipeTriggerOutcome.NOT_ISSUED, outcome.outcome)
        assertNotNull(outcome.reason)
        assertTrue(outcome.reason!!.contains("was not issued"), outcome.reason!!)
    }

    @Test
    fun `android 16 Device Owner Type -1 cache line is never misread as active device owner`() {
        val android16ColorOsDump = """
            Enabled Device Admins (User 0, provisioningState: 0):
            Device state cache:
              Device Owner Type: -1
              Has PO:
        """.trimIndent()

        assertFalse(HostDestructiveWipeProvider.parseDeviceOwnerPresent(android16ColorOsDump))
        assertTrue(HostDestructiveWipeProvider.parseDeviceOwnerPresent(ownerPresent))
        assertFalse(HostDestructiveWipeProvider.parseDeviceOwnerPresent(ownerAbsent))
    }

    @Test
    fun `cryptographic erase refuses when agent is not active device owner on OPPO Android 16`() {
        val (eligibility, reason) = provider(
            "pm list packages" to agentPresent,
            "dumpsys device_policy" to "Device state cache:\n  Device Owner Type: -1\n",
            "getprop ro.crypto.state" to "encrypted\n",
            "getprop ro.crypto.type" to "file\n",
            "getprop ro.build.version.sdk" to "36\n",
            "getprop ro.product.manufacturer" to "OPPO\n",
            "dumpsys account" to "  Accounts: 7\n    Account {name=a@example.com, type=com.google}\n",
        ).preflight(cyvra.mobile.core.SanitizationMethodType.PURGE_CRYPTOGRAPHIC_ERASE)

        assertEquals(WipeEligibility.NOT_ELIGIBLE, eligibility)
        assertTrue(reason.contains("not the device owner"), reason)
        assertTrue(reason.contains("7 active account"), reason)
    }

    @Test
    fun `trigger returns NOT_ISSUED when receiver reports FAILED_NOT_DEVICE_OWNER`() {
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            when {
                cmd.contains("pm list packages") ->
                    DefaultProcessExecutionResult(0, agentPresent, "")
                cmd.contains("-a com.cyvra.sanitization.ARM") ->
                    DefaultProcessExecutionResult(0, """Broadcast completed: result=-1, data="{"status":"ARMED"}"""", "")
                cmd.contains("-a com.cyvra.sanitization.WIPE") ->
                    DefaultProcessExecutionResult(
                        0,
                        """Broadcast completed: result=2, data="{"status":"FAILED_NOT_DEVICE_OWNER","error":"Not active Device Owner"}"""",
                        "",
                    )
                else -> DefaultProcessExecutionResult(0, "", "")
            }
        }
        val outcome = HostDestructiveWipeProvider(AdbClient(File("/mock/adb"), runner), "s")
            .trigger(sessionUuid = "sess-oppo", operationId = "op-oppo")

        assertEquals(WipeTriggerOutcome.NOT_ISSUED, outcome.outcome)
        assertTrue(outcome.reason.orEmpty().contains("FAILED_NOT_DEVICE_OWNER"), outcome.reason.orEmpty())
    }

    @Test
    fun `agent orchestrator parses Android 16 sdkInt and management isDeviceOwner without falling back to UNSUPPORTED_METHOD`() {
        val assessPayload = """{"schemaVersion":"cyvra.agent.assessment.v2","agentVersion":"2.2.3","timestampMs":1797337458000,"hardware":{"manufacturer":"OPPO","model":"CPH2693"},"storage":{"dataTotalBytes":109270000000,"dataAvailBytes":44170000000},"system":{"androidVersion":"16","sdkInt":36,"buildFingerprint":"OPPO/CPH2693IN:16"},"security":{"isEncrypted":true,"isDeviceSecure":false,"hasStrongBox":false},"management":{"isDeviceOwner":false,"isAdminActive":false},"methodQualification":{"recommendedMethod":"CLEAR_PLATFORM_RESET"}}"""
        val runner = ProcessRunner { command, _ ->
            val cmd = command.joinToString(" ")
            when {
                cmd.contains("dumpsys package com.cyvra.sanitization") ->
                    DefaultProcessExecutionResult(0, "    versionName=2.2.3\n", "")
                cmd.contains("-a com.cyvra.sanitization.HANDSHAKE") ->
                    DefaultProcessExecutionResult(0, """Broadcast completed: result=-1, data="{"status":"READY"}"""", "")
                cmd.contains("-a com.cyvra.sanitization.ASSESS") ->
                    DefaultProcessExecutionResult(0, """Broadcast completed: result=-1, data="$assessPayload"""", "")
                else -> DefaultProcessExecutionResult(0, "", "")
            }
        }
        val orchestrator = cyvra.mobile.host.service.HostAgentDeploymentOrchestrator(
            AdbClient(File("/mock/adb"), runner),
        )
        val session = orchestrator.ensureAgentReady("AEFAWOYLEME6HI8T")
        assertEquals(36, session.assessment?.apiLevel)
        assertTrue(session.assessment?.isStorageEncrypted == true)
        assertFalse(session.assessment?.deviceOwnerActive == true)
        assertEquals(
            cyvra.mobile.core.SanitizationMethodType.CLEAR_PLATFORM_RESET,
            session.qualification.qualifiedMethod,
        )
    }
}
