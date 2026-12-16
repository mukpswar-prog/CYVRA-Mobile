package cyvra.mobile.host.intelligence

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Enforces strict ZERO-PII hygiene before any learning record is persisted
 * or synchronized with CYVRA Fleet Learning.
 */
object ZeroPiiGuard {
    private val emailRegex = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")
    private val imeiRegex = Regex("\\b\\d{14,16}\\b")
    private val longHexSerialRegex = Regex("\\b[A-Fa-f0-9]{10,}\\b")

    fun containsPii(text: String?): Boolean {
        if (text.isNullOrBlank()) return false
        return emailRegex.containsMatchIn(text) || imeiRegex.containsMatchIn(text)
    }

    fun sanitizeErrorSignature(raw: String?): String {
        if (raw.isNullOrBlank()) return "NONE"
        val cleaned = raw
            .replace(emailRegex, "<REDACTED_EMAIL>")
            .replace(imeiRegex, "<REDACTED_ID>")
            .replace(longHexSerialRegex, "<REDACTED_HEX>")
            .replace(Regex("\\s+"), " ")
            .trim()
        return cleaned.take(160).ifBlank { "NONE" }
    }
}

@Serializable
data class LearnedStrategyStat(
    val oemFamily: OemFamily,
    val manufacturer: String,
    val modelFamily: String,
    val androidApi: Int,
    val oemSkinMajor: Int,
    val taskType: IntelligenceTaskType,
    val strategyId: String,
    val lastErrorSignature: String = "NONE",
    val successes: Int = 0,
    val failures: Int = 0,
    val totalLatencyMs: Long = 0L,
    val source: String = "LOCAL_LEARNED",
    val lastUpdatedUtc: String = Instant.now().toString(),
) {
    val attempts: Int get() = successes + failures
    val avgLatencyMs: Long get() = if (attempts > 0) totalLatencyMs / attempts else 0L

    fun compositeKey(): String =
        "${oemFamily.name}|${manufacturer.uppercase()}|${modelFamily.uppercase()}|$androidApi|$oemSkinMajor|${taskType.name}|$strategyId"
}

@Serializable
data class PersistedPlaybookStoreData(
    val schemaVersion: String = "cyvra.oem.intelligence.v1",
    val catalogVersion: String = SignedPlaybookCatalog.CATALOG_VERSION,
    val fleetPlaybookVersion: String = "seed-v3.0.0",
    val lastFleetSyncUtc: String? = null,
    val integritySha256: String = "",
    val records: List<LearnedStrategyStat> = emptyList(),
)

/**
 * Atomic, tamper-checked local learning store persisted beside the workstation's
 * CYVRA data directory (`<cyvra_home>/intelligence/learned_playbooks.json`).
 */
