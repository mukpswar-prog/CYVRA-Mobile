import { useCallback, useEffect, useState } from "react";
import { adminClient } from "../client";
import { Badge, Notice, Spinner } from "../components/kit";
import { formatDateTime } from "../format/datetime";
import type { ApiHealthResponse, BuildManifestInfo } from "../types";

export function ReleasesPage() {
  const [manifest, setManifest] = useState<BuildManifestInfo | null>(null);
  const [manifestErr, setManifestErr] = useState<string | null>(null);
  const [health, setHealth] = useState<ApiHealthResponse | null>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setManifestErr(null);
    setHealthErr(null);

    const [mRes, hRes] = await Promise.allSettled([
      adminClient.buildManifest(),
      adminClient.health(),
    ]);

    if (mRes.status === "fulfilled") {
      setManifest(mRes.value);
    } else {
      setManifest(null);
      setManifestErr(mRes.reason instanceof Error ? mRes.reason.message : "Failed to load build manifest.");
    }

    if (hRes.status === "fulfilled") {
      setHealth(hRes.value);
    } else {
      setHealth(null);
      setHealthErr(hRes.reason instanceof Error ? hRes.reason.message : "Failed to reach Worker /health endpoint.");
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sizeMb =
    manifest?.sizeBytes && manifest.sizeBytes > 0
      ? `${(manifest.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
      : "—";

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-head__title">Workstation Releases &amp; Cloud Infrastructure Health</h1>
          <p className="page-head__sub">
            Live Windows NSIS auto-updater manifest (<code>build-manifest.json</code>) and Cloudflare Worker dependency diagnostics.
          </p>
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
            <span aria-hidden="true">↻</span>
            Re-check Health
          </button>
        </div>
      </div>

      {loading ? <Spinner label="Checking release manifest & cloud endpoints..." /> : null}

      <div className="admin-pulse-grid">
        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Windows Workstation Installer Manifest</h2>
            {manifest ? (
              <Badge
                view={
                  manifest.state === "published" || manifest.version
                    ? { tone: "green", text: manifest.state || "Published" }
                    : { tone: "amber", text: "Pending Release" }
                }
              />
            ) : null}
          </div>

          {manifestErr ? (
            <Notice kind="warn">{manifestErr}</Notice>
          ) : manifest ? (
            <dl className="dl">
              <dt>Workstation Version</dt>
              <dd>{manifest.version ? `CYVRA Mobile v${manifest.version}` : "Not yet published"}</dd>
              <dt>Bundle State</dt>
              <dd>{manifest.state}</dd>
              <dt>Installer Size</dt>
              <dd>{sizeMb}</dd>
              <dt>Released At (IST)</dt>
              <dd>{manifest.releasedAt ? formatDateTime(manifest.releasedAt) : "—"}</dd>
              <dt>SHA-256 Checksum</dt>
              <dd style={{ wordBreak: "break-all" }}>
                <code>{manifest.sha256 || "—"}</code>
              </dd>
              <dt>Download URL</dt>
              <dd>
                {manifest.url ? (
                  <a className="btn btn--primary btn--sm" href={manifest.url} target="_blank" rel="noreferrer">
                    <span aria-hidden="true">⇩</span>
                    Download Installer
                  </a>
                ) : (
                  <span className="muted">Pending GitHub Release upload</span>
                )}
              </dd>
            </dl>
          ) : null}
        </section>

        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Cloudflare Worker &amp; Dependencies</h2>
            {health ? (
              <Badge
                view={
                  health.status === "ok"
                    ? { tone: "green", text: "Operational" }
                    : { tone: "red", text: health.status }
                }
              />
            ) : null}
          </div>

          {healthErr ? (
            <Notice kind="error">{healthErr}</Notice>
          ) : health ? (
            <dl className="dl">
              <dt>Worker Service</dt>
              <dd>
                <code>{health.service}</code> ({health.env})
              </dd>
              <dt>Neon PostgreSQL</dt>
              <dd>
                <Badge
                  view={
                    health.database === "up"
                      ? { tone: "green", text: "Connected" }
                      : { tone: "red", text: health.database }
                  }
                />
              </dd>
              <dt>Resend Transactional Email</dt>
              <dd>
                <Badge
                  view={
                    health.mailConfigured
                      ? { tone: "green", text: "Configured" }
                      : { tone: "amber", text: "Preview Dev-Code Mode" }
                  }
                />
                {health.mailFromHost ? (
                  <span className="muted" style={{ marginLeft: 8, fontSize: "12px" }}>
                    {health.mailFromHost}
                  </span>
                ) : null}
              </dd>
              <dt>Gemini Cloud AI Copilot</dt>
              <dd>
                <Badge
                  view={
                    health.geminiConfigured
                      ? { tone: "green", text: "GEMINI_API_KEY Active" }
                      : { tone: "amber", text: "Offline Knowledge Fallback" }
                  }
                />
              </dd>
              <dt>Probe Timestamp (IST)</dt>
              <dd>{formatDateTime(health.time)}</dd>
            </dl>
          ) : null}
        </section>
      </div>
    </div>
  );
}
