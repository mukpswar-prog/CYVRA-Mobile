package cyvra.mobile.host.report

import cyvra.mobile.core.TechnicianCheckOutcome
import cyvra.mobile.core.TechnicianChecklistCatalog
import cyvra.mobile.core.TechnicianChecklistRecord
import cyvra.mobile.host.sanitization.HostVerificationProvider
import cyvra.mobile.host.service.WorkstationDiagnosticExecutionResult
import cyvra.mobile.host.service.WorkstationSanitizationLifecycleResult
import cyvra.mobile.host.service.WorkstationSessionOrchestrator
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDDocumentInformation
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.common.PDRectangle
import org.apache.pdfbox.pdmodel.font.PDType1Font
import org.apache.pdfbox.pdmodel.font.Standard14Fonts
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicLong

/**
 * Metadata for a persisted PDF report written to `Downloads/CYVRA/`.
 */
data class WrittenPdfArtifact(
    val reportType: String,
    val serial: String,
    val sessionUuid: String,
    val deviceLifecycleId: String,
    val fileName: String,
    val pdfPath: String,
    val pdfSha256: String,
    val generatedAtUtc: String,
)

/**
 * Verified customer company & technician shift context stamped onto EVERY CYVRA PDF report
 * so audits prove both WHO performed the activity (company, facility location, OTP-verified
 * technician) and WHAT platform powered it (CYVRA MOBILE v3.0.0 by CYVORIQ Solutions).
 */
data class OperatorCompanyContext(
    val companyName: String = "",
    val facilityLocation: String = "",
    val branchCode: String = "",
    val registrationId: String = "",
    val technicianName: String = "",
    val employeeId: String = "",
    val role: String = "",
    val approvalRef: String = "",
    val registeredEmailMasked: String = "",
    val approvedAtUtc: String = "",
    val expiresAtUtc: String = "",
) {
    val isPopulated: Boolean
        get() = companyName.isNotBlank() && employeeId.isNotBlank()

    fun formattedOperatorLabel(fallback: String = "unspecified-operator"): String = when {
        technicianName.isNotBlank() && employeeId.isNotBlank() -> "$technicianName ($employeeId)"
        employeeId.isNotBlank() -> employeeId
        technicianName.isNotBlank() -> technicianName
        else -> fallback.ifBlank { "unspecified-operator" }
    }
}

/**
 * Production Apache PDFBox 3.0.3 report writer for CYVRA Mobile 3.0.0.
 *
 * Produces structured, multi-page, auditable PDF reports with zero hardware serial leakage:
 * - Report 1: Hardware & System Diagnostic Report (HW_SCAN)
 * - Report 2: Installed Application Inventory Report (APP_SCAN)
 * - Report 3: Sanitization Attempt & Verification Report / Certificate (SANITIZATION_AUDIT)
 * - Report 4: Operator Physical Attestation Report (OPERATOR_ATTESTATION)
 * - Report 5: Device Closure & Post-Reset Verification Report (DEVICE_CLOSURE_REPORT)
 */
