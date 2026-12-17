import { useMemo, useState } from "react";
import { HelpTip } from "../ui/HelpTip";
import "./SetupGuideScreen.css";

export interface IntelligencePrediction {
  taskType: string;
  strategyId: string;
  title: string;
  confidencePercent: number;
  source: string;
  rationale: string;
}

export interface SelfHealingEventItem {
  timestampUtc: string;
  oemLabel: string;
  taskType: string;
  failedStrategyId?: string | null;
  winningStrategyId: string;
  summary: string;
}

export interface OemIntelligenceStatus {
  engineVersion: string;
  catalogVersion: string;
  signedStrategyCount: number;
  learnedRuleCount: number;
  totalVerifiedRuns: number;
  totalSelfHealedCount: number;
  fleetPlaybookVersion: string;
  lastFleetSyncUtc?: string | null;
  zeroPiiEnforced: boolean;
  offlineReady: boolean;
  predictions: IntelligencePrediction[];
  recentHealingEvents: SelfHealingEventItem[];
}

export interface AiSafeActionItem {
  actionId: string;
  label: string;
  tooltip: string;
}

export interface AiDiagnosisResponse {
  serial?: string | null;
  headline: string;
  plainEnglishRootCause: string;
  oemMenuPath: string;
  stepByStepFix: string[];
  confidencePercent: number;
  source: string;
  learnedRuleMatch?: string | null;
  safeActions: AiSafeActionItem[];
}

export interface ConnectedDeviceOption {
  slotCode: string;
  serial: string;
  label: string;
  osLabel: string;
}

interface SetupGuideScreenProps {
  connectedDevices: ConnectedDeviceOption[];
  selectedSerial: string | null;
  intelligenceStatus: OemIntelligenceStatus | null;
  syncBusy: boolean;
  syncNotice: string | null;
  aiBusy: boolean;
  aiDiagnosis: AiDiagnosisResponse | null;
  remediationNotice: string | null;
  onRefreshIntelligence: () => void;
  onSyncFleet: () => void;
  onAskAi: (serial: string | null, question: string, errorSignature?: string) => void;
  onExecuteSafeAction: (serial: string, actionId: string) => void;
  onGoToPreCheck: () => void;
  operatorAuthorized?: boolean;
}

interface OemPlaybookGuide {
  id: string;
  brand: string;
  osSkins: string;
  androidVersions: string;
  developerOptionsPath: string;
  requiredToggle: string;
  accountsPath: string;
  cloneProfilePath: string;
  whyRequired: string;
  commonProblems: Array<{ symptom: string; solution: string }>;
}

