package cyvra.mobile.host.intelligence

import cyvra.mobile.host.transport.AdbClient
import kotlinx.serialization.Serializable

/**
 * Canonical Android OEM OS family used by the Adaptive ML Strategy Predictor
 * and Multi-OEM Playbook Catalog (Android 8–16 / API 26–36+).
 */
@Serializable
enum class OemFamily(val displayName: String) {
    SAMSUNG_ONEUI("Samsung One UI"),
    OPLUS_COLOROS("OPPO / OnePlus / Realme (ColorOS)"),
    XIAOMI_HYPEROS("Xiaomi / Redmi / POCO (HyperOS / MIUI)"),
    VIVO_FUNTOUCH("Vivo / iQOO (FuntouchOS / OriginOS)"),
    GOOGLE_PIXEL("Google Pixel (Stock Android)"),
    MOTOROLA_MYUX("Motorola (MyUX / Hello UI)"),
    NOTHING_OS("Nothing OS"),
    HUAWEI_HONOR("Honor / Huawei (MagicOS / EMUI)"),
    GENERIC_AOSP("Generic Android (AOSP)"),
}

/**
 * Strictly non-PII technical fingerprint vector for an Android handset.
 *
 * SECURITY BOUNDARY: Never carries hardware serials, IMEIs, MAC addresses,
 * Google emails, account names, or user data — safe for both local ML scoring
 * and anonymized fleet playbook synchronization.
 */
@Serializable
data class DeviceFingerprint(
    val manufacturer: String,
    val brand: String,
    val model: String,
    val soc: String,
    val androidApi: Int,
    val androidRelease: String,
    val oemFamily: OemFamily,
    val oemSkinName: String,
    val oemSkinVersion: String,
    val selinuxMode: String = "Enforcing",
    val buildType: String = "user",
) {
    val oemSkinMajor: Int
        get() = Regex("\\d+").find(oemSkinVersion)?.value?.toIntOrNull() ?: 0

    val modelFamily: String
        get() = model.trim().uppercase().take(12).ifEmpty { "UNKNOWN" }

    val vectorKey: String
        get() = "${oemFamily.name}|${manufacturer.uppercase()}|$modelFamily|API$androidApi|SKIN$oemSkinMajor"
}

/**
 * Extracts a strictly non-PII [DeviceFingerprint] from standard Android system properties.
 */
object DeviceFingerprinter {

    fun probeOverAdb(adbClient: AdbClient, serial: String): DeviceFingerprint {
        fun prop(key: String): String =
            runCatching { adbClient.runShell(serial, "getprop $key").stdout.trim() }.getOrDefault("")

        val props = mapOf(
            "ro.product.manufacturer" to prop("ro.product.manufacturer"),
            "ro.product.brand" to prop("ro.product.brand"),
            "ro.product.model" to prop("ro.product.model"),
            "ro.board.platform" to prop("ro.board.platform"),
            "ro.soc.model" to prop("ro.soc.model"),
            "ro.build.version.sdk" to prop("ro.build.version.sdk"),
            "ro.build.version.release" to prop("ro.build.version.release"),
            "ro.build.type" to prop("ro.build.type"),
            "ro.build.version.oneui" to prop("ro.build.version.oneui"),
            "ro.build.version.oplusrom" to prop("ro.build.version.oplusrom"),
            "ro.build.version.opporom" to prop("ro.build.version.opporom"),
            "ro.miui.ui.version.name" to prop("ro.miui.ui.version.name"),
            "ro.mi.os.version.name" to prop("ro.mi.os.version.name"),
            "ro.vivo.os.version" to prop("ro.vivo.os.version"),
            "ro.build.version.emui" to prop("ro.build.version.emui"),
            "ro.build.version.magic" to prop("ro.build.version.magic"),
        )
        val selinux = runCatching { adbClient.runShell(serial, "getenforce").stdout.trim() }
            .getOrDefault("Enforcing")
            .ifBlank { "Enforcing" }
        return fromProperties(props, selinux)
    }

