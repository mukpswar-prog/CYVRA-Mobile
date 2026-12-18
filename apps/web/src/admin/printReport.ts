import { formatDateTime } from "./format/datetime";
import type { ManagementReportResponse } from "./types";

function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Generates a print-ready Boardroom Executive BI report stamped with
 * CYVORIQ Solutions' strictly transparent PNG logo (`/brand/cyvoriq-logo.png`),
 * IST timestamp, Commercial Funnel, AI ROI, Engineering Backlog, and Shift Governance.
 */
export function printExecutiveReport(
  data: ManagementReportResponse,
  actor: string,
  from: string,
  to: string,
): void {
  const generatedIst = formatDateTime(new Date().toISOString());
  const slabRows = data.commercial.bySlab
    .map(
      (s) =>
        `<tr><td>${esc(s.planCode)}</td><td>${s.requests}</td><td>${s.issued}</td><td>${s.bound}</td></tr>`,
    )
    .join("");
  const rdRows = data.oemUpgrade.rdBacklog
    .slice(0, 12)
    .map(
      (r) =>
        `<tr><td><strong>${esc(r.priority)}</strong></td><td>${esc(r.oemFamily)}</td><td>${esc(r.androidLabel)}</td><td>${esc(r.errorSignature)}</td><td>${r.occurrences}</td><td>${r.unrecoveredCount}</td><td>${esc(r.suggestedAction)}</td></tr>`,
    )
    .join("");
  const shiftRows = data.shiftGovernance.byCompany
    .slice(0, 15)
    .map(
      (c) =>
        `<tr><td>${esc(c.companyName)}</td><td>${esc(c.facilityLocation)}</td><td>${esc(c.registeredEmail)}</td><td>${c.shifts}</td><td>${c.activeNow}</td><td>${c.uniqueTechnicians}</td></tr>`,
    )
    .join("");

  const logoSrc = `${window.location.origin}/brand/cyvoriq-logo.png`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CYVORIQ Management Executive Report (${esc(from)} to ${esc(to)})</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #15181c; margin: 0; padding: 28px 34px; line-height: 1.45; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 2px solid #ff7a00; padding-bottom: 14px; margin-bottom: 22px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand img { height: 48px; width: auto; background: transparent; object-fit: contain; }
    .brand h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
    .brand p { margin: 2px 0 0; font-size: 12px; color: #5c6470; }
    .meta { text-align: right; font-size: 11.5px; color: #5c6470; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e5e7eb; border-top: 3px solid #ff7a00; border-radius: 8px; padding: 10px 12px; }
    .kpi span { display: block; font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; }
    .kpi strong { display: block; font-size: 20px; margin-top: 4px; color: #111827; }
    h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #c2410c; margin: 20px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-bottom: 16px; }
    th, td { border: 1px solid #e5e7eb; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f9fafb; font-weight: 700; color: #111827; }
    .foot { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 11px; color: #6b7280; display: flex; justify-content: space-between; }
    @media print { body { padding: 14px; } }
  </style>
</head>
<body>
  <header class="head">
    <div class="brand">
      <img src="${esc(logoSrc)}" alt="CYVORIQ Solutions" />
      <div>
        <h1>CYVORIQ Solutions — Executive Management BI Report</h1>
        <p>CYVRA Mobile v3.0.0 · Commercial, Customer Shifts, AI Self-Healing &amp; OEM Upgrade Radar</p>
      </div>
    </div>
    <div class="meta">
      <div><strong>Period:</strong> ${esc(from)} to ${esc(to)}</div>
      <div><strong>Generated (IST):</strong> ${esc(generatedIst)}</div>
      <div><strong>Prepared by:</strong> ${esc(actor)}</div>
    </div>
  </header>

  <section class="kpis">
    <div class="kpi"><span>Licence Conversion</span><strong>${data.commercial.issued} / ${data.commercial.totalRequests} (${data.commercial.conversionRatePercent}%)</strong></div>
    <div class="kpi"><span>Active 12h Shifts / Sites</span><strong>${data.shiftGovernance.activeShiftsNow} / ${data.shiftGovernance.onboardedCompanies}</strong></div>
    <div class="kpi"><span>AI First-Try / Self-Heals</span><strong>${data.aiRoi.overallSuccessRatePercent}% / ${data.aiRoi.selfHealRecoveries}</strong></div>
    <div class="kpi"><span>Est. Bench Hours Saved</span><strong>${data.aiRoi.estimatedBenchHoursSaved} hrs</strong></div>
  </section>

  <h2>1. Commercial Funnel by Plan Slab</h2>
  <table>
    <thead><tr><th>Plan Slab</th><th>Total Requests</th><th>Issued</th><th>Bound Workstations</th></tr></thead>
    <tbody>${slabRows || '<tr><td colspan="4">No licence requests in selected window.</td></tr>'}</tbody>
  </table>

  <h2>2. Customer Company Shift Activity</h2>
  <table>
    <thead><tr><th>Company</th><th>Facility</th><th>Registered Email</th><th>Total Shifts</th><th>Active Now</th><th>Technicians</th></tr></thead>
    <tbody>${shiftRows || '<tr><td colspan="6">No customer shift approvals recorded in selected window.</td></tr>'}</tbody>
  </table>

  <h2>3. New-OS &amp; OEM Engineering Upgrade Backlog</h2>
  <table>
    <thead><tr><th>Priority</th><th>OEM</th><th>OS</th><th>Error Signature</th><th>Events</th><th>Unmitigated</th><th>Engineering Action</th></tr></thead>
    <tbody>${rdRows || '<tr><td colspan="7">No unmitigated OEM issues recorded.</td></tr>'}</tbody>
  </table>

  <footer class="foot">
    <span>CYVORIQ Solutions Pvt. Ltd. — Confidential Internal Management Report (Zero-PII AI Telemetry)</span>
    <span>admin.cyvoriq.co.in</span>
  </footer>
</body>
</html>`;

  const popup = window.open("", "_blank");
  if (!popup) return;
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
}
