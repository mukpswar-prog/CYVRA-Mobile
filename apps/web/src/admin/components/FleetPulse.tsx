import { useCallback, useEffect, useState } from "react";
import { adminClient } from "../client";
import { Badge } from "./kit";
import type { PageId } from "../shell/session";
import type { AdminPulseResponse } from "../types";

export function FleetPulseSection({
  onNavigate,
}: {
  onNavigate?: (page: PageId) => void;
}) {
  const [pulse, setPulse] = useState<AdminPulseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminClient.pulse();
      setPulse(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load v3.0.0 Fleet & AI Pulse.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const navBtn = (page: PageId, label: string) =>
    onNavigate ? (
      <button type="button" className="btn btn--sm" onClick={() => onNavigate(page)}>
        {label}
      </button>
    ) : null;

  return (
    <section className="card stack" aria-label="CYVRA Mobile v3.0.0 Fleet and AI Pulse">
      <div className="row row--wrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "16px" }}>
            v3.0.0 Fleet, Shifts &amp; AI Self-Learning Pulse
          </h2>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: "12.5px" }}>
            Live Zero-PII telemetry across active bench shifts, self-healing fallbacks, Ask CYVRA AI, and cloud dependencies.
          </p>
        </div>
        <div className="row row--wrap">
          {navBtn("shifts", "View Shifts")}
          {navBtn("ai", "AI Center")}
          {navBtn("oem", "OEM Radar")}
          {navBtn("releases", "Releases")}
          <button type="button" className="btn btn--sm" onClick={() => void load()} disabled={loading}>
            <span aria-hidden="true">↻</span>
            Refresh
          </button>
        </div>
      </div>

      {error ? <p className="muted" style={{ margin: 0 }}>{error}</p> : null}

      <div className="kpi-grid">
        <div className="kpi">
          <span className="kpi__label">Active 12h Customer Shifts</span>
          <span className="kpi__value">{pulse ? pulse.activeShiftsCount : "—"}</span>
          <span className="kpi__hint">
            {pulse ? `${pulse.totalCompaniesCount} onboarded companies` : "Customer OTP governance"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">OTP Anomalies (24h)</span>
          <span className="kpi__value">{pulse ? pulse.otpFailures24h : "—"}</span>
          <span className="kpi__hint">Failed company-email OTP challenges</span>
        </div>
        <div className="kpi">
          <span className="kpi__label">AI Fleet Success / Heals</span>
          <span className="kpi__value">{pulse ? `${pulse.ai.firstTrySuccessRate}%` : "—"}</span>
          <span className="kpi__hint">
            {pulse
              ? `${pulse.ai.selfHealEventsCount} self-heal events · ${pulse.ai.totalExecutions} runs`
              : "Self-healing telemetry"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Ask CYVRA AI (30d)</span>
          <span className="kpi__value">{pulse ? pulse.ai.diagnosisCount30d : "—"}</span>
          <span className="kpi__hint">
            {pulse
              ? `${pulse.ai.cloudGeminiPercent}% Cloud Gemini · ${pulse.ai.avgDiagnosisLatencyMs} ms`
              : "Cloud + Offline Copilot"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi__label">Unmitigated OS Alerts</span>
          <span className="kpi__value">{pulse ? pulse.ai.unmitigatedOsAlertsCount : "—"}</span>
          <span className="kpi__hint">
            {pulse ? (
              <Badge
                view={
                  pulse.health.geminiConfigured
                    ? { tone: "green", text: "Cloud Gemini Active" }
                    : { tone: "amber", text: "Offline Copilot" }
                }
              />
            ) : (
              "Loading health"
            )}
          </span>
        </div>
      </div>
    </section>
  );
}