const OEM_GUIDES: OemPlaybookGuide[] = [
  {
    id: "oppo",
    brand: "OPPO / OnePlus / Realme",
    osSkins: "ColorOS 11–16 · OxygenOS 12–16 · realme UI 3–6",
    androidVersions: "Android 11 to Android 16 (API 30–36)",
    developerOptionsPath: "Settings → About device → Version → Tap 'Build number' 7 times → Back → System & update (or Additional settings) → Developer options",
    requiredToggle: "Turn ON 'USB debugging' AND scroll to the bottom and turn ON 'Disable permission monitoring'.",
    accountsPath: "Settings → Users & accounts → Sign out Google and HeyTap / OPPO accounts only.",
    cloneProfilePath: "Settings → Apps → App Cloner (remove any cloned WhatsApp/Telegram/etc.) and Settings → Users & accounts → Multiple users.",
    whyRequired: "ColorOS blocks silent USB Device Owner enrollment by default unless 'Disable permission monitoring' is turned ON. Signing out Google/HeyTap satisfies Android's FRP anti-theft lock.",
    commonProblems: [
      {
        symptom: "Device Owner enrollment fails with SecurityException on ColorOS 14–16",
        solution: "Turn ON 'Disable permission monitoring' at the bottom of Developer Options, then click 'Re-Check Readiness' in Pre-Check (OEM).",
      },
      {
        symptom: "Phone shows 4+ app accounts (Telegram, WPS, Meet) alongside Google",
        solution: "Sign out ONLY the Google / HeyTap accounts on the phone. CYVRA automatically clears all remaining third-party app accounts before enrolling Device Owner.",
      },
      {
        symptom: "After wipe, phone reboots to Welcome / Setup Wizard with USB Debugging off",
        solution: "This is normal on stock Android. Click 'Confirm Phone Reached Welcome Screen (OOBE)' in Erase & Verify to seal your Device Closure Report PDF immediately.",
      },
    ],
  },
  {
    id: "samsung",
    brand: "Samsung Galaxy",
    osSkins: "One UI 3.0 to One UI 7.0",
    androidVersions: "Android 10 to Android 16 (API 29–36)",
    developerOptionsPath: "Settings → About phone → Software information → Tap 'Build number' 7 times → Back → Developer options",
    requiredToggle: "Turn ON 'USB debugging' (and tap 'Allow' with 'Always allow from this computer' checked).",
    accountsPath: "Settings → Accounts and backup → Manage accounts → Sign out Google and Samsung accounts.",
    cloneProfilePath: "Settings → Security and privacy → Secure Folder (uninstall if enabled) and Settings → Advanced features → Dual Messenger.",
    whyRequired: "Samsung enforces both Google FRP and Samsung Reactivation Lock, plus Secure Folder acts as a secondary Android user (user 150) that blocks Device Owner enrollment until removed.",
    commonProblems: [
      {
        symptom: "Samsung has 0 accounts but won't enroll Device Owner",
        solution: "Check if Samsung Secure Folder or Dual Messenger is active, remove it, and verify in Pre-Check (OEM). CYVRA v3.0.0 includes Samsung's omitted-zero account parser.",
      },
      {
        symptom: "Windows PC does not detect Samsung phone over USB",
        solution: "CYVRA bundles Samsung USB drivers (ssudadb / ssudbus). Switch USB mode from 'Charging only' to 'Transferring files (MTP)' and unlock the screen.",
      },
    ],
  },
  {
    id: "xiaomi",
    brand: "Xiaomi / Redmi / POCO",
    osSkins: "MIUI 12–14 · HyperOS 1.0–2.0+",
    androidVersions: "Android 10 to Android 16 (API 29–36)",
    developerOptionsPath: "Settings → About phone → Tap 'OS version' / 'MIUI version' 7 times → Back → Additional settings → Developer options",
    requiredToggle: "Turn ON 'USB debugging', 'Install via USB', AND 'USB debugging (Security settings)'.",
    accountsPath: "Settings → Xiaomi Account (sign out first) AND Settings → Accounts & sync → Remove Google account.",
    cloneProfilePath: "Settings → Apps → Dual apps (delete Dual Apps storage) and Settings → Additional settings → Second space.",
    whyRequired: "MIUI / HyperOS blocks ADB security commands and APK installs unless 'USB debugging (Security settings)' is turned on. Dual Apps creates hidden user 999 which blocks zero-touch wipe.",
    commonProblems: [
      {
        symptom: "Install fails or DPM says 'Not allowed to set device owner'",
        solution: "Enable 'USB debugging (Security settings)' and 'Install via USB' in Developer Options, then click 'Auto-Enroll Zero-Touch Agent'.",
      },
      {
        symptom: "Secondary user 999 detected even when no guest user exists",
        solution: "Open Settings → Apps → Dual apps → Settings gear icon → Delete dual apps' accounts, then reboot once and click Re-Check Readiness.",
      },
    ],
  },
  {
    id: "vivo",
    brand: "Vivo / iQOO",
    osSkins: "FuntouchOS 11–15 · OriginOS 3–5",
    androidVersions: "Android 11 to Android 16 (API 30–36)",
    developerOptionsPath: "Settings → About phone → Software information → Tap 'Build number' 7 times → Back → System → Developer options",
    requiredToggle: "Turn ON 'USB debugging' and (if listed) 'USB debugging (Security settings)'.",
    accountsPath: "Settings → Accounts → Remove Google and Vivo accounts.",
    cloneProfilePath: "Settings → Apps → App Clone (disable all cloned apps) and Settings → System → Multiple users.",
    whyRequired: "Vivo blocks silent Device Owner binding if a Vivo Cloud account or App Clone profile remains active.",
    commonProblems: [
      {
        symptom: "USB Debugging popup does not appear on Vivo phone",
        solution: "Switch USB mode to 'File Transfer', tap 'Revoke USB debugging authorizations' in Developer Options, then unplug and replug the cable.",
      },
    ],
  },
  {
    id: "pixel",
    brand: "Google Pixel / Motorola / Nothing / Stock Android",
    osSkins: "Stock Android · MyUX / Hello UI · Nothing OS",
    androidVersions: "Android 8 to Android 16 (API 26–36)",
    developerOptionsPath: "Settings → About phone → Tap 'Build number' 7 times → Back → System → Developer options",
    requiredToggle: "Turn ON 'USB debugging' only — no extra proprietary OEM switches needed.",
    accountsPath: "Settings → Passwords & accounts → Sign out Google account.",
    cloneProfilePath: "Settings → System → Multiple users (delete Guest or secondary users / Work Profile).",
    whyRequired: "Stock Android enforces standard Google FRP and single-user Device Owner rules — fastest zero-touch path once Google account is signed out.",
    commonProblems: [
      {
        symptom: "Phone stuck on 'Unauthorized' in CYVRA",
        solution: "Unlock the phone screen and tap 'Allow' on the 'Allow USB debugging?' dialog with 'Always allow from this computer' checked.",
      },
    ],
  },
];

