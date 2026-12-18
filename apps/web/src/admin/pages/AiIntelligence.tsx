import { useCallback, useEffect, useState } from "react";
import { adminClient } from "../client";
import { ConfirmDialog, type ConfirmSpec } from "../components/Dialog";
import { Badge, EmptyState, Notice, Spinner } from "../components/kit";
import { formatDateTime } from "../format/datetime";
import { usePermission } from "../shell/session";
import type {
  IntelligenceSummaryResponse,
  PlaybookGovernanceStatus,
  PlaybookRow,
} from "../types";

function governanceBadge(status: PlaybookGovernanceStatus) {
  if (status === "PINNED") return { tone: "blue" as const, text: "Pinned" };
  if (status === "QUARANTINED") return { tone: "red" as const, text: "Quarantined" };
  return { tone: "green" as const, text: "Active" };
}

export function AiIntelligencePage() {
  const canGovern = usePermission("settings:manage");
  const [data, setData] = useState<IntelligenceSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"healing" | "diagnosis" | "playbooks">("healing");
  const [oemFilter, setOemFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [pendingAction, setPendingAction] = useState<{
    playbook: PlaybookRow;
    nextStatus: PlaybookGovernanceStatus;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminClient.intelligenceSummary();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load AI & Fleet Intelligence telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredPlaybooks = (data?.playbooks ?? []).filter((pb) => {
    if (oemFilter && pb.oemFamily !== oemFilter) return false;
    if (statusFilter && pb.governanceStatus !== statusFilter) return false;
    return true;
  });

  const confirmSpec: ConfirmSpec | null = pendingAction
    ? {
        title: `${
          pendingAction.nextStatus === "PINNED"
            ? "Pin Fleet Playbook"
            : pendingAction.nextStatus === "QUARANTINED"
              ? "Quarantine Fleet Playbook"
              : "Restore Fleet Playbook"
        }`,
        body: (
          <p className="muted" style={{ margin: 0 }}>
            Target: <strong>{pendingAction.playbook.oemFamily}</strong> ({pendingAction.playbook.androidLabel}) ·{" "}
            <code>{pendingAction.playbook.strategyId}</code>.{" "}
            {pendingAction.nextStatus === "QUARANTINED"
              ? "Quarantined playbooks are excluded from future workstation Sync Fleet Playbooks downloads."
              : pendingAction.nextStatus === "PINNED"
                ? "Pinned playbooks are promoted as priority strategy recommendations across workstations."
                : "Restores this playbook to standard fleet scoring."}
          </p>
        ),
        confirmLabel:
          pendingAction.nextStatus === "QUARANTINED"
            ? "Quarantine Playbook"
            : pendingAction.nextStatus === "PINNED"
              ? "Pin Playbook"
              : "Restore to Active",
        tone: pendingAction.nextStatus === "QUARANTINED" ? "danger" : "primary",
        error: dialogError,
        fields: [
          {
            name: "reason",
            label: "Engineering Governance Note (Audit Trail)",
            placeholder: "e.g., Confirmed reliable across ColorOS 16 bench runs / Regression on HyperOS 3",
            required: true,
            rows: 3,
          },
        ],
      }
    : null;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-head__title">AI &amp; Fleet Learning Command Center</h1>
          <p className="page-head__sub">
            Zero-PII closed-loop telemetry from Ask CYVRA AI Copilot, autonomous self-healing fallbacks, and fleet playbook governance.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => void load()}
            disabled={loading}
          >
            <span aria-hidden="true">↻</span>
            Refresh
          </button>
        </div>
      </div>

      {data?.migrationPending ? (
        <Notice kind="warn">
          Database migration <code>0013_ai_telemetry_and_governance.sql</code> is pending on Neon DB — playbook governance and self-healing tables will populate after migration.
        </Notice>
      ) : null}

      {banner ? <Notice kind="info">{banner}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="kpi-grid">
        <div className="kpi">
          <span className="kpi__label">Total AI / Playbook Executions</span>
          <span className="kpi__value">{data ? data.kpis.totalExecutions : "—"}</span>
          <span className="kpi__hint">Zero-PII fleet runs recorded</span>
        </div>
        <div className="kpi">
          <span className="kpi__label">First-Try Success Rate</span>
          <span className="kpi__value">{data ? `${data.kpis.firstTrySuccessRate}%` : "—"}</span>
          <span className="kpi__hint">
            {data ? `${data.kpis.totalSuccesses} ok / ${data.kpis.totalFailures} fail` : "Loading"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Self-Healing Recoveries</span>
          <span className="kpi__value">{data ? data.kpis.selfHealCount : "—"}</span>
          <span className="kpi__hint">
            {data ? `${data.kpis.unmitigatedCount} unmitigated trace(s)` : "Loading"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Ask CYVRA AI Queries</span>
          <span className="kpi__value">{data ? data.kpis.diagnosisCount : "—"}</span>
          <span className="kpi__hint">
            {data
              ? `${data.kpis.cloudGeminiPercent}% Cloud Gemini · ${data.kpis.avgDiagnosisLatencyMs} ms avg`
              : "Loading"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Playbook Governance</span>
          <span className="kpi__value">
            {data ? `${data.kpis.pinnedPlaybooksCount} Pinned` : "—"}
          </span>
          <span className="kpi__hint">
            {data
              ? `${data.kpis.activePlaybooksCount} active · ${data.kpis.quarantinedPlaybooksCount} quarantined`
              : "Loading"}
          </span>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="AI Command Center sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "healing"}
          className="tab"
          onClick={() => setTab("healing")}
        >
          Self-Healing Telemetry Feed ({data?.healingFeed.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "diagnosis"}
          className="tab"
          onClick={() => setTab("diagnosis")}
        >
          Ask CYVRA AI Copilot Feed ({data?.diagnosisFeed.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "playbooks"}
          className="tab"
          onClick={() => setTab("playbooks")}
        >
          Fleet Playbooks Governance ({data?.playbooks.length ?? 0})
        </button>
      </div>

      {tab === "healing" ? (
        <div className="card stack">
          {loading ? (
            <Spinner label="Loading autonomous self-healing feed..." />
          ) : !data || data.healingFeed.length === 0 ? (
            <EmptyState
              title="No self-healing fallback events recorded yet"
              hint="When CYVRA Mobile v3.0.0 benches encounter OEM OS quirks and auto-recover (or hit an unmitigated failure), anonymized traces stream here."
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>OEM &amp; OS Target</th>
                    <th>Task</th>
                    <th>Outcome</th>
                    <th>Fallback Switch</th>
                    <th>Error Signature &amp; What Agent Did</th>
                    <th>Latency / App</th>
                    <th>Recorded (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.healingFeed.map((ev) => (
                    <tr key={ev.id}>
                      <td data-label="OEM / OS">
                        <strong>{ev.oemFamily}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {ev.manufacturer} {ev.modelFamily} · {ev.androidLabel}
                        </div>
                      </td>
                      <td data-label="Task">
                        <code>{ev.taskType}</code>
                      </td>
                      <td data-label="Outcome">
                        <Badge
                          view={
                            ev.recovered
                              ? { tone: "green", text: "Auto-Recovered" }
                              : { tone: "red", text: "Unmitigated" }
                          }
                        />
                      </td>
                      <td data-label="Fallback">
                        <code>{ev.failedStrategyId || "—"}</code> →{" "}
                        <code>{ev.winningStrategyId || "UNMITIGATED"}</code>
                      </td>
                      <td data-label="Mitigation Detail">
                        <strong>{ev.errorSignature}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {ev.summary}
                        </div>
                      </td>
                      <td data-label="Latency">
                        {ev.latencyMs} ms · v{ev.appVersion}
                      </td>
                      <td data-label="Recorded">{formatDateTime(ev.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {tab === "diagnosis" ? (
        <div className="card stack">
          {loading ? (
            <Spinner label="Loading Ask CYVRA AI Copilot queries..." />
          ) : !data || data.diagnosisFeed.length === 0 ? (
            <EmptyState
              title="No Ask CYVRA AI queries logged yet"
              hint="Every anonymized Cloud Gemini & Offline Knowledge Engine diagnosis appears here with latency, model, and safe-action metadata."
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>OEM &amp; OS</th>
                    <th>Error / Operator Question</th>
                    <th>AI Diagnosis Headline</th>
                    <th>Source &amp; Model</th>
                    <th>Safe Actions Suggested</th>
                    <th>Latency / Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {data.diagnosisFeed.map((log) => (
                    <tr key={log.id}>
                      <td data-label="OEM / OS">
                        <strong>{log.oemFamily}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {log.oemSkinName} {log.oemSkinVersion} · {log.androidLabel}
                        </div>
                      </td>
                      <td data-label="Question">
                        <code>{log.errorSignature}</code>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {log.operatorQuestion}
                        </div>
                      </td>
                      <td data-label="AI Headline">
                        <strong>{log.headline}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          Confidence: {log.confidencePercent}%
                        </div>
                      </td>
                      <td data-label="Source">
                        <Badge
                          view={
                            log.source === "CLOUD_GEMINI_COPILOT"
                              ? { tone: "blue", text: "Cloud Gemini" }
                              : { tone: "amber", text: "Offline Engine" }
                          }
                        />
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {log.modelUsed}
                        </div>
                      </td>
                      <td data-label="Safe Actions">
                        {log.safeActions.length > 0 ? (
                          <code>{log.safeActions.join(", ")}</code>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td data-label="Timestamp">
                        <div>{log.latencyMs} ms</div>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {formatDateTime(log.createdAt)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {tab === "playbooks" ? (
        <div className="card stack">
          <div className="row row--wrap" style={{ justifyContent: "space-between" }}>
            <div className="row row--wrap">
              <select
                className="input"
                value={oemFilter}
                onChange={(e) => setOemFilter(e.target.value)}
                aria-label="Filter playbooks by OEM"
                style={{ width: "210px" }}
              >
                <option value="">All OEM Families</option>
                {(data?.oemFamilies ?? []).map((oem) => (
                  <option key={oem} value={oem}>
                    {oem}
                  </option>
                ))}
              </select>
              <select
                className="input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter playbooks by governance status"
                style={{ width: "180px" }}
              >
                <option value="">All Governance States</option>
                <option value="PINNED">Pinned</option>
                <option value="ACTIVE">Active</option>
                <option value="QUARANTINED">Quarantined</option>
              </select>
            </div>
            {!canGovern ? (
              <span className="muted" style={{ fontSize: "12px" }}>
                Super Admin required to Pin or Quarantine fleet playbooks
              </span>
            ) : null}
          </div>

          {loading ? (
            <Spinner label="Loading fleet playbooks..." />
          ) : filteredPlaybooks.length === 0 ? (
            <EmptyState title="No matching playbooks" hint="Clear filters or run a workstation fleet sync." />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>OEM &amp; Model Family</th>
                    <th>OS / Task</th>
                    <th>Strategy ID</th>
                    <th>Reliability</th>
                    <th>Governance</th>
                    <th>Governance Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlaybooks.map((pb) => (
                    <tr key={pb.id}>
                      <td data-label="OEM / Model">
                        <strong>{pb.oemFamily}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {pb.manufacturer} · {pb.modelFamily}
                        </div>
                      </td>
                      <td data-label="OS / Task">
                        <div>{pb.androidLabel}</div>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          <code>{pb.taskType}</code>
                        </div>
                      </td>
                      <td data-label="Strategy">
                        <code>{pb.strategyId}</code>
                        {pb.errorSignature !== "NONE" ? (
                          <div className="muted" style={{ fontSize: "12px" }}>
                            Quirk: {pb.errorSignature}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Reliability">
                        <strong>{pb.successRatePercent}%</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {pb.successes} ok / {pb.failures} fail · {pb.avgLatencyMs} ms
                        </div>
                      </td>
                      <td data-label="Governance">
                        <Badge view={governanceBadge(pb.governanceStatus)} />
                        {pb.governanceNote ? (
                          <div className="muted" style={{ fontSize: "12px", marginTop: 4 }}>
                            {pb.governanceNote}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Actions">
                        {canGovern ? (
                          <div className="row row--wrap" style={{ gap: 6 }}>
                            {pb.governanceStatus !== "PINNED" ? (
                              <button
                                type="button"
                                className="btn btn--sm"
                                onClick={() => {
                                  setDialogError(null);
                                  setPendingAction({ playbook: pb, nextStatus: "PINNED" });
                                }}
                              >
                                <span aria-hidden="true">◆</span>
                                Pin
                              </button>
                            ) : null}
                            {pb.governanceStatus !== "QUARANTINED" ? (
                              <button
                                type="button"
                                className="btn btn--danger btn--sm"
                                onClick={() => {
                                  setDialogError(null);
                                  setPendingAction({ playbook: pb, nextStatus: "QUARANTINED" });
                                }}
                              >
                                <span aria-hidden="true">✕</span>
                                Quarantine
                              </button>
                            ) : null}
                            {pb.governanceStatus !== "ACTIVE" ? (
                              <button
                                type="button"
                                className="btn btn--sm"
                                onClick={() => {
                                  setDialogError(null);
                                  setPendingAction({ playbook: pb, nextStatus: "ACTIVE" });
                                }}
                              >
                                <span aria-hidden="true">↺</span>
                                Restore
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {confirmSpec && pendingAction ? (
        <ConfirmDialog
          spec={confirmSpec}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingAction(null);
              setDialogError(null);
            }
          }}
          onConfirm={async ({ values }) => {
            setBusy(true);
            setDialogError(null);
            try {
              await adminClient.governPlaybook(
                pendingAction.playbook.id,
                pendingAction.nextStatus,
                values.reason ?? "",
              );
              setBanner(
                `Playbook ${pendingAction.playbook.strategyId} (${pendingAction.playbook.oemFamily}) set to ${pendingAction.nextStatus}.`,
              );
              setPendingAction(null);
              await load();
            } catch (e) {
              setDialogError(e instanceof Error ? e.message : "Failed to update playbook governance.");
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
