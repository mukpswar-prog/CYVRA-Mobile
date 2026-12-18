package cyvra.mobile.host.intelligence

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant

@Serializable
data class FleetSyncResult(
    val synced: Boolean,
    val offlineFallback: Boolean,
    val uploadedCount: Int,
    val mergedPlaybookCount: Int,
    val fleetPlaybookVersion: String,
    val message: String,
)

/**
 * Privacy-Safe Fleet Learning & Cloud AI Copilot Client (Layers 3 & 4).
 *
 * Uses JDK 21 built-in `java.net.http.HttpClient` (already bundled in jlink runtime).
 * - STRICT ZERO-PII: Never transmits serials, IMEIs, emails, or user accounts.
 * - OFFLINE-SAFE: Every method degrades gracefully to 100% offline local intelligence
 *   when the workstation has no internet access.
 */
class FleetIntelligenceSyncClient(
    private val baseUrl: String = resolveBaseUrl(),
    private val httpClient: HttpClient = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(15))
        .build(),
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun syncWithFleet(engine: AdaptiveOemIntelligenceEngine): FleetSyncResult {
        val store = engine.store
        val outbound = store.localRecordsForTelemetry().filter {
            !ZeroPiiGuard.containsPii(it.manufacturer) && !ZeroPiiGuard.containsPii(it.modelFamily)
        }

        val healingOutbound = engine.recentHealingEvents(50).filter {
            !ZeroPiiGuard.containsPii(it.manufacturer) &&
                !ZeroPiiGuard.containsPii(it.modelFamily) &&
                !ZeroPiiGuard.containsPii(it.errorSignature) &&
                !ZeroPiiGuard.containsPii(it.summary)
        }

        var uploaded = 0
        if (outbound.isNotEmpty() || healingOutbound.isNotEmpty()) {
            val uploadBody = buildJsonObject {
                put("schemaVersion", "cyvra.fleet.telemetry.v2")
                put("catalogVersion", SignedPlaybookCatalog.CATALOG_VERSION)
                put("appVersion", "3.0.0")
                put("records", buildJsonArray {
                    outbound.take(100).forEach { rec ->
                        add(buildJsonObject {
                            put("oemFamily", rec.oemFamily.name)
                            put("manufacturer", rec.manufacturer)
                            put("modelFamily", rec.modelFamily)
                            put("androidApi", rec.androidApi)
                            put("oemSkinMajor", rec.oemSkinMajor)
                            put("taskType", rec.taskType.name)
                            put("strategyId", rec.strategyId)
                            put("errorSignature", ZeroPiiGuard.sanitizeErrorSignature(rec.lastErrorSignature))
                            put("successes", rec.successes)
                            put("failures", rec.failures)
                            put("avgLatencyMs", rec.avgLatencyMs)
                        })
                    }
                })
                put("healingEvents", buildJsonArray {
                    healingOutbound.take(50).forEach { ev ->
                        add(buildJsonObject {
                            put("oemFamily", ev.oemFamily.name)
                            put("manufacturer", ev.manufacturer)
                            put("modelFamily", ev.modelFamily)
                            put("androidApi", ev.androidApi)
                            put("oemSkinMajor", ev.oemSkinMajor)
                            put("taskType", ev.taskType.name)
                            ev.failedStrategyId?.let { put("failedStrategyId", it) }
                            put("winningStrategyId", ev.winningStrategyId)
                            put("recovered", ev.recovered)
                            put("errorSignature", ZeroPiiGuard.sanitizeErrorSignature(ev.errorSignature))
                            put("summary", ZeroPiiGuard.sanitizeErrorSignature(ev.summary))
                            put("latencyMs", ev.latencyMs)
                        })
                    }
                })
            }

            val postResult = runCatching {
                val req = HttpRequest.newBuilder()
                    .uri(URI.create("$baseUrl/v1/intelligence/telemetry"))
                    .timeout(Duration.ofSeconds(20))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(uploadBody.toString()))
                    .build()
                httpClient.send(req, HttpResponse.BodyHandlers.ofString())
            }.getOrNull()

            if (postResult == null) {
                return FleetSyncResult(
                    synced = false,
                    offlineFallback = true,
                    uploadedCount = 0,
                    mergedPlaybookCount = 0,
                    fleetPlaybookVersion = store.fleetVersion(),
                    message = "Workstation is offline or fleet endpoint unreachable — local ML learning remains 100% active.",
                )
            }
            if (postResult.statusCode() in 200..299) {
                uploaded = outbound.take(100).size
            }
        }

        val getResp = runCatching {
            val req = HttpRequest.newBuilder()
                .uri(URI.create("$baseUrl/v1/intelligence/playbooks"))
                .timeout(Duration.ofSeconds(20))
                .header("Accept", "application/json")
                .GET()
                .build()
            httpClient.send(req, HttpResponse.BodyHandlers.ofString())
        }.getOrNull()

        if (getResp == null || getResp.statusCode() !in 200..299) {
            return FleetSyncResult(
                synced = false,
                offlineFallback = true,
                uploadedCount = uploaded,
                mergedPlaybookCount = 0,
                fleetPlaybookVersion = store.fleetVersion(),
                message = "Fleet playbook server unavailable (HTTP ${getResp?.statusCode() ?: "OFFLINE"}) — using signed built-in & locally learned playbooks.",
            )
        }

        return runCatching {
            val parsed = json.parseToJsonElement(getResp.body()).jsonObject
            val version = parsed["playbookVersion"]?.jsonPrimitive?.content ?: store.fleetVersion()
            val entries = parsed["entries"]?.jsonArray ?: JsonArray(emptyList())
            val fleetStats = entries.mapNotNull { el -> parseFleetEntry(el.jsonObject) }
            val merged = store.mergeFleetRecords(version, fleetStats, Instant.now().toString())
            FleetSyncResult(
                synced = true,
                offlineFallback = false,
                uploadedCount = uploaded,
                mergedPlaybookCount = merged,
                fleetPlaybookVersion = version,
                message = "Synced with CYVRA Fleet Intelligence ($version): uploaded $uploaded anonymized rule(s), merged $merged fleet playbook(s).",
            )
        }.getOrElse {
            FleetSyncResult(
                synced = false,
                offlineFallback = true,
                uploadedCount = uploaded,
                mergedPlaybookCount = 0,
                fleetPlaybookVersion = store.fleetVersion(),
                message = "Fleet response could not be parsed — keeping verified local playbooks.",
            )
        }
    }

    /**
     * Calls Cloud AI Troubleshooting Copilot (Zero-PII) and strictly validates any
     * returned action IDs against [SafeRemediationAction]. Falls back cleanly to
     * [AdaptiveOemIntelligenceEngine.diagnoseOffline] when offline or unconfigured.
     */
    fun diagnoseWithCloudOrOffline(
        engine: AdaptiveOemIntelligenceEngine,
        fingerprint: DeviceFingerprint?,
        errorSignature: String?,
        operatorQuestion: String?,
        allowCloud: Boolean = true,
    ): AiDiagnosisResult {
        val offlineResult = engine.diagnoseOffline(fingerprint, errorSignature, operatorQuestion)
        if (!allowCloud) return offlineResult

        val safeQuestion = ZeroPiiGuard.sanitizeErrorSignature(operatorQuestion)
        val safeErr = ZeroPiiGuard.sanitizeErrorSignature(errorSignature)

        val payload = buildJsonObject {
            put("oemFamily", fingerprint?.oemFamily?.name ?: "GENERIC_AOSP")
            put("manufacturer", fingerprint?.manufacturer?.take(32) ?: "Unknown")
            put("modelFamily", fingerprint?.modelFamily ?: "UNKNOWN")
            put("androidApi", fingerprint?.androidApi ?: 34)
            put("oemSkinName", fingerprint?.oemSkinName ?: "Android")
            put("oemSkinVersion", fingerprint?.oemSkinVersion ?: "Unknown")
            put("errorSignature", safeErr)
            put("operatorQuestion", safeQuestion)
        }

        val resp = runCatching {
            val req = HttpRequest.newBuilder()
                .uri(URI.create("$baseUrl/v1/intelligence/diagnose"))
                .timeout(Duration.ofSeconds(30))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(payload.toString()))
                .build()
            httpClient.send(req, HttpResponse.BodyHandlers.ofString())
        }.getOrNull() ?: return offlineResult

        if (resp.statusCode() !in 200..299) return offlineResult

        return runCatching {
            val obj = json.parseToJsonElement(resp.body()).jsonObject
            val headline = obj["headline"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: return offlineResult
            val rootCause = obj["plainEnglishRootCause"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: return offlineResult
            val menuPath = obj["oemMenuPath"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: offlineResult.oemMenuPath
            val steps = obj["stepByStepFix"]?.jsonArray?.mapNotNull { (it as? JsonPrimitive)?.content }?.filter { it.isNotBlank() }
                ?.takeIf { it.isNotEmpty() } ?: offlineResult.stepByStepFix
            // STRICT GUARDRAIL: Only allowlist-signed SafeRemediationAction IDs ever pass through!
            val actions = obj["safeActions"]?.jsonArray?.mapNotNull { el ->
                val id = (el as? JsonPrimitive)?.content ?: return@mapNotNull null
                SafeRemediationAction.entries.firstOrNull { it.name == id }
            }?.ifEmpty { offlineResult.safeActions } ?: offlineResult.safeActions
            val confidence = obj["confidencePercent"]?.jsonPrimitive?.intOrNull?.coerceIn(50, 99) ?: 93
            val source = obj["source"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: "CLOUD_GEMINI_COPILOT"

            AiDiagnosisResult(
                headline = headline,
                plainEnglishRootCause = rootCause,
                oemMenuPath = menuPath,
                stepByStepFix = steps,
                safeActions = actions,
                confidencePercent = confidence,
                source = source,
                learnedRuleMatch = offlineResult.learnedRuleMatch,
            )
        }.getOrDefault(offlineResult)
    }

    private fun parseFleetEntry(obj: JsonObject): LearnedStrategyStat? {
        val familyName = obj["oemFamily"]?.jsonPrimitive?.content ?: return null
        val family = OemFamily.entries.firstOrNull { it.name == familyName } ?: return null
        val taskName = obj["taskType"]?.jsonPrimitive?.content ?: return null
        val task = IntelligenceTaskType.entries.firstOrNull { it.name == taskName } ?: return null
        val strategyId = obj["strategyId"]?.jsonPrimitive?.content ?: return null
        if (SignedPlaybookCatalog.byId(strategyId) == null) return null

        return LearnedStrategyStat(
            oemFamily = family,
            manufacturer = obj["manufacturer"]?.jsonPrimitive?.content?.take(32) ?: "Generic",
            modelFamily = obj["modelFamily"]?.jsonPrimitive?.content?.take(12) ?: "GENERIC",
            androidApi = obj["androidApi"]?.jsonPrimitive?.intOrNull ?: 34,
            oemSkinMajor = obj["oemSkinMajor"]?.jsonPrimitive?.intOrNull ?: 0,
            taskType = task,
            strategyId = strategyId,
            lastErrorSignature = ZeroPiiGuard.sanitizeErrorSignature(obj["errorSignature"]?.jsonPrimitive?.content),
            successes = obj["successes"]?.jsonPrimitive?.intOrNull?.coerceAtLeast(1) ?: 1,
            failures = obj["failures"]?.jsonPrimitive?.intOrNull?.coerceAtLeast(0) ?: 0,
            totalLatencyMs = 0L,
            source = "FLEET_PLAYBOOK",
        )
    }

    companion object {
        const val DEFAULT_BASE_URL = "https://api.cyvoriq.co.in"

        fun resolveBaseUrl(): String =
            System.getenv("CYVRA_ACTIVATION_BASE_URL")
                ?.trim()
                ?.trimEnd('/')
                ?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
                ?: DEFAULT_BASE_URL
    }
}
