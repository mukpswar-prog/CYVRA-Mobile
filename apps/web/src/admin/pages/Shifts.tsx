import { useCallback, useEffect, useState } from "react";
import { adminClient } from "../client";
import { ConfirmDialog, type ConfirmSpec } from "../components/Dialog";
import { Badge, EmptyState, Notice, Spinner } from "../components/kit";
import { formatDateTime } from "../format/datetime";
import { usePermission } from "../shell/session";
import type { ShiftApprovalRow, ShiftsResponse } from "../types";

function shiftBadge(status: ShiftApprovalRow["status"]) {
  if (status === "ACTIVE") return { tone: "green" as const, text: "Active (12h)" };
  if (status === "REVOKED") return { tone: "red" as const, text: "Revoked" };
  return { tone: "amber" as const, text: "Expired" };
}

export function ShiftsPage() {
  const canRevoke = usePermission("licence:suspend");
  const [data, setData] = useState<ShiftsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [tab, setTab] = useState<"shifts" | "companies" | "anomalies">("shifts");
  const [revoking, setRevoking] = useState<ShiftApprovalRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      const res = await adminClient.listShifts(params.toString());
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load operator shifts.");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const confirmSpec: ConfirmSpec | null = revoking
    ? {
        title: `Revoke 12h Shift ${revoking.approvalRef}`,
        body: (
          <p className="muted" style={{ margin: 0 }}>
            Immediately terminates technician shift authorization for{" "}
            <strong>{revoking.technicianName}</strong> ({revoking.employeeId}) at{" "}
            <strong>{revoking.companyName}</strong>. An audit log entry will be recorded.
          </p>
        ),
        confirmLabel: "Revoke Shift Authorization",
        tone: "danger",
        error: dialogError,
        fields: [
          {
            name: "reason",
            label: "Audit Reason for Revocation",
            placeholder: "e.g., Shift handoff audit, suspicious workstation activity, or operator request",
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
          <h1 className="page-head__title">Customer Companies &amp; 12h OTP Shifts</h1>
          <p className="page-head__sub">
            Governance view of licensed customer facilities, OTP-verified bench technicians, and OTP anomalies.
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
          Database migration <code>0012_operator_authorizations.sql</code> or{" "}
          <code>0013_ai_telemetry_and_governance.sql</code> is pending on Neon DB — telemetry will populate automatically once applied.
        </Notice>
      ) : null}

      {banner ? <Notice kind="info">{banner}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="kpi-grid">
        <div className="kpi">
          <span className="kpi__label">Active 12h Shifts</span>
          <span className="kpi__value">{data ? data.summary.activeShifts : "—"}</span>
          <span className="kpi__hint">Currently authorized on benches</span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Total Recorded Shifts</span>
          <span className="kpi__value">{data ? data.summary.totalShifts : "—"}</span>
          <span className="kpi__hint">Historical OTP shift ledger</span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Onboarded Companies</span>
          <span className="kpi__value">{data ? data.summary.onboardedCompanies : "—"}</span>
          <span className="kpi__hint">Verified customer facilities</span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Failed OTPs (24h)</span>
          <span className="kpi__value">{data ? data.summary.failedOtpAttempts24h : "—"}</span>
          <span className="kpi__hint">Retry / anomaly attempts</span>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Shift and Company sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "shifts"}
          className="tab"
          onClick={() => setTab("shifts")}
        >
          12h Shift Authorizations ({data?.shifts.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "companies"}
          className="tab"
          onClick={() => setTab("companies")}
        >
          Customer Companies ({data?.companies.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "anomalies"}
          className="tab"
          onClick={() => setTab("anomalies")}
        >
          OTP Anomaly Watch ({data?.otpAnomalies.length ?? 0})
        </button>
      </div>

      {tab === "shifts" ? (
        <div className="card stack">
          <div className="row row--wrap" style={{ justifyContent: "space-between" }}>
            <div className="row row--wrap">
              <input
                type="search"
                className="input"
                placeholder="Search approval ref, company, technician, email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search shift authorizations"
                style={{ minWidth: "240px", flex: "1 1 260px" }}
              />
              <select
                className="input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter shift status"
                style={{ width: "170px" }}
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">Active (12h)</option>
                <option value="EXPIRED">Expired</option>
                <option value="REVOKED">Revoked</option>
              </select>
            </div>
            {!canRevoke ? (
              <span className="muted" style={{ fontSize: "12px" }}>
                Read-only view (Super Admin / Licence Admin required to revoke active shifts)
              </span>
            ) : null}
          </div>

          {loading ? (
            <Spinner label="Loading shift approvals..." />
          ) : !data || data.shifts.length === 0 ? (
            <EmptyState
              title="No shift authorizations found"
              hint="Verified 12-hour technician shifts from CYVRA Mobile v3.0.0 benches appear here automatically."
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>Approval Ref</th>
                    <th>Customer Company &amp; Site</th>
                    <th>Technician</th>
                    <th>Bound Licence Email</th>
                    <th>Status</th>
                    <th>Approved / Expires (IST)</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.shifts.map((row) => (
                    <tr key={row.id}>
                      <td data-label="Approval Ref">
                        <code>{row.approvalRef}</code>
                        {row.shiftBatchRef ? (
                          <div className="muted" style={{ fontSize: "12px" }}>
                            Batch: {row.shiftBatchRef}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Company">
                        <strong>{row.companyName}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {row.facilityLocation}
                          {row.branchCode ? ` · ${row.branchCode}` : ""}
                        </div>
                      </td>
                      <td data-label="Technician">
                        <strong>{row.technicianName}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {row.employeeId} · {row.role}
                        </div>
                      </td>
                      <td data-label="Licence Email">{row.registeredEmail}</td>
                      <td data-label="Status">
                        <Badge view={shiftBadge(row.status)} />
                      </td>
                      <td data-label="Timestamps (IST)">
                        <div>{formatDateTime(row.approvedAt)}</div>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          Exp: {formatDateTime(row.expiresAt)}
                        </div>
                      </td>
                      <td data-label="Action">
                        {row.status === "ACTIVE" && canRevoke ? (
                          <button
                            type="button"
                            className="btn btn--danger btn--sm"
                            onClick={() => {
                              setDialogError(null);
                              setRevoking(row);
                            }}
                          >
                            Revoke
                          </button>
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

      {tab === "companies" ? (
        <div className="card stack">
          {loading ? (
            <Spinner label="Loading customer company profiles..." />
          ) : !data || data.companies.length === 0 ? (
            <EmptyState
              title="No customer facilities onboarded yet"
              hint="Customer legal company profiles saved on Step 1 of CYVRA Mobile v3.0.0 appear here."
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>Company Legal Name</th>
                    <th>Facility Location</th>
                    <th>Branch / Bench</th>
                    <th>Registration / ISO / GSTIN</th>
                    <th>Bound Licence Email</th>
                    <th>Updated (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.companies.map((c) => (
                    <tr key={c.id}>
                      <td data-label="Company">
                        <strong>{c.companyName}</strong>
                      </td>
                      <td data-label="Facility">{c.facilityLocation}</td>
                      <td data-label="Branch">{c.branchCode || "—"}</td>
                      <td data-label="Registration ID">{c.registrationId || "—"}</td>
                      <td data-label="Bound Email">{c.registeredEmail}</td>
                      <td data-label="Updated">{formatDateTime(c.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {tab === "anomalies" ? (
        <div className="card stack">
          {loading ? (
            <Spinner label="Loading OTP anomaly watch..." />
          ) : !data || data.otpAnomalies.length === 0 ? (
            <EmptyState
              title="No OTP anomalies detected"
              hint="Unconsumed or retried company-email OTP challenges are tracked here for security review."
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-bi-table">
                <thead>
                  <tr>
                    <th>Bound Email</th>
                    <th>Company / Facility</th>
                    <th>Technician Requestor</th>
                    <th>Failed Attempts</th>
                    <th>Consumed</th>
                    <th>Requested (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.otpAnomalies.map((a) => (
                    <tr key={a.id}>
                      <td data-label="Bound Email">{a.registeredEmail}</td>
                      <td data-label="Company">
                        <strong>{a.companyName}</strong>
                        <div className="muted" style={{ fontSize: "12px" }}>
                          {a.facilityLocation}
                        </div>
                      </td>
                      <td data-label="Technician">
                        {a.technicianName} ({a.employeeId})
                      </td>
                      <td data-label="Attempts">
                        <Badge
                          view={{
                            tone: a.attempts >= 3 ? "red" : "amber",
                            text: `${a.attempts} attempt${a.attempts === 1 ? "" : "s"}`,
                          }}
                        />
                      </td>
                      <td data-label="Consumed">{a.consumedAt ? formatDateTime(a.consumedAt) : "Pending / Unverified"}</td>
                      <td data-label="Requested">{formatDateTime(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {confirmSpec && revoking ? (
        <ConfirmDialog
          spec={confirmSpec}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setRevoking(null);
              setDialogError(null);
            }
          }}
          onConfirm={async ({ values }) => {
            setBusy(true);
            setDialogError(null);
            try {
              await adminClient.revokeShift(revoking.approvalRef, values.reason ?? "");
              setBanner(`Shift ${revoking.approvalRef} (${revoking.technicianName}) revoked cleanly.`);
              setRevoking(null);
              await load();
            } catch (e) {
              setDialogError(e instanceof Error ? e.message : "Failed to revoke shift.");
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