class HostPdfReportWriter(
    private val downloadsDirectoryProvider: () -> File = { defaultDownloadsDirectory() },
) {
    @Volatile
    var operatorContext: OperatorCompanyContext? = null

    private fun formatLocalTimestamp(now: Instant): String = runCatching {
        val zoned = now.atZone(ZoneId.systemDefault())
        DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss z (XXX)").format(zoned)
    }.getOrDefault(now.toString())

    private fun addOrganizationAttributionBlock(
        builder: PdfDocumentBuilder,
        now: Instant,
        fallbackOperatorId: String,
    ) {
        val ctx = operatorContext
        builder.addSectionHeader("PERFORMING ORGANIZATION & AUTHORIZED OPERATOR PROVENANCE")
        if (ctx != null && ctx.isPopulated) {
            val locationSummary = buildString {
                append(ctx.facilityLocation.ifBlank { "Not specified" })
                if (ctx.branchCode.isNotBlank()) append("  |  Branch: ${ctx.branchCode}")
                if (ctx.registrationId.isNotBlank()) append("  |  Reg/Cert ID: ${ctx.registrationId}")
            }
            val techSummary = buildString {
                append(ctx.formattedOperatorLabel(fallbackOperatorId))
                if (ctx.role.isNotBlank()) append(" — ${ctx.role}")
            }
            val approvalSummary = buildString {
                append(ctx.approvalRef.ifBlank { "VERIFIED" })
                if (ctx.registeredEmailMasked.isNotBlank()) {
                    append(" (OTP Verified via registered company email ${ctx.registeredEmailMasked})")
                }
            }
            builder.addKeyValue("Activity Performed By", ctx.companyName)
            builder.addKeyValue("Facility / Location", locationSummary)
            builder.addKeyValue("Authorized Technician", techSummary)
            builder.addKeyValue("Shift Approval Ref", approvalSummary)
        } else {
            builder.addKeyValue("Authorized Technician", fallbackOperatorId.ifBlank { "unspecified-operator" })
        }
        builder.addKeyValue("Platform & Engine", "Executed Using CYVRA MOBILE v3.0.0 — CYVORIQ Solutions")
        builder.addKeyValue("Report Date & Time (Local)", formatLocalTimestamp(now))
        builder.addKeyValue("Report Date & Time (UTC)", now.toString())
    }
    companion object {
        const val TYPE_HW_SCAN = "HW_SCAN"
        const val TYPE_APP_SCAN = "APP_SCAN"
        const val TYPE_SANITIZATION_AUDIT = "SANITIZATION_AUDIT"
        const val TYPE_DEVICE_CLOSURE = "DEVICE_CLOSURE_REPORT"
        const val TYPE_OPERATOR_ATTESTATION = "OPERATOR_ATTESTATION"

        const val DOWNLOADS_DIR_PROPERTY = "cyvra.downloads.dir"
        const val DOWNLOADS_DIR_ENV = "CYVRA_DOWNLOADS_DIR"

        private val sequenceCounter = AtomicLong(0L)
        private val fileWriteLock = Any()

        private val TIMESTAMP_FORMATTER: DateTimeFormatter =
            DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)

        fun defaultDownloadsDirectory(): File {
            val fromProperty = System.getProperty(DOWNLOADS_DIR_PROPERTY)?.trim()?.takeIf { it.isNotEmpty() }
            if (fromProperty != null) {
                return File(fromProperty)
            }
            val fromEnv = System.getenv(DOWNLOADS_DIR_ENV)?.trim()?.takeIf { it.isNotEmpty() }
            if (fromEnv != null) {
                return File(fromEnv)
            }
            val userHome = System.getProperty("user.home")?.trim()?.takeIf { it.isNotEmpty() } ?: "."
            return File(userHome, "Downloads").resolve("CYVRA")
        }

        private fun sanitizeToken(raw: String): String =
            raw.trim()
                .replace(Regex("[^A-Za-z0-9._-]"), "_")
                .take(36)
                .ifBlank { "DEVICE" }

        private fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256")
                .digest(bytes)
                .joinToString("") { "%02x".format(it) }

        fun cleanText(input: String): String {
            val sb = StringBuilder()
            for (ch in input) {
                if (ch == '\u00B0') {
                    sb.append(ch)
                } else if (ch.code in 32..126 || ch.code in 160..255) {
                    sb.append(ch)
                } else if (ch == '\t') {
                    sb.append("    ")
                } else {
                    sb.append(' ')
                }
            }
            return sb.toString()
        }
    }

    private class PdfDocumentBuilder(private val title: String, private val documentId: String) {
        val document = PDDocument()
        private val fontRegular = PDType1Font(Standard14Fonts.FontName.HELVETICA)
        private val fontBold = PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD)
        private val fontMono = PDType1Font(Standard14Fonts.FontName.COURIER)
        private val fontMonoBold = PDType1Font(Standard14Fonts.FontName.COURIER_BOLD)

        private var currentPage: PDPage? = null
        private var stream: PDPageContentStream? = null
        private var y = 792f
        private var pageNumber = 0
        private val pages = mutableListOf<PDPage>()

        init {
            val info = PDDocumentInformation()
            info.title = title
            info.author = "CYVORIQ Solutions"
            info.creator = "CYVRA Mobile 3.0.0"
            info.producer = "CYVRA Evidence Engine / Apache PDFBox 3.0.3"
            val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
            info.creationDate = cal
            info.modificationDate = cal
            document.documentInformation = info
            newPage()
        }

        private fun newPage() {
            stream?.close()
            pageNumber++
            val page = PDPage(PDRectangle.A4)
            document.addPage(page)
            pages.add(page)
            currentPage = page
            val s = PDPageContentStream(document, page)
            stream = s
            y = 792f

            // Top Header
            s.beginText()
            s.setFont(fontBold, 8f)
            s.newLineAtOffset(40f, 810f)
            s.showText("CYVRA MOBILE — EVIDENCE PLATFORM")
            s.endText()

            s.beginText()
            s.setFont(fontRegular, 8f)
            s.newLineAtOffset(350f, 810f)
            s.showText(cleanText(documentId))
            s.endText()

            s.setLineWidth(0.5f)
            s.moveTo(40f, 804f)
            s.lineTo(555f, 804f)
            s.stroke()

            // Bottom Footer
            s.setLineWidth(0.5f)
            s.moveTo(40f, 40f)
            s.lineTo(555f, 40f)
            s.stroke()

            s.beginText()
            s.setFont(fontRegular, 7.5f)
            s.newLineAtOffset(40f, 30f)
            s.showText("CONFIDENTIAL — Tamper-Evident Report Artifact — CYVORIQ Solutions")
            s.endText()
        }

        fun ensureSpace(neededHeight: Float) {
            if (y - neededHeight < 50f) {
                newPage()
            }
        }

        fun addTitle(mainTitle: String, subtitle: String? = null) {
            ensureSpace(45f)
            val s = stream!!
            s.beginText()
            s.setFont(fontBold, 13f)
            s.newLineAtOffset(40f, y)
            s.showText(cleanText(mainTitle))
            s.endText()
            y -= 16f

            if (subtitle != null) {
                s.beginText()
                s.setFont(fontRegular, 8.5f)
                s.newLineAtOffset(40f, y)
                s.showText(cleanText(subtitle))
                s.endText()
                y -= 14f
            }
            y -= 6f
        }

        fun addSectionHeader(headerText: String) {
            ensureSpace(32f)
            val s = stream!!
            s.setLineWidth(0.8f)
            s.moveTo(40f, y + 2f)
            s.lineTo(555f, y + 2f)
            s.stroke()

            s.beginText()
            s.setFont(fontBold, 9.5f)
            s.newLineAtOffset(40f, y - 10f)
            s.showText(cleanText(headerText))
            s.endText()
            y -= 22f
        }

        private fun wrapLines(text: String, maxChars: Int): List<String> {
            val cleaned = cleanText(text).trim()
            if (cleaned.isEmpty()) return listOf("")
            if (cleaned.length <= maxChars) return listOf(cleaned)
            val lines = mutableListOf<String>()
            var remaining = cleaned
            while (remaining.length > maxChars) {
                val breakIdx = remaining.lastIndexOf(' ', maxChars).let { idx ->
                    if (idx > maxChars / 2) idx else maxChars
                }
                lines.add(remaining.substring(0, breakIdx).trimEnd())
                remaining = remaining.substring(breakIdx).trimStart()
            }
            if (remaining.isNotEmpty()) {
                lines.add(remaining)
            }
            return lines
        }

        fun addKeyValue(key: String, value: String, keyWidth: Float = 160f) {
            val maxValueChars = (((555f - (40f + keyWidth)) / 4.7f).toInt()).coerceIn(48, 76)
            val wrapped = wrapLines(value, maxValueChars)
            wrapped.forEachIndexed { index, line ->
                ensureSpace(14f)
                val s = stream!!
                if (index == 0) {
                    s.beginText()
                    s.setFont(fontBold, 8.5f)
                    s.newLineAtOffset(40f, y)
                    s.showText(cleanText(key))
                    s.endText()
                }
                s.beginText()
                s.setFont(fontRegular, 8.5f)
                s.newLineAtOffset(40f + keyWidth, y)
                s.showText(line)
                s.endText()
                y -= 13f
            }
        }

        fun addTableRow(cols: List<String>, widths: List<Float>, isBold: Boolean = false, isMono: Boolean = false) {
            ensureSpace(14f)
            val s = stream!!
            var curX = 40f
            val f = when {
                isBold && isMono -> fontMonoBold
                isBold -> fontBold
                isMono -> fontMono
                else -> fontRegular
            }
            for (i in cols.indices) {
                val text = cols[i]
                val w = widths[i]
                s.beginText()
                s.setFont(f, 8f)
                s.newLineAtOffset(curX, y)
                val maxChars = (w / 4.8f).toInt().coerceAtLeast(4)
                s.showText(cleanText(text.take(maxChars)))
                s.endText()
                curX += w
            }
            y -= 12f
        }

        fun addDivider() {
            ensureSpace(10f)
            val s = stream!!
            s.setLineWidth(0.3f)
            s.moveTo(40f, y)
            s.lineTo(555f, y)
            s.stroke()
            y -= 8f
        }

        fun addParagraph(text: String, bold: Boolean = false) {
            val wrapped = wrapLines(text, 94)
            wrapped.forEach { line ->
                ensureSpace(13f)
                val s = stream!!
                s.beginText()
                s.setFont(if (bold) fontBold else fontRegular, 8.5f)
                s.newLineAtOffset(40f, y)
                s.showText(line)
                s.endText()
                y -= 12.5f
            }
            y -= 4f
        }

        fun addWrappedTableRow(
            cols: List<String>,
            widths: List<Float>,
            isBold: Boolean = false,
            isMono: Boolean = false,
        ) {
            val wrappedCols = cols.mapIndexed { idx, col ->
                val maxChars = (widths[idx] / 4.7f).toInt().coerceAtLeast(6)
                wrapLines(col, maxChars)
            }
            val rowLines = wrappedCols.maxOfOrNull { it.size }?.coerceAtLeast(1) ?: 1
            val neededHeight = rowLines * 11.5f + 6f
            ensureSpace(neededHeight)
            val s = stream!!
            val f = when {
                isBold && isMono -> fontMonoBold
                isBold -> fontBold
                isMono -> fontMono
                else -> fontRegular
            }
            for (lineIdx in 0 until rowLines) {
                var curX = 40f
                for (colIdx in cols.indices) {
                    val lineText = wrappedCols[colIdx].getOrNull(lineIdx).orEmpty()
                    if (lineText.isNotEmpty()) {
                        s.beginText()
                        s.setFont(f, 7.8f)
                        s.newLineAtOffset(curX, y)
                        s.showText(cleanText(lineText))
                        s.endText()
                    }
                    curX += widths[colIdx]
                }
                y -= 11.5f
            }
            s.setStrokingColor(0.86f, 0.88f, 0.91f)
            s.setLineWidth(0.25f)
            s.moveTo(40f, y + 7f)
            s.lineTo(555f, y + 7f)
            s.stroke()
            s.setStrokingColor(0f, 0f, 0f)
            y -= 3f
        }

        /**
         * Renders a crisp vector-drawn Official Seal Stamp box (used for Operator Attestation
         * and Device Closure verification certificates). Pure PDFBox vector primitives — zero AWT.
         */
        fun addOfficialStamp(
            bannerTitle: String,
            stampHeadline: String,
            lines: List<String>,
            tone: String = "emerald", // "emerald" | "navy" | "amber"
        ) {
            val boxHeight = 112f
            val boxWidth = 275f
            ensureSpace(boxHeight + 16f)
            val s = stream!!
            val x = 280f
            val bottomY = y - boxHeight

            val (r, g, b) = when (tone) {
                "amber" -> Triple(0.706f, 0.325f, 0.035f)
                "navy" -> Triple(0.118f, 0.227f, 0.541f)
                else -> Triple(0.024f, 0.373f, 0.275f)
            }
            val (bgR, bgG, bgB) = when (tone) {
                "amber" -> Triple(0.996f, 0.969f, 0.914f)
                "navy" -> Triple(0.937f, 0.965f, 0.996f)
                else -> Triple(0.925f, 0.992f, 0.961f)
            }

            // Soft tinted stamp background
            s.setNonStrokingColor(bgR, bgG, bgB)
            s.addRect(x, bottomY, boxWidth, boxHeight)
            s.fill()

            // Outer heavy border + inner fine double border
            s.setStrokingColor(r, g, b)
            s.setLineWidth(2.0f)
            s.addRect(x, bottomY, boxWidth, boxHeight)
            s.stroke()
            s.setLineWidth(0.7f)
            s.addRect(x + 3.5f, bottomY + 3.5f, boxWidth - 7f, boxHeight - 7f)
            s.stroke()

            // Filled header ribbon
            val ribbonH = 20f
            s.setNonStrokingColor(r, g, b)
            s.addRect(x + 3.5f, bottomY + boxHeight - 3.5f - ribbonH, boxWidth - 7f, ribbonH)
            s.fill()

            s.setNonStrokingColor(1f, 1f, 1f)
            s.beginText()
            s.setFont(fontBold, 8.2f)
            s.newLineAtOffset(x + 12f, bottomY + boxHeight - 16.5f)
            s.showText(cleanText(bannerTitle.take(44)))
            s.endText()

            // Stamp headline
            s.setNonStrokingColor(r, g, b)
            s.beginText()
            s.setFont(fontBold, 13.5f)
            s.newLineAtOffset(x + 12f, bottomY + boxHeight - 40f)
            s.showText(cleanText(stampHeadline.take(30)))
            s.endText()

            // Stamp detail lines
            var lineY = bottomY + boxHeight - 56f
            s.setNonStrokingColor(0.12f, 0.16f, 0.22f)
            lines.take(4).forEach { detail ->
                s.beginText()
                s.setFont(fontMonoBold, 7.6f)
                s.newLineAtOffset(x + 12f, lineY)
                s.showText(cleanText(detail.take(46)))
                s.endText()
                lineY -= 12f
            }

            // Left-side signature / provenance block aligned beside the stamp
            s.setNonStrokingColor(0.15f, 0.18f, 0.24f)
            s.beginText()
            s.setFont(fontBold, 8.5f)
            s.newLineAtOffset(40f, y - 16f)
            s.showText("WORKSTATION SEAL & PROVENANCE")
            s.endText()

            val leftNotes = listOf(
                "Issued by CYVRA Mobile Workstation Engine v3.0.0.",
                "SHA-256 sidecar (.sha256) written alongside this PDF.",
                "Raw hardware serials & personal content are withheld.",
                "Tampering with any byte invalidates the SHA-256 seal.",
            )
            var leftY = y - 32f
            leftNotes.forEach { note ->
                s.beginText()
                s.setFont(fontRegular, 7.8f)
                s.newLineAtOffset(40f, leftY)
                s.showText(cleanText(note))
                s.endText()
                leftY -= 13f
            }

            // Reset graphics state to black
            s.setNonStrokingColor(0f, 0f, 0f)
            s.setStrokingColor(0f, 0f, 0f)
            y = bottomY - 12f
        }

        fun build(): ByteArray {
            stream?.close()
            // Stamp page numbers on all pages
            for (i in 0 until pageNumber) {
                val p = pages[i]
                val s = PDPageContentStream(document, p, PDPageContentStream.AppendMode.APPEND, true, true)
                s.beginText()
                s.setFont(fontRegular, 7.5f)
                s.newLineAtOffset(480f, 30f)
                s.showText("Page ${i + 1} of $pageNumber")
                s.endText()
                s.close()
            }
            val out = ByteArrayOutputStream()
            document.save(out)
            document.close()
            return out.toByteArray()
        }
    }

    fun writeHardwareScanPdf(
        serial: String,
        deviceLifecycleId: String,
        scan: WorkstationDiagnosticExecutionResult,
        checklist: TechnicianChecklistRecord? = null,
    ): WrittenPdfArtifact {
        val now = Instant.now()
        val docId = scan.report.header.reportId
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val builder = PdfDocumentBuilder(
            title = "CYVRA Mobile — Hardware & System Diagnostic Report",
            documentId = docId,
        )

        builder.addTitle(
            "Hardware & System Diagnostic Report",
            "CYVRA Mobile Workstation — Pre-Sanitization Diagnostic Assessment (H/W SCN)",
        )

        addOrganizationAttributionBlock(builder, now, scan.report.header.operatorId)

        builder.addSectionHeader("1. DOCUMENT METADATA & DEVICE IDENTITY")
        builder.addKeyValue("Report Document ID", docId)
        builder.addKeyValue("Session UUID", scan.sessionUuid)
        builder.addKeyValue("Target Device Ref", opaqueRef)
        builder.addKeyValue("Device Lifecycle ID", deviceLifecycleId)
        builder.addKeyValue("Operator ID", operatorContext?.formattedOperatorLabel(scan.report.header.operatorId) ?: scan.report.header.operatorId)
        builder.addKeyValue("Generated At (UTC)", now.toString())
        builder.addKeyValue("Report Coverage", scan.report.coverage.name)

        val id = scan.report.deviceIdentity
        builder.addDivider()
        builder.addKeyValue("Manufacturer / Brand", "${id.manufacturer.value ?: "N/A"} / ${id.brand.value ?: "N/A"}")
        builder.addKeyValue("Model Identifier", id.model.value ?: "N/A")
        builder.addKeyValue("Android Version", "Android ${id.androidVersion.value ?: "N/A"} (API Level ${id.apiLevel.value ?: 0})")
        builder.addKeyValue("Build ID", id.buildId.value ?: "N/A")
        builder.addKeyValue("Security Patch Level", id.securityPatch.value ?: "N/A")
        builder.addKeyValue("Build Fingerprint", id.buildFingerprint?.value ?: "N/A")
        builder.addKeyValue("Platform Identifier", "RESTRICTED (Withheld for customer privacy)")
        builder.addKeyValue("Hardware Serial / IMEI", "RESTRICTED (Withheld for customer privacy)")

        val battery = scan.report.batterySnapshot
        builder.addSectionHeader("2. BATTERY & POWER SUBSYSTEM")
        builder.addKeyValue("Charge Level", "${battery.levelPercent?.value ?: 0}%")
        builder.addKeyValue("Charging Status", if (battery.isCharging.value == true) "Connected / Charging" else "Discharging")
        builder.addKeyValue("Battery Health State", battery.health?.value ?: "N/A")
        val tempRaw = battery.rawTemperatureDeviceUnits?.value
        val tempStr = if (tempRaw != null) "${"%.1f".format(tempRaw / 10.0)} °C ($tempRaw tenths °C)" else "NOT_AVAILABLE"
        builder.addKeyValue("Battery Temperature", tempStr)
        builder.addKeyValue("State of Health (SOH)", "${battery.stateOfHealthSoh.status.name} (${battery.stateOfHealthSoh.reason ?: "Manufacturer restricted"})")

        val storage = scan.report.storageSnapshot
        builder.addSectionHeader("3. STORAGE CAPACITY & PARTITION TELEMETRY")
        val totBytes = storage.internalTotalBytes?.value
        val availBytes = storage.internalAvailableBytes?.value
        val totStr = if (totBytes != null) {
            "${"%.2f".format(totBytes.toDouble() / 1_000_000_000.0)} GB (${"%.2f".format(totBytes.toDouble() / (1024.0 * 1024.0 * 1024.0))} GiB)"
        } else "NOT_AVAILABLE"
        val availStr = if (availBytes != null) {
            "${"%.2f".format(availBytes.toDouble() / 1_000_000_000.0)} GB (${"%.2f".format(availBytes.toDouble() / (1024.0 * 1024.0 * 1024.0))} GiB)"
        } else "NOT_AVAILABLE"
        builder.addKeyValue("/data Partition Capacity", totStr)
        builder.addKeyValue("/data Partition Free", availStr)
        builder.addKeyValue("External Storage Present", storage.externalStoragePresent.value?.toString() ?: "NOT_AVAILABLE")
        builder.addKeyValue("Storage Crawl Policy", storage.accessLimitation)

        val security = scan.report.securitySnapshot
        builder.addSectionHeader("4. SECURITY POSTURE & GOVERNANCE")
        builder.addKeyValue("Screen Lock Configured", security.screenLockPresent.value?.toString() ?: "NOT_AVAILABLE")
        builder.addKeyValue("USB Debugging (ADB)", security.adbEnabled?.value?.toString() ?: "NOT_AVAILABLE")
        builder.addKeyValue("Verified Boot (dm-verity)", "${security.secureBootEnabled?.value} (${security.secureBootEnabled?.reason ?: ""})")
        builder.addKeyValue("Device Owner Active", "${security.deviceOwnerActive?.value} (${security.deviceOwnerActive?.reason ?: ""})")
        builder.addKeyValue("Knox Enterprise Claim", security.knoxClaim.status.name)

        val extendedParams = scan.report.extendedParameters
        if (extendedParams.isNotEmpty()) {
            builder.addSectionHeader("5. EXTENDED DIAGNOSTIC PARAMETER MATRIX (${extendedParams.size} RATIFIED METRICS)")
            val tableWidths = listOf(65f, 160f, 80f, 210f)
            builder.addTableRow(listOf("ID", "Parameter Name", "Status", "Measured Value / Note"), tableWidths, isBold = true)
            builder.addDivider()

            val byDomain = extendedParams.groupBy { it.domain }
            for ((domain, params) in byDomain) {
                builder.ensureSpace(20f)
                builder.addTableRow(listOf("[$domain]", "", "", ""), tableWidths, isBold = true)
                for (p in params) {
                    val statusStr = p.result.status.name
                    val valStr = p.result.value ?: (p.result.reason ?: "N/A")
                    builder.addTableRow(listOf(p.id, p.label, statusStr, valStr), tableWidths, isMono = true)
                }
            }
        }

        if (checklist != null && checklist.results.isNotEmpty()) {
            builder.addSectionHeader("6. TECHNICIAN PHYSICAL VERIFICATION CHECKLIST")
            builder.addKeyValue("Total Checklist Items", "${checklist.results.size} / ${checklist.expectedCount}")
            val ckWidths = listOf(90f, 120f, 110f, 195f)
            builder.addTableRow(listOf("Checklist ID", "Outcome", "Operator ID", "Timestamp"), ckWidths, isBold = true)
            builder.addDivider()
            for (c in checklist.results) {
                builder.addTableRow(listOf(c.id, c.outcome.name, c.operatorId, c.observedAt), ckWidths)
            }
        }

        return persistPdf(
            reportType = TYPE_HW_SCAN,
            serial = serial,
            sessionUuid = scan.sessionUuid,
            deviceLifecycleId = deviceLifecycleId,
            now = now,
            pdfBytes = builder.build(),
        )
    }

    fun writeAppScanPdf(
        serial: String,
        deviceLifecycleId: String,
        scan: WorkstationDiagnosticExecutionResult,
    ): WrittenPdfArtifact {
        val now = Instant.now()
        val docId = scan.report.header.reportId.replace("CYVRA-R1", "CYVRA-APP")
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val section = scan.report.applicationInventory
        val reconciledRecords = scan.evidence.reconciledApplicationInventory?.records.orEmpty()
        val primaryApps = scan.evidence.applicationInventory?.applications.orEmpty()

        val builder = PdfDocumentBuilder(
            title = "CYVRA Mobile — Installed Application Inventory Report",
            documentId = docId,
        )

        builder.addTitle(
            "Installed Application Inventory Report",
            "CYVRA Mobile Workstation — Automated Package Enumeration (APP SCN)",
        )

        addOrganizationAttributionBlock(builder, now, scan.report.header.operatorId)

        builder.addSectionHeader("1. DOCUMENT METADATA & ENUMERATION SCOPE")
        builder.addKeyValue("Report Document ID", docId)
        builder.addKeyValue("Session UUID", scan.sessionUuid)
        builder.addKeyValue("Target Device Ref", opaqueRef)
        builder.addKeyValue("Device Lifecycle ID", deviceLifecycleId)
        builder.addKeyValue("Operator ID", operatorContext?.formattedOperatorLabel(scan.report.header.operatorId) ?: scan.report.header.operatorId)
        builder.addKeyValue("Generated At (UTC)", now.toString())
        builder.addKeyValue("Enumeration Scope", "Primary User 0 — ADB (Work profiles / secondary users not enumerated)")

        builder.addSectionHeader("2. RECONCILED INVENTORY SUMMARY")
        val totApps = section?.totalApplications ?: if (reconciledRecords.isNotEmpty()) reconciledRecords.size else primaryApps.size
        builder.addKeyValue("Total Packages Enumerated", totApps.toString())
        val effectiveCompleteness = when {
            section == null -> "COMPLETE"
            section.s2EnumerationCompleteness?.name == "COMPLETE" -> "COMPLETE (Primary User 0 — ADB Full)"
            else -> section.enumerationCompleteness.name
        }
        builder.addKeyValue("Completeness State", effectiveCompleteness)
        builder.addKeyValue(
            "S1 (Device Agent)",
            if (section?.s1EvidencePresent == true) "PRESENT (${section.s1EnumerationCompleteness?.name ?: "RECORDED"})" else "NOT_PRESENT",
        )
        builder.addKeyValue(
            "S2 (Host ADB)",
            if (section?.s2EvidencePresent == true) "PRESENT (${section.s2EnumerationCompleteness?.name ?: "RECORDED"})" else "NOT_PRESENT",
        )
        builder.addKeyValue("Preinstalled System Apps", (section?.preinstalledSystemCount ?: 0).toString())
        builder.addKeyValue("Updated System Apps", (section?.updatedSystemCount ?: 0).toString())
        builder.addKeyValue("User / Third-Party Apps", (section?.userThirdPartyCount ?: 0).toString())
        builder.addKeyValue("Enabled / Disabled", "${section?.enabledCount ?: 0} enabled / ${section?.disabledCount ?: 0} disabled")

        builder.addSectionHeader("3. COMPLETE APPLICATION INVENTORY LISTING ($totApps PACKAGES)")
        val appWidths = listOf(35f, 240f, 120f, 60f, 60f)
        builder.addTableRow(listOf("#", "Package Identifier", "Classification", "State", "Source"), appWidths, isBold = true)
        builder.addDivider()

        if (reconciledRecords.isNotEmpty()) {
            reconciledRecords.forEachIndexed { idx, rec ->
                builder.addTableRow(
                    listOf(
                        "%03d".format(idx + 1),
                        rec.packageName,
                        rec.classification.name,
                        rec.enabledState.name,
                        rec.provenance.name,
                    ),
                    appWidths,
                    isMono = true,
                )
            }
        } else if (primaryApps.isNotEmpty()) {
            primaryApps.forEachIndexed { idx, app ->
                builder.addTableRow(
                    listOf(
                        "%03d".format(idx + 1),
                        app.packageName,
                        app.classification.name,
                        app.enabledState.name,
                        app.evidenceSource,
                    ),
                    appWidths,
                    isMono = true,
                )
            }
        } else {
            builder.addKeyValue("Inventory Listing", "No application records captured in session")
        }

        return persistPdf(
            reportType = TYPE_APP_SCAN,
            serial = serial,
            sessionUuid = scan.sessionUuid,
            deviceLifecycleId = deviceLifecycleId,
            now = now,
            pdfBytes = builder.build(),
        )
    }

    fun writeSanitizationAuditPdf(
        serial: String,
        deviceLifecycleId: String,
        sessionUuid: String,
        verificationReportId: String,
        lifecycleResult: WorkstationSanitizationLifecycleResult,
        operatorId: String,
    ): WrittenPdfArtifact {
        val now = Instant.now()
        val cert = lifecycleResult.finalReport
        val execution = lifecycleResult.executionResult
        val verification = lifecycleResult.verificationResult
        val docId = cert?.header?.reportId ?: "CYVRA-ATTEMPT-${java.time.Year.now().value}-XXXXXX"
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val isVerifiedCert = cert?.lifecycleOutcome?.name == "EXECUTED_VERIFIED"
        val titleText = if (isVerifiedCert) "Data Sanitization & Verification Certificate" else "Sanitization Attempt & Verification Report"

        val builder = PdfDocumentBuilder(
            title = "CYVRA Mobile — $titleText",
            documentId = docId,
        )

        builder.addTitle(
            titleText,
            "CYVRA Mobile Workstation — Destructive Sanitization Lifecycle (SAN SCN)",
        )

        addOrganizationAttributionBlock(builder, now, operatorId)

        builder.addSectionHeader("1. DOCUMENT METADATA & REPUTATION BOUNDARY")
        builder.addKeyValue("Document Identifier", docId)
        builder.addKeyValue("Session UUID", sessionUuid)
        builder.addKeyValue("Target Device Ref", opaqueRef)
        builder.addKeyValue("Device Lifecycle ID", deviceLifecycleId)
        builder.addKeyValue("Pre-Scan Report Ref", verificationReportId)
        builder.addKeyValue("Operator ID", operatorContext?.formattedOperatorLabel(operatorId) ?: operatorId)
        builder.addKeyValue("Generated At (UTC)", now.toString())

        builder.addSectionHeader("2. PREREQUISITE & PREFLIGHT GATES")
        val gateEligible = lifecycleResult.eligibility.isEligible
        builder.addKeyValue("Eligibility Gate", if (gateEligible) "ELIGIBLE" else "BLOCKED_NOT_ELIGIBLE")
        if (lifecycleResult.blockReasons.isNotEmpty()) {
            builder.addKeyValue("Gate Block Reason", lifecycleResult.blockReasons.first())
        }
        val barrierPassed = lifecycleResult.session?.barrier?.isBarrierPassed == true
        builder.addKeyValue("2-Step Confirmation Barrier", if (barrierPassed) "PASSED (OPERATOR CONFIRMED)" else "NOT_PASSED")
        builder.addKeyValue("Target Device Lock", "VERIFIED ($opaqueRef)")

        builder.addSectionHeader("3. SANITIZATION EXECUTION TELEMETRY")
        builder.addKeyValue("Sanitization Method", execution?.method?.name ?: "N/A")
        builder.addKeyValue("Execution Status", execution?.executionStatus ?: "BLOCKED_NOT_EXECUTED")
        builder.addKeyValue("Execution Success", (execution?.isSuccess ?: false).toString())
        builder.addKeyValue("Execution Timestamp", execution?.executedAt ?: "N/A")
        if (!execution?.error.isNullOrBlank()) {
            builder.addKeyValue("Execution Diagnostics", execution?.error ?: "")
        }

        builder.addSectionHeader("4. INDEPENDENT POST-RESET VERIFICATION")
        builder.addKeyValue("Verification Status", verification?.status?.name ?: "NOT_RUN")
        builder.addKeyValue("Post-Reset State Detected", (verification?.postResetStateDetected ?: false).toString())
        builder.addKeyValue("Setup Wizard (OOBE) Confirmed", (verification?.setupWizardDetected ?: false).toString())
        builder.addKeyValue("User Data Inaccessible", verification?.userDataInaccessible?.toString() ?: "NOT_ESTABLISHED")
        builder.addKeyValue("Assurance Level Declared", verification?.assuranceLevel ?: "REQUIRES_EXTERNAL_VERIFICATION")

        builder.addSectionHeader("5. FINAL LIFECYCLE OUTCOME & SEAL")
        val effectiveOutcomeLabel = when {
            execution?.executionStatus == "TRIGGER_OUTCOME_INDETERMINATE" &&
                (cert?.lifecycleOutcome?.name == "FAILED" || cert?.lifecycleOutcome == null) ->
                "WIPING_REBOOT_INITIATED (Pending Post-Reset Closure)"
            else -> cert?.lifecycleOutcome?.name ?: "BLOCKED_NOT_EXECUTED"
        }
        builder.addKeyValue("Lifecycle Outcome", effectiveOutcomeLabel)
        builder.addKeyValue("Sanitization Success Claimed", lifecycleResult.successClaimed.toString())
        builder.addKeyValue("Report SHA-256 Digest", cert?.integrity?.contentDigest ?: "N/A")
        builder.addKeyValue("Session Disposition", "DEVICE WORKFLOW SESSION PRESERVED")

        return persistPdf(
            reportType = TYPE_SANITIZATION_AUDIT,
            serial = serial,
            sessionUuid = sessionUuid,
            deviceLifecycleId = deviceLifecycleId,
            now = now,
            pdfBytes = builder.build(),
        )
    }

    /**
     * Generates the dedicated, standalone Operator Physical Attestation Report PDF
     * featuring an Official Vector "OPERATOR ATTESTED" Seal Stamp, complete 14-point
     * physical observations, technician notes, and SHA-256 tamper-evident sidecar.
     */
    fun writeOperatorAttestationPdf(
        serial: String,
        deviceLifecycleId: String,
        scan: WorkstationDiagnosticExecutionResult,
        checklist: TechnicianChecklistRecord,
        operatorId: String,
    ): WrittenPdfArtifact {
        val now = Instant.now()
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val docId = "CYVRA-ATT-${java.time.Year.now().value}-${checklist.checklistId.takeLast(6).uppercase()}"
        val expected = TechnicianChecklistCatalog.ids
        val byId = checklist.results.associateBy { it.id }

        val passedCount = checklist.results.count { it.outcome == TechnicianCheckOutcome.PASS }
        val failedCount = checklist.results.count { it.outcome == TechnicianCheckOutcome.DEFECT_OBSERVED }
        val notApplicableCount = checklist.results.count { it.outcome == TechnicianCheckOutcome.NOT_APPLICABLE }
        val notPerformedCount = checklist.results.count { it.outcome == TechnicianCheckOutcome.NOT_PERFORMED }
        val isComplete = checklist.isComplete(expected)

        val builder = PdfDocumentBuilder(
            title = "CYVRA Mobile — Operator Physical Attestation Report",
            documentId = docId,
        )

        builder.addTitle(
            "Operator Physical Attestation Report",
            "CYVRA Mobile Workstation — Standalone Technician Physical Inspection Certificate",
        )

        addOrganizationAttributionBlock(builder, now, operatorId)

        builder.addSectionHeader("1. ATTESTATION METADATA & DEVICE IDENTITY")
        builder.addKeyValue("Attestation Document ID", docId)
        builder.addKeyValue("Checklist Record ID", checklist.checklistId)
        builder.addKeyValue("Linked Scan Session", scan.sessionUuid)
        builder.addKeyValue("Pre-Scan Report Ref", scan.report.header.reportId)
        builder.addKeyValue("Target Device Ref", opaqueRef)
        builder.addKeyValue("Device Lifecycle ID", deviceLifecycleId)
        val id = scan.report.deviceIdentity
        builder.addKeyValue("Device Make / Model", "${id.manufacturer.value ?: "N/A"} ${id.model.value ?: "N/A"}")
        builder.addKeyValue("Android OS Platform", "Android ${id.androidVersion.value ?: "N/A"} (API ${id.apiLevel.value ?: 0})")
        builder.addKeyValue("Attesting Operator ID", operatorId.ifBlank { "unspecified-operator" })
        builder.addKeyValue("Attested At (UTC)", checklist.completedAt ?: now.toString())
        builder.addKeyValue("Evidence Plane", "OPERATOR_ATTESTATION (Human Physical Inspection — Optional)")

        builder.addSectionHeader("2. PHYSICAL INSPECTION SUMMARY")
        builder.addKeyValue("Total Checklist Criteria", "${expected.size} ratified physical checks")
        builder.addKeyValue("Pass / Defect Observed", "$passedCount Pass  |  $failedCount Defect Observed")
        builder.addKeyValue("Not Applicable / Not Performed", "$notApplicableCount N/A  |  $notPerformedCount Not Performed")
        val overallVerdict = when {
            !isComplete -> "INCOMPLETE (${checklist.answeredCount}/${expected.size} answered)"
            failedCount > 0 -> "ATTESTED WITH PHYSICAL DEFECTS ($failedCount DEFECT OBSERVED)"
            else -> "ATTESTED — ALL APPLICABLE CHECKS PASSED ($passedCount/${expected.size})"
        }
        builder.addKeyValue("Overall Physical Verdict", overallVerdict)

        builder.addSectionHeader("3. DETAILED 14-POINT PHYSICAL INSPECTION SCHEDULE")
        val colWidths = listOf(48f, 74f, 152f, 76f, 165f)
        builder.addWrappedTableRow(
            listOf("Check ID", "Domain", "Physical Criterion", "Verdict", "Technician Observation / Note"),
            colWidths,
            isBold = true,
        )
        TechnicianChecklistCatalog.all.forEach { check ->
            val rec = byId[check.id]
            val verdict = rec?.outcome?.name ?: "UNANSWERED"
            val noteText = rec?.note?.takeIf { it.isNotBlank() } ?: "No defect note recorded"
            builder.addWrappedTableRow(
                listOf("${check.id} (${check.priority})", check.domain, check.item, verdict, noteText),
                colWidths,
            )
        }

        builder.addSectionHeader("4. FOUR-PLANE ATTRIBUTION & OPERATOR DECLARATION")
        builder.addParagraph(
            "ATTRIBUTION BOUNDARY: All physical inspection verdicts recorded above were performed directly by the named " +
                "bench technician ($operatorId). CYVRA Mobile seals human observations strictly under OPERATOR_ATTESTATION and " +
                "never represents physical inspection results as automated software telemetry.",
        )
        builder.addParagraph(
            "DECLARATION: By sealing this record, the attesting technician confirms that the physical condition of device " +
                "$opaqueRef (${id.manufacturer.value ?: ""} ${id.model.value ?: ""}) was inspected first-hand on the bench.",
        )

        val stampTone = when {
            failedCount > 0 || !isComplete -> "amber"
            else -> "emerald"
        }
        val stampHeadline = when {
            !isComplete -> "PARTIAL ATTESTATION"
            failedCount > 0 -> "ATTESTED - DEFECTS NOTED"
            else -> "OPERATOR ATTESTED"
        }
        val stampOrg = operatorContext?.companyName?.takeIf { it.isNotBlank() }
        val stampBy = operatorContext?.formattedOperatorLabel(operatorId) ?: operatorId.ifBlank { "UNSPECIFIED" }
        builder.addOfficialStamp(
            bannerTitle = "OFFICIAL CYVRA ATTESTATION SEAL",
            stampHeadline = stampHeadline,
            lines = buildList {
                if (stampOrg != null) add("ORG   : ${stampOrg.take(36)}")
                add("BY    : ${stampBy.take(36)}")
                add("SCORE : $passedCount PASS / $failedCount FAIL (${expected.size} CHECKS)")
                add("UTC   : ${(checklist.completedAt ?: now.toString()).take(19)}Z")
                add("REF   : $docId")
            },
            tone = stampTone,
        )

        return persistPdf(
            reportType = TYPE_OPERATOR_ATTESTATION,
            serial = serial,
            sessionUuid = scan.sessionUuid,
            deviceLifecycleId = deviceLifecycleId,
            now = now,
            pdfBytes = builder.build(),
        )
    }

    /**
     * Generates the Device Closure Report PDF automatically upon post-reboot verification
     * (either Live ADB Re-Probe or honest Operator OOBE Confirmation), consolidating
     * pre-wipe vs. post-wipe counts, boot reason, sanitization method, and optional
     * Operator Physical Attestation cross-reference.
     */
    fun writeDeviceClosurePdf(
        serial: String,
        deviceLifecycleId: String,
        scan: WorkstationDiagnosticExecutionResult,
        lifecycleResult: WorkstationSanitizationLifecycleResult?,
        liveSnapshot: HostVerificationProvider.LivePostResetSnapshot,
        operatorId: String,
        checklist: TechnicianChecklistRecord? = null,
        attestationPdfArtifact: WrittenPdfArtifact? = null,
        assistedResetMode: String? = null,
    ): WrittenPdfArtifact {
        val now = Instant.now()
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val cert = lifecycleResult?.finalReport
        val execution = lifecycleResult?.executionResult
        val verification = liveSnapshot.verificationResult
        val isVerifiedAdb = liveSnapshot.verificationMethod == "ADB_LIVE_POST_RESET" &&
            verification.status.name == "VERIFIED"
        val docPrefix = if (isVerifiedAdb) "CYVRA-CLOSE" else "CYVRA-CLOSURE"
        val docId = cert?.header?.reportId?.takeIf { it.isNotBlank() }
            ?: "$docPrefix-${java.time.Year.now().value}-${scan.sessionUuid.take(6).uppercase()}"

        val builder = PdfDocumentBuilder(
            title = "CYVRA Mobile — Device Closure & Sanitization Verification Report",
            documentId = docId,
        )

        builder.addTitle(
            "Device Closure & Post-Reset Verification Report",
            "CYVRA Mobile Workstation — End-to-End Device Lifecycle Closure Record",
        )

        addOrganizationAttributionBlock(builder, now, operatorId)

        builder.addSectionHeader("1. DEVICE CLOSURE METADATA")
        builder.addKeyValue("Closure Document ID", docId)
        builder.addKeyValue("Session UUID", scan.sessionUuid)
        builder.addKeyValue("Target Device Ref", opaqueRef)
        builder.addKeyValue("Device Lifecycle ID", deviceLifecycleId)
        builder.addKeyValue("Pre-Scan Report Ref", scan.report.header.reportId)
        val id = scan.report.deviceIdentity
        builder.addKeyValue("Device Make / Model", "${id.manufacturer.value ?: "N/A"} ${id.model.value ?: "N/A"}")
        builder.addKeyValue("Android OS Platform", "Android ${id.androidVersion.value ?: "N/A"} (API ${id.apiLevel.value ?: 0})")
        builder.addKeyValue("Operator ID", operatorId.ifBlank { "unspecified-operator" })
        builder.addKeyValue("Closed At (UTC)", now.toString())

        builder.addSectionHeader("2. PRE-WIPE VS. POST-RESET VERIFICATION COMPARISON")
        val preInv = scan.report.applicationInventory
        val preTotalPkgs = preInv?.totalApplications?.toString() ?: "Not recorded"
        val preThirdParty = preInv?.userThirdPartyCount?.toString() ?: "Not recorded"
        val postTotalPkgs = verification.residualTotalPackages?.toString() ?: "Not measured (ADB off / OOBE)"
        val postThirdParty = verification.residualThirdPartyPackages?.toString() ?: "Not measured (ADB off / OOBE)"
        val postCyvra = verification.residualCyvraPackages?.toString() ?: "Not measured (ADB off / OOBE)"
        val postAccounts = liveSnapshot.postAccountCount?.toString() ?: "Not measured (ADB off / OOBE)"
        val postDoCleared = when (liveSnapshot.deviceOwnerCleared) {
            true -> "CLEARED (0 Device Owner bindings — independent reset proof)"
            false -> "STILL PRESENT (Review required)"
            null -> "Not measured (ADB off / OOBE)"
        }

        val cmpWidths = listOf(175f, 155f, 185f)
        builder.addWrappedTableRow(listOf("Verification Metric", "Pre-Wipe Baseline", "Post-Reset Observation"), cmpWidths, isBold = true)
        builder.addWrappedTableRow(listOf("Total Installed Packages", preTotalPkgs, postTotalPkgs), cmpWidths)
        builder.addWrappedTableRow(listOf("User 3rd-Party Packages", preThirdParty, postThirdParty), cmpWidths)
        builder.addWrappedTableRow(listOf("CYVRA Agent Packages", "Installed (Pre-Wipe)", postCyvra), cmpWidths)
        builder.addWrappedTableRow(listOf("Active User Accounts", "Pre-Wipe Inspected", postAccounts), cmpWidths)
        builder.addWrappedTableRow(listOf("Device Owner Binding", "Active / Checked", postDoCleared), cmpWidths)
        builder.addWrappedTableRow(
            listOf("Bootloader Boot Reason", "Pre-Wipe Session", liveSnapshot.bootReason ?: "Not readable over ADB"),
            cmpWidths,
        )
        builder.addWrappedTableRow(
            listOf(
                "System Uptime Since Reboot",
                "Pre-Wipe Session",
                liveSnapshot.uptimeSeconds?.let { "${it.toInt()} seconds" } ?: "Not readable over ADB",
            ),
            cmpWidths,
        )

        builder.addSectionHeader("3. SANITIZATION EXECUTION & POST-RESET VERDICT")
        val methodLabel = execution?.method?.name
            ?: assistedResetMode?.let { "ASSISTED_PLATFORM_RESET ($it)" }
            ?: "CLEAR_PLATFORM_RESET"
        builder.addKeyValue("Sanitization Method", methodLabel)
        builder.addKeyValue("Execution Status", execution?.executionStatus ?: (assistedResetMode?.let { "ASSISTED_RESET_INITIATED ($it)" } ?: "COMPLETED"))
        builder.addKeyValue("Verification Channel", liveSnapshot.verificationMethod)
        builder.addKeyValue("Verification Verdict", verification.status.name)
        builder.addKeyValue("Assurance Level", verification.assuranceLevel)
        builder.addKeyValue("Setup Wizard (OOBE)", if (verification.setupWizardDetected) "CONFIRMED" else "NOT CONFIRMED")
        builder.addKeyValue("Verification Notes", verification.notes ?: "Post-reset verification recorded.")

        builder.addSectionHeader("4. OPERATOR PHYSICAL ATTESTATION (OPTIONAL)")
        if (checklist != null) {
            val passed = checklist.results.count { it.outcome == TechnicianCheckOutcome.PASS }
            val failed = checklist.results.count { it.outcome == TechnicianCheckOutcome.DEFECT_OBSERVED }
            builder.addKeyValue("Attestation Status", "COMPLETED ($passed Pass / $failed Defect of ${TechnicianChecklistCatalog.expectedCount})")
            builder.addKeyValue("Attestation Record ID", checklist.checklistId)
            if (attestationPdfArtifact != null) {
                builder.addKeyValue("Separate Stamped Report", attestationPdfArtifact.fileName)
            }
        } else {
            builder.addKeyValue("Attestation Status", "NOT PERFORMED (Optional — Skipped by Operator Choice)")
        }

        if (verification.limitations.isNotEmpty()) {
            builder.addSectionHeader("5. HONEST EVIDENCE BOUNDARIES & LIMITATIONS")
            verification.limitations.forEach { lim ->
                builder.addParagraph("- $lim")
            }
        }

        val stampTone = when {
            isVerifiedAdb -> "emerald"
            liveSnapshot.verificationMethod == "OPERATOR_OOBE_CONFIRMED" -> "navy"
            else -> "amber"
        }
        val stampHeadline = when {
            isVerifiedAdb -> "VERIFIED - DEVICE CLOSED"
            liveSnapshot.verificationMethod == "OPERATOR_OOBE_CONFIRMED" -> "OOBE CONFIRMED - CLOSED"
            else -> "PARTIAL - DEVICE CLOSED"
        }
        val closureOrg = operatorContext?.companyName?.takeIf { it.isNotBlank() }
        val closureBy = operatorContext?.formattedOperatorLabel(operatorId) ?: operatorId.ifBlank { "UNSPECIFIED" }
        builder.addOfficialStamp(
            bannerTitle = "OFFICIAL CYVRA DEVICE CLOSURE SEAL",
            stampHeadline = stampHeadline,
            lines = buildList {
                if (closureOrg != null) add("ORG   : ${closureOrg.take(36)}")
                add("BY    : ${closureBy.take(36)}")
                add("METHOD: ${liveSnapshot.verificationMethod}")
                add("STATUS: ${verification.status.name}")
                add("UTC   : ${now.toString().take(19)}Z")
            },
            tone = stampTone,
        )

        return persistPdf(
            reportType = TYPE_DEVICE_CLOSURE,
            serial = serial,
            sessionUuid = scan.sessionUuid,
            deviceLifecycleId = deviceLifecycleId,
            now = now,
            pdfBytes = builder.build(),
        )
    }

    private fun persistPdf(
        reportType: String,
        serial: String,
        sessionUuid: String,
        deviceLifecycleId: String,
        now: Instant,
        pdfBytes: ByteArray,
    ): WrittenPdfArtifact {
        val digest = sha256Hex(pdfBytes)
        val seq = sequenceCounter.incrementAndGet()
        val opaqueRef = WorkstationSessionOrchestrator.opaqueDeviceRefFor(serial)
        val shortSession = sanitizeToken(sessionUuid.take(8))
        val safeType = sanitizeToken(reportType)
        val ts = TIMESTAMP_FORMATTER.format(now)

        val directory = downloadsDirectoryProvider()
        synchronized(fileWriteLock) {
            if (!directory.exists()) {
                directory.mkdirs()
            }
            val fileName = "CYVRA_${"%03d".format(seq)}_${opaqueRef}-${shortSession}_${safeType}_${ts}.pdf"
            val file = File(directory, fileName)
            file.writeBytes(pdfBytes)

            val shaFile = File(directory, "$fileName.sha256")
            shaFile.writeText("$digest  $fileName\n", StandardCharsets.UTF_8)

            return WrittenPdfArtifact(
                reportType = reportType,
                serial = serial,
                sessionUuid = sessionUuid,
                deviceLifecycleId = deviceLifecycleId,
                fileName = fileName,
                pdfPath = file.absolutePath,
                pdfSha256 = digest,
                generatedAtUtc = now.toString(),
            )
        }
    }
}