const QUICK_AI_PROMPTS = [
  "OPPO ColorOS 16 won't enroll Device Owner",
  "FRP Google accounts blocking zero-touch wipe",
  "Cloned / Dual App user 999 detected",
  "Phone shows Unauthorized or Not Detected over USB",
  "Agent installation blocked on Android 15 / 16",
];

export function SetupGuideScreen({
  connectedDevices,
  selectedSerial,
  intelligenceStatus,
  syncBusy,
  syncNotice,
  aiBusy,
  aiDiagnosis,
  remediationNotice,
  onRefreshIntelligence,
  onSyncFleet,
  onAskAi,
  onExecuteSafeAction,
  onGoToPreCheck,
  operatorAuthorized = true,
}: SetupGuideScreenProps) {
  const [selectedBrand, setSelectedBrand] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [aiDeviceSerial, setAiDeviceSerial] = useState<string>(selectedSerial ?? connectedDevices[0]?.serial ?? "");
  const [aiQuestion, setAiQuestion] = useState<string>("");

  const effectiveAiSerial = aiDeviceSerial || selectedSerial || connectedDevices[0]?.serial || "";

  const filteredGuides = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return OEM_GUIDES.filter((guide) => {
      if (selectedBrand !== "all" && guide.id !== selectedBrand) return false;
      if (!q) return true;
      const haystack = [
        guide.brand,
        guide.osSkins,
        guide.androidVersions,
        guide.developerOptionsPath,
        guide.requiredToggle,
        guide.accountsPath,
        guide.whyRequired,
        ...guide.commonProblems.flatMap((p) => [p.symptom, p.solution]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [selectedBrand, searchQuery]);

  return (
    <section className="guide-shell" aria-label="Setup Guide, Prerequisites and Adaptive AI Assistant">
      {/* HERO BANNER */}
      <div className="guide-hero">
        <div className="guide-hero-copy">
          <span className="guide-kicker">STEP 2 OF 7 · OPERATIONAL PREREQUISITES &amp; ADAPTIVE OEM INTELLIGENCE</span>
          <h2>Universal Android Setup Guide &amp; Self-Learning AI Assistant</h2>
          <p>
            Everything an operator needs to prepare any Android phone (Android 8 to Android 16 across Samsung, OPPO,
            OnePlus, Realme, Xiaomi, Vivo, Pixel, and Motorola) for <strong>100% zero-touch silent erasure</strong> —
            backed by CYVRA&apos;s self-learning ML engine and AI troubleshooter.
          </p>
        </div>
        <div className="guide-hero-actions">
          <button
            type="button"
            className="guide-primary-btn"
            onClick={onGoToPreCheck}
            title={
              operatorAuthorized
                ? "Move to Step 3: verify all connected devices across all 50 bench slots before scanning."
                : "Return to Step 1 (Operator & Company) to verify your company OTP and unlock Steps 3–6."
            }
            data-tip={
              operatorAuthorized
                ? "Open the 50-slot Pre-Check (OEM) screen (Step 3) to verify every plugged-in phone before scanning."
                : "Authorize your 12-hour shift via Company Email OTP on Step 1 to unlock Pre-Check & Scanning."
            }
            data-tip-pos="bottom"
          >
            {operatorAuthorized ? "Next: Open Pre-Check (OEM) →" : "Step 1: Authorize Operator Shift →"}
          </button>
        </div>
      </div>

      {/* WHAT / WHERE / HOW / WHY 4-PILLAR OVERVIEW */}
      <div className="guide-card">
        <div className="guide-card-head">
          <div>
            <h3>
              1. The 4 Essentials — What, Where, How &amp; Why
              <HelpTip
                label="About the 4 essentials"
                heading="Why follow these 4 essentials?"
                explanation="Android protects every phone with hardware-backed anti-theft locks. Completing these 2-minute prerequisites lets CYVRA wipe up to 50 mixed Android models silently without manual Factory Reset tapping."
              />
            </h3>
            <p className="guide-sub">
              Clear, plain-English rules that apply to every phone on your 50-slot bench.
            </p>
          </div>
        </div>

        <div className="guide-four-grid">
          <article className="guide-pillar">
            <span className="guide-pillar-badge">WHAT</span>
            <h4>Enable USB Debugging &amp; OEM Switch</h4>
            <p>
              <strong>What:</strong> Allow this workstation to talk to the phone over USB.
              <br />
              <strong>Where:</strong> Phone <em>Settings → Developer options</em>.
              <br />
              <strong>Why:</strong> Without USB Debugging (and <em>Disable permission monitoring</em> on OPPO ColorOS /
              <em>USB debugging Security settings</em> on Xiaomi), Android blocks automated diagnostics and enrollment.
            </p>
          </article>

          <article className="guide-pillar">
            <span className="guide-pillar-badge">WHERE</span>
            <h4>Sign Out ONLY Owner FRP Accounts</h4>
            <p>
              <strong>What:</strong> Sign out Google, Samsung, HeyTap/OPPO, Xiaomi, or Vivo accounts.
              <br />
              <strong>Where:</strong> Click <em>Open Accounts on Phone</em> in <strong>Pre-Check (OEM)</strong>.
              <br />
              <strong>Why:</strong> Android Factory Reset Protection (FRP) legally prevents any USB tool from deleting
              owner accounts. <em>You do NOT need to remove WhatsApp, Telegram, or WPS — CYVRA auto-clears those!</em>
            </p>
          </article>

          <article className="guide-pillar">
            <span className="guide-pillar-badge">HOW</span>
            <h4>Let Live Auto-Watcher Enroll Automatically</h4>
            <p>
              <strong>How:</strong> Keep <strong>Live Auto-Watcher ON (2.5s)</strong> on Page 2 (<em>Pre-Check</em>).
              <br />
              <strong>What happens:</strong> The moment the last Google/OEM account is removed, CYVRA automatically
              clears leftover app accounts, enrolls Device Owner, and turns the slot green — <strong>zero extra clicks</strong>.
            </p>
          </article>

          <article className="guide-pillar">
            <span className="guide-pillar-badge">WHY</span>
            <h4>Why Zero-Touch Wipe + Verified Closure Matters</h4>
            <p>
              <strong>Why:</strong> Once Device Owner is enrolled, CYVRA triggers cryptographic key destruction
              (<code>wipeDevice(0)</code> on Android 14–16 / <code>wipeData(0)</code> on Android 8–13) automatically,
              watches the reboot, and seals a tamper-evident <strong>Device Closure Report PDF</strong> with SHA-256 proof.
            </p>
          </article>
        </div>
      </div>

      {/* ADAPTIVE ML + AI TROUBLESHOOTING COPILOT */}
      <div className="guide-card guide-ai-card">
        <div className="guide-card-head">
          <div>
            <h3>
              2. CYVRA Self-Learning ML Engine &amp; AI Troubleshooting Copilot
              <HelpTip
                label="About CYVRA Adaptive ML & AI Engine"
                heading="How CYVRA Auto-Learns Across Any Android Brand"
                explanation="CYVRA runs an offline ML similarity engine that automatically picks the best strategy for every brand/OS version, heals failures silently in the background, remembers winning rules locally, and syncs strictly Zero-PII playbooks with CYVRA Fleet Cloud."
              />
            </h3>
            <p className="guide-sub">
              Automatically adapts to new Android versions &amp; OEM skins invisibly in the background —{" "}
              <strong>100% offline-capable &amp; strictly Zero-PII</strong> (never sends serials, IMEIs, or emails).
            </p>
          </div>
          <div className="guide-ai-toolbar">
            <button
              type="button"
              className="guide-secondary-btn"
              onClick={onRefreshIntelligence}
              title="Refresh live statistics from the local ML self-learning engine."
              data-tip="Reload the latest ML learned-rule counts and self-healed recovery events from this workstation."
              data-tip-pos="bottom"
            >
              Refresh ML Status
            </button>
            <button
              type="button"
              className="guide-primary-btn"
              disabled={syncBusy}
              onClick={onSyncFleet}
              title="Sync anonymized Zero-PII playbooks with CYVRA Fleet Cloud so this workstation receives newly solved OEM fixes."
              data-tip="Upload anonymized strategy stats (Zero PII) and download latest fleet-verified OEM playbooks."
              data-tip-pos="bottom"
            >
              {syncBusy ? "Syncing Fleet Playbooks…" : "Sync Fleet Playbooks"}
            </button>
          </div>
        </div>

        {/* LIVE ML METRICS */}
        <div className="guide-ml-stats">
          <div
            className="guide-stat-box"
            title="Number of signed, audited multi-OEM command strategies built into CYVRA."
            data-tip="Cryptographically signed strategies across ColorOS, One UI, HyperOS, FuntouchOS, and Stock Android."
          >
            <span className="guide-stat-label">SIGNED STRATEGIES</span>
            <strong className="guide-stat-value">{intelligenceStatus?.signedStrategyCount ?? 16}</strong>
          </div>
          <div
            className="guide-stat-box"
            title="OEM/OS rules learned directly on this workstation or merged from CYVRA Fleet Cloud."
            data-tip="Total device/OS playbooks learned locally and merged from fleet sync."
          >
            <span className="guide-stat-label">LEARNED OEM RULES</span>
            <strong className="guide-stat-value">{intelligenceStatus?.learnedRuleCount ?? 0}</strong>
          </div>
          <div
            className="guide-stat-box"
            title="Number of times CYVRA automatically recovered from an OEM/OS failure behind the scenes without alarming the operator."
            data-tip="Automatic silent fallbacks completed without operator intervention."
          >
            <span className="guide-stat-label">AUTO-HEALED FIXES</span>
            <strong className="guide-stat-value">{intelligenceStatus?.totalSelfHealedCount ?? 0}</strong>
          </div>
          <div
            className="guide-stat-box"
            title="Active fleet playbook pack version & privacy posture."
            data-tip="Zero-PII guarantee: serials, IMEIs, and accounts are blocked from ever leaving this workstation."
          >
            <span className="guide-stat-label">FLEET PLAYBOOK · PRIVACY</span>
            <strong className="guide-stat-value guide-stat-sm">
              {intelligenceStatus?.fleetPlaybookVersion ?? "seed-v3.0.0"} · ZERO-PII
            </strong>
          </div>
        </div>

        {syncNotice && <div className="guide-notice">{syncNotice}</div>}

        {/* INTERACTIVE AI TROUBLESHOOTER */}
        <div className="guide-ai-console">
          <div className="guide-ai-controls">
            <label className="guide-field">
              <span>Target Device (Optional)</span>
              <select
                value={effectiveAiSerial}
                onChange={(e) => setAiDeviceSerial(e.target.value)}
                title="Pick a connected phone so CYVRA AI tailors instructions to its exact OEM skin and Android version."
              >
                <option value="">General / Any Android Device</option>
                {connectedDevices.map((d) => (
                  <option key={d.serial} value={d.serial}>
                    {d.slotCode} — {d.label} ({d.osLabel})
                  </option>
                ))}
              </select>
            </label>

            <label className="guide-field guide-field-grow">
              <span>Describe any problem or error you see (plain English)</span>
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="e.g., OPPO ColorOS 16 blocked Device Owner, or phone shows Unauthorized…"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !aiBusy) {
                    onAskAi(effectiveAiSerial || null, aiQuestion || "Diagnose prerequisite readiness for this device");
                  }
                }}
              />
            </label>

            <button
              type="button"
              className="guide-ai-ask-btn"
              disabled={aiBusy}
              onClick={() =>
                onAskAi(effectiveAiSerial || null, aiQuestion || "Diagnose prerequisite readiness for this device")
              }
              title="Run CYVRA AI Troubleshooting Copilot to diagnose the device and suggest safe one-click fixes."
              data-tip="Analyzes the phone's OEM skin, OS version, and error signature (Zero PII) and gives exact step-by-step fixes."
            >
              {aiBusy ? "Analyzing…" : "Ask CYVRA AI"}
            </button>
          </div>

          <div className="guide-quick-chips" aria-label="Quick problem shortcuts">
            {QUICK_AI_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="guide-chip"
                onClick={() => {
                  setAiQuestion(prompt);
                  onAskAi(effectiveAiSerial || null, prompt);
                }}
                title={`Ask CYVRA AI: ${prompt}`}
              >
                {prompt}
              </button>
            ))}
          </div>

          {remediationNotice && <div className="guide-notice guide-notice-ok">{remediationNotice}</div>}

          {aiDiagnosis && (
            <div className="guide-diagnosis-box">
              <div className="guide-diagnosis-head">
                <div>
                  <strong>{aiDiagnosis.headline}</strong>
                  <span className="guide-diagnosis-meta">
                    Confidence: {aiDiagnosis.confidencePercent}% · Source:{" "}
                    {aiDiagnosis.source === "CLOUD_GEMINI_COPILOT"
                      ? "CYVRA Cloud AI Copilot"
                      : "CYVRA Offline Expert Engine"}
                    {aiDiagnosis.learnedRuleMatch ? ` · ML Match: ${aiDiagnosis.learnedRuleMatch}` : ""}
                  </span>
                </div>
              </div>
              <p className="guide-diagnosis-root">{aiDiagnosis.plainEnglishRootCause}</p>
              <div className="guide-diagnosis-menu">
                <span>Phone Menu Path:</span> <code>{aiDiagnosis.oemMenuPath}</code>
              </div>
              <ol className="guide-diagnosis-steps">
                {aiDiagnosis.stepByStepFix.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {aiDiagnosis.safeActions.length > 0 && (
                <div className="guide-safe-actions">
                  <span className="guide-safe-label">
                    One-Click Audited Safe Actions
                    {!effectiveAiSerial ? " (connect a phone to run directly)" : ""}:
                  </span>
                  <div className="guide-safe-btn-row">
                    {aiDiagnosis.safeActions.map((act) => (
                      <button
                        key={act.actionId}
                        type="button"
                        className="guide-safe-btn"
                        disabled={!effectiveAiSerial}
                        title={act.tooltip}
                        data-tip={act.tooltip}
                        onClick={() => effectiveAiSerial && onExecuteSafeAction(effectiveAiSerial, act.actionId)}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {intelligenceStatus && intelligenceStatus.recentHealingEvents.length > 0 && (
            <div className="guide-healing-log">
              <h4>Recent Invisible Self-Healing Recoveries (Auto-Learned)</h4>
              <ul>
                {intelligenceStatus.recentHealingEvents.slice(0, 5).map((ev, idx) => (
                  <li key={`${ev.timestampUtc}-${idx}`}>
                    <strong>{ev.oemLabel}:</strong> {ev.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* SEARCHABLE MULTI-OEM PREREQUISITES & TROUBLESHOOTING PLAYBOOK */}
      <div className="guide-card">
        <div className="guide-card-head">
          <div>
            <h3>
              3. Brand &amp; OS-Version Prerequisite Playbook (Android 8 – Android 16)
              <HelpTip
                label="About Brand Playbooks"
                heading="Offline Brand & OS Playbook"
                explanation="Filter by manufacturer or search any error message to see exact phone menu paths and problem solutions — works 100% offline."
              />
            </h3>
            <p className="guide-sub">
              Search any brand, Android version, or problem symptom for exact menu locations and recovery steps.
            </p>
          </div>
        </div>

        <div className="guide-filter-row">
          <div className="guide-brand-pills" role="group" aria-label="Filter by manufacturer">
            {[
              { id: "all", label: "All Brands" },
              { id: "oppo", label: "OPPO / ColorOS" },
              { id: "samsung", label: "Samsung One UI" },
              { id: "xiaomi", label: "Xiaomi / HyperOS" },
              { id: "vivo", label: "Vivo / FuntouchOS" },
              { id: "pixel", label: "Pixel / Stock / Moto" },
            ].map((b) => (
              <button
                key={b.id}
                type="button"
                className={`guide-brand-pill ${selectedBrand === b.id ? "is-active" : ""}`}
                onClick={() => setSelectedBrand(b.id)}
                title={`Filter setup guide to ${b.label}`}
              >
                {b.label}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="guide-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ColorOS, permission monitoring, user 999, unauthorized…"
            aria-label="Search prerequisites and troubleshooting guide"
          />
        </div>

        <div className="guide-oem-list">
          {filteredGuides.map((g) => (
            <article key={g.id} className="guide-oem-item">
              <div className="guide-oem-header">
                <div>
                  <h4>{g.brand}</h4>
                  <span className="guide-oem-skins">
                    {g.osSkins} · {g.androidVersions}
                  </span>
                </div>
              </div>

              <div className="guide-oem-grid">
                <div>
                  <strong>1. Open Developer Options (Where)</strong>
                  <p>{g.developerOptionsPath}</p>
                </div>
                <div>
                  <strong>2. Required OEM Toggle (How)</strong>
                  <p>{g.requiredToggle}</p>
                </div>
                <div>
                  <strong>3. Owner FRP Accounts (Where)</strong>
                  <p>{g.accountsPath}</p>
                </div>
                <div>
                  <strong>4. Cloned / Secondary Profiles (Where)</strong>
                  <p>{g.cloneProfilePath}</p>
                </div>
              </div>

              <p className="guide-oem-why">
                <strong>Why this is required:</strong> {g.whyRequired}
              </p>

              <div className="guide-problems">
                <strong>If You Encounter a Problem on {g.brand}:</strong>
                <ul>
                  {g.commonProblems.map((prob, idx) => (
                    <li key={idx}>
                      <span className="guide-prob-symptom">{prob.symptom}:</span> {prob.solution}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