    fun fromProperties(
        props: Map<String, String>,
        selinuxMode: String = "Enforcing",
    ): DeviceFingerprint {
        val manufacturer = props["ro.product.manufacturer"]?.trim()?.ifBlank { null } ?: "Unknown"
        val brand = props["ro.product.brand"]?.trim()?.ifBlank { null } ?: manufacturer
        val model = props["ro.product.model"]?.trim()?.ifBlank { null } ?: "Unknown"
        val soc = props["ro.soc.model"]?.trim()?.ifBlank { null }
            ?: props["ro.board.platform"]?.trim()?.ifBlank { null }
            ?: "unknown"
        val androidApi = props["ro.build.version.sdk"]?.trim()?.toIntOrNull() ?: 30
        val androidRelease = props["ro.build.version.release"]?.trim()?.ifBlank { null } ?: "Unknown"
        val buildType = props["ro.build.type"]?.trim()?.ifBlank { null } ?: "user"

        val lowerMfg = "$manufacturer $brand".lowercase()
        val oplusRom = props["ro.build.version.oplusrom"]?.trim().orEmpty()
        val oppoRom = props["ro.build.version.opporom"]?.trim().orEmpty()
        val hyperOs = props["ro.mi.os.version.name"]?.trim().orEmpty()
        val miui = props["ro.miui.ui.version.name"]?.trim().orEmpty()
        val oneUiRaw = props["ro.build.version.oneui"]?.trim().orEmpty()
        val vivoRom = props["ro.vivo.os.version"]?.trim().orEmpty()
        val magicOs = props["ro.build.version.magic"]?.trim().orEmpty()
        val emui = props["ro.build.version.emui"]?.trim().orEmpty()

        val (family, skinName, skinVersion) = when {
            lowerMfg.contains("samsung") || oneUiRaw.isNotEmpty() -> {
                val formatted = formatOneUiVersion(oneUiRaw)
                Triple(OemFamily.SAMSUNG_ONEUI, "One UI", formatted)
            }
            lowerMfg.contains("oppo") || lowerMfg.contains("oneplus") ||
                lowerMfg.contains("realme") || oplusRom.isNotEmpty() || oppoRom.isNotEmpty() -> {
                val ver = oplusRom.ifBlank { oppoRom }.ifBlank { "ColorOS" }
                val skin = when {
                    lowerMfg.contains("oneplus") -> "OxygenOS / ColorOS"
                    lowerMfg.contains("realme") -> "realme UI / ColorOS"
                    else -> "ColorOS"
                }
                Triple(OemFamily.OPLUS_COLOROS, skin, ver)
            }
            lowerMfg.contains("xiaomi") || lowerMfg.contains("redmi") ||
                lowerMfg.contains("poco") || hyperOs.isNotEmpty() || miui.isNotEmpty() -> {
                val isHyper = hyperOs.isNotEmpty()
                val ver = hyperOs.ifBlank { miui }.ifBlank { "MIUI" }
                Triple(OemFamily.XIAOMI_HYPEROS, if (isHyper) "HyperOS" else "MIUI", ver)
            }
            lowerMfg.contains("vivo") || lowerMfg.contains("iqoo") || vivoRom.isNotEmpty() -> {
                Triple(OemFamily.VIVO_FUNTOUCH, "FuntouchOS", vivoRom.ifBlank { "FuntouchOS" })
            }
            lowerMfg.contains("google") || model.lowercase().contains("pixel") -> {
                Triple(OemFamily.GOOGLE_PIXEL, "Pixel Android", androidRelease)
            }
            lowerMfg.contains("motorola") || lowerMfg.contains("moto") -> {
                Triple(OemFamily.MOTOROLA_MYUX, "MyUX / Hello UI", androidRelease)
            }
            lowerMfg.contains("nothing") -> {
                Triple(OemFamily.NOTHING_OS, "Nothing OS", androidRelease)
            }
            lowerMfg.contains("honor") || lowerMfg.contains("huawei") || magicOs.isNotEmpty() || emui.isNotEmpty() -> {
                val ver = magicOs.ifBlank { emui }.ifBlank { androidRelease }
                Triple(OemFamily.HUAWEI_HONOR, if (magicOs.isNotEmpty()) "MagicOS" else "EMUI", ver)
            }
            else -> Triple(OemFamily.GENERIC_AOSP, "Android", androidRelease)
        }

        return DeviceFingerprint(
            manufacturer = manufacturer,
            brand = brand,
            model = model,
            soc = soc,
            androidApi = androidApi,
            androidRelease = androidRelease,
            oemFamily = family,
            oemSkinName = skinName,
            oemSkinVersion = skinVersion,
            selinuxMode = selinuxMode,
            buildType = buildType,
        )
    }

    private fun formatOneUiVersion(raw: String): String {
        val numeric = raw.toIntOrNull() ?: return raw.ifBlank { "One UI" }
        // Samsung encodes e.g. 60100 -> 6.1, 50100 -> 5.1, 30100 -> 3.1
        val major = numeric / 10000
        val minor = (numeric % 10000) / 100
        return if (major > 0) "$major.$minor" else raw
    }
}
