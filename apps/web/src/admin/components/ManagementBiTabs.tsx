import { useCallback, useEffect, useState } from "react";
import { AdminHttpError, adminClient } from "../client";
import { Badge, EmptyState, Notice, Spinner } from "./kit";
import { printExecutiveReport } from "../printReport";
import { useSession } from "../shell/session";
import type { ManagementReportResponse } from "../types";
import { downloadBlob, multiSheetXlsx } from "../xlsx";

export type BiPackId = "commercial" | "ai_roi" | "oem_upgrade" | "shifts";

export function ManagementBiPanel({
  pack,
  from,
  to,
}: {
  pack: BiPackId;
  from: string;
  to: string;
}) {
  const session = useSession();
  const [data, setData] = useState<ManagementReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<"csv" | "xlsx" | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminClient.managementReport(from, to);
      setData(res);
    } catch (e) {
      setData(null);
      setError(e instanceof AdminHttpError ? e.message : "Could not load Management BI pack.");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExportCsv() {
    setBusy("csv");
    setFlash(null);
    try {
      const csv = await adminClient.managementExportCsv(pack, from, to);
      downloadBlob(
        `cyvra-${pack}_${from}_${to}.csv`,
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      );
      setFlash({
        kind: "info",
        text: `Audited ${pack} CSV downloaded (${from} to ${to}). Server recorded EXPORT_GENERATED in audit log.`,
      });
    } catch (e) {
      setFlash({
        kind: "error",
        text: e instanceof AdminHttpError ? e.message : "CSV export failed.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleExecutiveWorkbook() {
    setBusy("xlsx");
    setFlash(null);
    try {
      const [execCsv, commCsv, aiCsv, oemCsv, shiftsCsv] = await Promise.all([
        adminClient.managementExportCsv("executive_summary", from, to),
        adminClient.managementExportCsv("commercial", from, to),
        adminClient.managementExportCsv("ai_roi", from, to),
        adminClient.managementExportCsv("oem_upgrade", from, to),
        adminClient.managementExportCsv("shifts", from, to),
      ]);
      const blob = multiSheetXlsx([
        { name: "Executive Summary", csv: execCsv },
        { name: "Commercial Funnel", csv: commCsv },
        { name: "AI Self-Healing ROI", csv: aiCsv },
        { name: "OEM Upgrade Backlog", csv: oemCsv },
        { name: "Shift Governance", csv: shiftsCsv },
      ]);
      downloadBlob(`cyvra-executive-pack_${from}_${to}.xlsx`, blob);
      setFlash({
        kind: "info",
        text: `5-Sheet Executive Workbook downloaded (${from} to ${to}). Audited CSV generation logged per sheet.`,
      });
    } catch (e) {
      setFlash({
        kind: "error",
        text: e instanceof AdminHttpError ? e.message : "Workbook export failed.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <div className="card">
        <div className="toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <strong>Executive BI Pack ({from} to {to})</strong>
            <div className="muted" style={{ fontSize: 12 }}>
              Every CSV/XLSX download runs through audited server routes.
            </div>
          </div>
          <div className="row row--wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={busy !== null || loading || !data}
              onClick={() => void handleExportCsv()}
            >
              <span aria-hidden="true">⇩</span>
              {busy === "csv" ? "Preparing…" : "Export Pack CSV"}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy !== null || loading || !data}
              onClick={() => void handleExecutiveWorkbook()}
            >
              <span aria-hidden="true">▤</span>
              {busy === "xlsx" ? "Building 5 Sheets…" : "Export Executive Multi-Sheet XLSX"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={loading || !data}
              onClick={() => {
                if (data) printExecutiveReport(data, session?.email ?? data.actor, from, to);
              }}
            >
              <span aria-hidden="true">▣</span>
              Print Boardroom PDF
            </button>
          </div>
        </div>
      </div>

      {data?.migrationPending ? (
        <Notice kind="warn">
          Database migration <code>0013_ai_telemetry_and_governance.sql</code> is pending on Neon DB — some AI &amp; Shift BI counters reflect baseline rows until applied.
        </Notice>
      ) : null}

      {flash ? <Notice kind={flash.kind}>{flash.text}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      {loading ? (
        <Spinner label="Aggregating executive management telemetry..." />
      ) : !data ? null : pack === "commercial" ? (
        <div className="stack">
          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi__label">Total Requests</span>
              <span className="kpi__value">{data.commercial.totalRequests}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Paid</span>
              <span className="kpi__value">{data.commercial.paid}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Issued &amp; Active Bound</span>
              <span className="kpi__value">
                {data.commercial.issued} / {data.commercial.activeBound}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Funnel Conversion</span>
              <span className="kpi__value">{data.commercial.conversionRatePercent}%</span>
            </div>
          </div>

          <section className="card stack">
            <h3 style={{ margin: 0, fontSize: 15 }}>Plan Slab Breakdown</h3>
            {data.commercial.bySlab.length === 0 ? (
              <EmptyState title="No requests in range" />
            ) : (
              <div className="table-wrap">
                <table className="table admin-bi-table">
                  <thead>
                    <tr>
                      <th>Plan Code</th>
                      <th>Requests</th>
                      <th>Issued</th>
                      <th>Bound to Host</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.commercial.bySlab.map((s) => (
                      <tr key={s.planCode}>
                        <td data-label="Plan"><strong>{s.planCode}</strong></td>
                        <td data-label="Requests">{s.requests}</td>
                        <td data-label="Issued">{s.issued}</td>
                        <td data-label="Bound">{s.bound}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : pack === "ai_roi" ? (
        <div className="stack">
          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi__label">Fleet Executions</span>
              <span className="kpi__value">{data.aiRoi.totalExecutions}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Success Rate</span>
              <span className="kpi__value">{data.aiRoi.overallSuccessRatePercent}%</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Self-Heal Recoveries</span>
              <span className="kpi__value">{data.aiRoi.selfHealRecoveries}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Est. Bench Hours Saved</span>
              <span className="kpi__value">{data.aiRoi.estimatedBenchHoursSaved} hrs</span>
            </div>
          </div>

          <section className="card stack">
            <h3 style={{ margin: 0, fontSize: 15 }}>Top Autonomous Self-Healed Quirks</h3>
            {data.aiRoi.topHealedQuirks.length === 0 ? (
              <EmptyState title="No self-healing events in selected range" />
            ) : (
              <div className="table-wrap">
                <table className="table admin-bi-table">
                  <thead>
                    <tr>
                      <th>OEM &amp; OS</th>
                      <th>Task</th>
                      <th>Error Signature</th>
                      <th>Winning Strategy</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.aiRoi.topHealedQuirks.map((q) => (
                      <tr key={q.id}>
                        <td data-label="OEM / OS">
                          <strong>{q.oemFamily}</strong> ({q.androidLabel})
                        </td>
                        <td data-label="Task"><code>{q.taskType}</code></td>
                        <td data-label="Error"><code>{q.errorSignature}</code></td>
                        <td data-label="Strategy"><code>{q.winningStrategyId || "—"}</code></td>
                        <td data-label="Outcome">
                          <Badge
                            view={
                              q.recovered
                                ? { tone: "green", text: "Auto-Recovered" }
                                : { tone: "red", text: "Unmitigated" }
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : pack === "oem_upgrade" ? (
        <section className="card stack">
          <h3 style={{ margin: 0, fontSize: 15 }}>Product &amp; Engineering Upgrade Priorities</h3>
          {data.oemUpgrade.rdBacklog.length === 0 ? (
            <EmptyState title="Zero engineering backlog alerts in range" />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>Priority</th>
                    <th>OEM &amp; OS</th>
                    <th>Error Signature</th>
                    <th>Occurrences / Unrecovered</th>
                    <th>Recommended Upgrade Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.oemUpgrade.rdBacklog.map((item) => (
                    <tr key={item.key}>
                      <td data-label="Priority">
                        <Badge
                          view={{
                            tone: item.priority === "HIGH" ? "red" : item.priority === "MEDIUM" ? "amber" : "blue",
                            text: item.priority,
                          }}
                        />
                      </td>
                      <td data-label="OEM / OS">
                        <strong>{item.oemFamily}</strong> ({item.androidLabel})
                      </td>
                      <td data-label="Error"><code>{item.errorSignature}</code></td>
                      <td data-label="Impact">{item.occurrences} runs ({item.unrecoveredCount} unrecovered)</td>
                      <td data-label="Fix">{item.suggestedAction}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <div className="stack">
          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi__label">Onboarded Companies</span>
              <span className="kpi__value">{data.shiftGovernance.onboardedCompanies}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Shifts in Range</span>
              <span className="kpi__value">{data.shiftGovernance.totalShiftsInRange}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Active Now</span>
              <span className="kpi__value">{data.shiftGovernance.activeShiftsNow}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Revoked / Failed OTPs</span>
              <span className="kpi__value">
                {data.shiftGovernance.revokedShiftsInRange} / {data.shiftGovernance.failedOtpAttemptsInRange}
              </span>
            </div>
          </div>

          <section className="card stack">
            <h3 style={{ margin: 0, fontSize: 15 }}>Customer Company Shift Activity</h3>
            {data.shiftGovernance.byCompany.length === 0 ? (
              <EmptyState title="No customer shifts in range" />
            ) : (
              <div className="table-wrap">
                <table className="table admin-bi-table">
                  <thead>
                    <tr>
                      <th>Company &amp; Site</th>
                      <th>Bound Email</th>
                      <th>Total Shifts</th>
                      <th>Active Now</th>
                      <th>Unique Technicians</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.shiftGovernance.byCompany.map((c) => (
                      <tr key={`${c.companyName}:${c.registeredEmail}`}>
                        <td data-label="Company">
                          <strong>{c.companyName}</strong>
                          <div className="muted" style={{ fontSize: 12 }}>{c.facilityLocation}</div>
                        </td>
                        <td data-label="Email">{c.registeredEmail}</td>
                        <td data-label="Total">{c.shifts}</td>
                        <td data-label="Active">{c.activeNow}</td>
                        <td data-label="Technicians">{c.uniqueTechnicians}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