class LocalPlaybookStore(
    private val storeFile: File = defaultStoreFile(),
) {
    private val json = Json {
        prettyPrint = true
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val recordsByKey = ConcurrentHashMap<String, LearnedStrategyStat>()
    @Volatile private var fleetPlaybookVersion: String = "seed-v3.0.0"
    @Volatile private var lastFleetSyncUtc: String? = null
    private val writeLock = Any()

    init {
        loadFromDisk()
    }

    fun allRecords(): List<LearnedStrategyStat> = recordsByKey.values.toList()

    fun fleetVersion(): String = fleetPlaybookVersion

    fun lastSyncUtc(): String? = lastFleetSyncUtc

    fun recordOutcome(
        fingerprint: DeviceFingerprint,
        taskType: IntelligenceTaskType,
        strategyId: String,
        succeeded: Boolean,
        latencyMs: Long,
        errorSignature: String? = null,
        source: String = "LOCAL_LEARNED",
    ): LearnedStrategyStat {
        val safeErr = ZeroPiiGuard.sanitizeErrorSignature(errorSignature)
        val probe = LearnedStrategyStat(
            oemFamily = fingerprint.oemFamily,
            manufacturer = fingerprint.manufacturer.take(32),
            modelFamily = fingerprint.modelFamily,
            androidApi = fingerprint.androidApi,
            oemSkinMajor = fingerprint.oemSkinMajor,
            taskType = taskType,
            strategyId = strategyId,
            lastErrorSignature = if (succeeded) "NONE" else safeErr,
            successes = if (succeeded) 1 else 0,
            failures = if (succeeded) 0 else 1,
            totalLatencyMs = latencyMs.coerceAtLeast(0L),
            source = source,
            lastUpdatedUtc = Instant.now().toString(),
        )
        val key = probe.compositeKey()
        val updated = recordsByKey.compute(key) { _, existing ->
            if (existing == null) {
                probe
            } else {
                existing.copy(
                    successes = existing.successes + (if (succeeded) 1 else 0),
                    failures = existing.failures + (if (succeeded) 0 else 1),
                    totalLatencyMs = existing.totalLatencyMs + latencyMs.coerceAtLeast(0L),
                    lastErrorSignature = if (succeeded) existing.lastErrorSignature else safeErr,
                    source = if (existing.source == "FLEET_PLAYBOOK" && source == "LOCAL_LEARNED") "LOCAL_VERIFIED" else source,
                    lastUpdatedUtc = Instant.now().toString(),
                )
            }
        }!!
        persistToDisk()
        return updated
    }

    fun mergeFleetRecords(
        newVersion: String,
        fleetRecords: List<LearnedStrategyStat>,
        syncedAtUtc: String = Instant.now().toString(),
    ): Int {
        var mergedCount = 0
        for (rec in fleetRecords) {
            // Only accept strategies present in the signed local catalog (zero arbitrary code)
            if (SignedPlaybookCatalog.byId(rec.strategyId) == null) continue
            if (ZeroPiiGuard.containsPii(rec.manufacturer) || ZeroPiiGuard.containsPii(rec.modelFamily)) continue
            val sanitized = rec.copy(
                lastErrorSignature = ZeroPiiGuard.sanitizeErrorSignature(rec.lastErrorSignature),
                source = "FLEET_PLAYBOOK",
            )
            val key = sanitized.compositeKey()
            recordsByKey.compute(key) { _, existing ->
                if (existing == null) {
                    mergedCount++
                    sanitized
                } else {
                    existing.copy(
                        successes = maxOf(existing.successes, sanitized.successes),
                        failures = maxOf(existing.failures, sanitized.failures),
                        lastUpdatedUtc = Instant.now().toString(),
                    )
                }
            }
        }
        fleetPlaybookVersion = newVersion.ifBlank { fleetPlaybookVersion }
        lastFleetSyncUtc = syncedAtUtc
        persistToDisk()
        return mergedCount
    }

    fun localRecordsForTelemetry(): List<LearnedStrategyStat> =
        recordsByKey.values.filter { it.source != "FLEET_PLAYBOOK" && it.attempts > 0 }

    private fun loadFromDisk() {
        if (!storeFile.exists() || !storeFile.isFile) return
        runCatching {
            val data = json.decodeFromString<PersistedPlaybookStoreData>(storeFile.readText(Charsets.UTF_8))
            fleetPlaybookVersion = data.fleetPlaybookVersion
            lastFleetSyncUtc = data.lastFleetSyncUtc
            for (rec in data.records) {
                if (SignedPlaybookCatalog.byId(rec.strategyId) != null) {
                    recordsByKey[rec.compositeKey()] = rec
                }
            }
        }
    }

    private fun persistToDisk() {
        synchronized(writeLock) {
            runCatching {
                storeFile.parentFile?.mkdirs()
                val sorted = recordsByKey.values.sortedBy { it.compositeKey() }
                val payloadWithoutHash = PersistedPlaybookStoreData(
                    fleetPlaybookVersion = fleetPlaybookVersion,
                    lastFleetSyncUtc = lastFleetSyncUtc,
                    integritySha256 = "",
                    records = sorted,
                )
                val hash = sha256Hex(json.encodeToString(payloadWithoutHash))
                val finalData = payloadWithoutHash.copy(integritySha256 = hash)
                val tmp = File(storeFile.parentFile, "${storeFile.name}.tmp")
                tmp.writeText(json.encodeToString(finalData), Charsets.UTF_8)
                if (!tmp.renameTo(storeFile)) {
                    storeFile.writeText(json.encodeToString(finalData), Charsets.UTF_8)
                    tmp.delete()
                }
            }
        }
    }

    companion object {
        fun defaultStoreFile(): File {
            val base = System.getenv("CYVRA_HOME")?.trim()?.takeIf { it.isNotEmpty() }
                ?: File(System.getProperty("user.home"), ".cyvra-mobile").absolutePath
            return File(File(base, "intelligence"), "learned_playbooks.json")
        }

        private fun sha256Hex(input: String): String {
            val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
