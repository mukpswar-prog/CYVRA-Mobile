import { useCallback, useEffect, useState } from "react";
import { adminClient } from "../client";
import { Badge, EmptyState, Notice, Spinner } from "../components/kit";
import type { IntelligenceSummaryResponse, OemMatrixCell, RdBacklogItem } from "../types";

function cellBadge(status: OemMatrixCell["status"]) {
  if (status === "HEALTHY") return { tone: "green" as const, text: "Healthy" };
  if (status === "WATCH") return { tone: "amber" as const, text: "Watch" };
  return { tone: "red" as const, text: "Action Needed" };
}

function priorityBadge(priority: RdBacklogItem["priority"]) {
  if (priority === "HIGH") return { tone: "red" as const, text: "High" };
  if (priority === "MEDIUM") return { tone: "amber" as const, text: "Medium" };
  return { tone: "blue" as const, text: "Low" };
}

export function OemRadarPage() {
  const [data, setData] = useState<IntelligenceSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedOem, setSelectedOem] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminClient.intelligenceSummary();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load OEM Readiness Radar.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cells = (data?.oemMatrix ?? []).filter(
    (c) => !selectedOem || c.oemFamily === selectedOem,
  );
  const backlog = (data?.rdBacklog ?? []).filter(
    (b) => !selectedOem || b.oemFamily === selectedOem,
  );

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-head__title">OEM &amp; Android OS Readiness Radar (Android 8–17)</h1>
          <p className="page-head__sub">
            Reliability matrix across all 9 Android OEM families and prioritized engineering backlog for upcoming OS updates.
          </p>
        </div>
        <div className="row row--wrap">
          <select
            className="input"
            value={selectedOem}
            onChange={(e) => setSelectedOem(e.target.value)}
            aria-label="Filter matrix and backlog by OEM family"
            style={{ width: "210px" }}
          >
            <option value="">All 9 OEM Families</option>
            {(data?.oemFamilies ?? []).map((oem) => (
              <option key={oem} value={oem}>
                {oem}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
            <span aria-hidden="true">↻</span>
            Refresh
          </button>
        </div>
      </div>

      {error ? <Notice kind="error">{error}</Notice> : null}

      {loading ? (
        <Spinner label="Computing 9-OEM × Android 8–17 readiness matrix..." />
      ) : (
        <>
          <section className="card stack">
            <div>
              <h2 style={{ margin: 0, fontSize: "16px" }}>Live OEM × Android OS Matrix</h2>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: "13px" }}>
                Every cell combines color + explicit text status (<code>Healthy</code>,{" "}
                <code>Watch</code>, <code>Action Needed</code>) from live fleet telemetry &amp; self-healing logs.
              </p>
            </div>
            {cells.length === 0 ? (
              <EmptyState
                title="No telemetry cells for selection"
                hint="Switch to All 9 OEM Families or sync CYVRA Mobile v3.0.0 benches."
              />
            ) : (
              <div className="oem-heatmap">
                {cells.map((cell) => (
                  <div
                    key={`${cell.oemFamily}:${cell.androidApi}`}
                    className={`oem-cell oem-cell--${cell.status.toLowerCase()}`}
                  >
                    <div className="oem-cell__head">
                      <strong>{cell.oemFamily}</strong>
                      <Badge view={cellBadge(cell.status)} />
                    </div>
                    <div className="oem-cell__os">
                      {cell.androidLabel} (API {cell.androidApi})
                    </div>
                    <div className="oem-cell__metrics">
                      <span>{cell.reliabilityPercent}% success</span>
                      <span>{cell.executions} runs</span>
                      <span>{cell.healCount} heals</span>
                    </div>
                    {cell.topErrorSignature && cell.topErrorSignature !== "NONE" ? (
                      <div className="oem-cell__err">
                        Quirk: <code>{cell.topErrorSignature}</code>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card stack">
            <div>
              <h2 style={{ margin: 0, fontSize: "16px" }}>Engineering R&amp;D Backlog (Auto-Prioritized)</h2>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: "13px" }}>
                Ranked list of unmitigated OEM quirks, repeated fallback triggers, and emerging AI copilot tickets requiring SDK / playbook upgrades.
              </p>
            </div>
            {backlog.length === 0 ? (
              <EmptyState
                title="Zero R&D backlog alerts"
                hint="All tracked OEM × Android versions are operating cleanly without unmitigated failures."
              />
            ) : (
              <div className="table-wrap">
                <table className="table admin-bi-table">
                  <thead>
                    <tr>
                      <th>Priority</th>
                      <th>OEM &amp; OS</th>
                      <th>Task</th>
                      <th>Error Signature</th>
                      <th>Occurrences / Unrecovered</th>
                      <th>Suggested Engineering Fix</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backlog.map((item) => (
                      <tr key={item.key}>
                        <td data-label="Priority">
                          <Badge view={priorityBadge(item.priority)} />
                        </td>
                        <td data-label="OEM / OS">
                          <strong>{item.oemFamily}</strong>
                          <div className="muted" style={{ fontSize: "12px" }}>
                            {item.androidLabel}
                          </div>
                        </td>
                        <td data-label="Task">
                          <code>{item.taskType}</code>
                        </td>
                        <td data-label="Error Signature">
                          <code>{item.errorSignature}</code>
                        </td>
                        <td data-label="Impact">
                          <strong>{item.occurrences}</strong> total ·{" "}
                          <span style={{ color: item.unrecoveredCount > 0 ? "var(--danger)" : "inherit" }}>
                            {item.unrecoveredCount} unrecovered
                          </span>{" "}
                          · {item.diagnosisCount} AI queries
                        </td>
                        <td data-label="Suggested Fix">{item.suggestedAction}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
