import { useMemo, useState } from "react";
import { HelpTip } from "../ui/HelpTip";
import "./SanitizationOemScreen.css";

export interface SanitizePrereqData {
  serial: string;
  manufacturer: string;
  model: string;
  androidVersion: string;
  apiLevel: number;
  oemSkin: string;
  oemFamily?: string | null;
  oemFamilyDisplay?: string | null;
  selinuxMode?: string | null;
  soc?: string | null;
  agentInstalled: boolean;
  agentVersion: string | null;
  deviceOwnerActive: boolean;
  deviceAdminActive: boolean;
  accountCount: number;
  accountProviders: string[];
  frpAccountCount: number;
  frpAccountProviders: string[];
  thirdPartyAccountCount: number;
  thirdPartyAccountProviders: string[];
  secondaryUserCount: number;
  canAutoProvisionDeviceOwner: boolean;
  silentWipeReady: boolean;
  assistedResetAvailable: boolean;
  blockers: string[];
  oemGuidance: string[];
  lastDpmError?: string | null;
  accountsMenuPath?: string | null;
  devOptionsMenuPath?: string | null;
  oemToggleInstruction?: string | null;
  mlStrategyId?: string | null;
  mlStrategyTitle?: string | null;
  mlConfidencePercent?: number | null;
  mlSource?: string | null;
  mlRationale?: string | null;
  mlWipeStrategyId?: string | null;
  mlWipeStrategyTitle?: string | null;
  mlWipeConfidencePercent?: number | null;
}

export interface SanitizationSlotSummary {
  slotCode: string;
  serial: string | null;
  connected: boolean;
  makeModel: string;
  opaqueRef: string;
  prereq: SanitizePrereqData | null;
  prereqBusy: boolean;
  prereqNotice: string | null;
  watcherActive: boolean;
}

export interface AssistedResetData {
  initiated: boolean;
  mode: string;
  status: string;
  message: string;
  nextSteps: string[];
}

export type RebootWatchPhase =
  | "idle"
  | "awaiting_disconnect"
  | "rebooting"
  | "verifying"
  | "oobe_prompt"
  | "verified";

export interface PostRebootWatchData {
  phase: RebootWatchPhase;
  triggeredAtMs: number;
  mode: "SILENT_WIPE" | "ASSISTED_RESET";
  statusMessage?: string;
}

export interface ClosureReportData {
  status: string;
  verificationMethod: string;
  bootReason: string | null;
  uptimeSeconds: number | null;
  postAccountCount: number | null;
  deviceOwnerCleared: boolean | null;
  residualTotalPackages: number | null;
  residualThirdPartyPackages: number | null;
  residualCyvraPackages: number | null;
  notes: string;
  closurePdfPath: string | null;
  closurePdfFileName: string | null;
  closurePdfSha256: string | null;
  attestationIncluded: boolean;
}

export interface SanitizationSlotItem {
  slotNumber: number;
  label: string;
  serial: string | null;
  make: string | null;
  model: string | null;
  connectionState: string | null;
  opaqueReference: string | null;
  agentInstalled: boolean;
  agentVersion: string | null;
  sanitizationCapability: string | null;
  scanCompleted: boolean;
  appScanCompleted: boolean;
  sanitizeTone: "pending" | "in-progress" | "completed" | "partial" | "blocked" | "failed";
  sanitizeNote: string;
  attestationComplete: boolean;
  rebootPhase: RebootWatchPhase;
  hasClosureReport: boolean;
  actionRequired: boolean;
}

export interface SanitizationOemScreenProps {
  slots: SanitizationSlotItem[];
  selectedSlotIndex: number;
  onSelectSlot: (index: number) => void;
  onBackToInspection: () => void;
  onOpenAttestation: (slotIndex: number) => void;
  onOpenReportsFolder: () => void;
  prereqBySerial: Record<string, SanitizePrereqData>;
  prereqBusyBySerial: Record<string, string>;
  prereqNoticeBySerial: Record<string, string>;
  assistedResetBySerial: Record<string, AssistedResetData>;
  rebootWatchBySerial: Record<string, PostRebootWatchData>;
  closureBySerial: Record<string, ClosureReportData>;
  busyBySerial: Record<string, string>;
  liveWatcherBySerial: Record<string, boolean>;
  lastBlockReasonsBySerial: Record<string, string[]>;
  lastExecStatusBySerial: Record<string, string | null>;
  onToggleLiveWatcher: (serial: string) => void;
  onCheckReadiness: (serial: string) => Promise<void>;
  onOpenSettings: (
    serial: string,
    target: "ACCOUNTS" | "USERS" | "DEVELOPER" | "FACTORY_RESET",
  ) => Promise<void>;
  onProvisionDeviceOwner: (serial: string) => Promise<void>;
  onExecuteZeroTouchSanitize: (serial: string) => Promise<void>;
  onRunLivePostResetVerify: (serial: string) => Promise<void>;
  onConfirmOobeClosure: (serial: string) => Promise<void>;
  onDownloadClosureReport: (serial: string) => Promise<void>;
  onAssistedReset: (serial: string, mode: "SETTINGS_UI" | "RECOVERY_REBOOT") => Promise<void>;
}

export function SanitizationOemScreen({
  slots,
  selectedSlotIndex,
  onSelectSlot,
  onBackToInspection,
  onOpenAttestation,
  onOpenReportsFolder,
  prereqBySerial,
  prereqBusyBySerial,
  prereqNoticeBySerial,
  assistedResetBySerial,
  rebootWatchBySerial,
  closureBySerial,
  busyBySerial,
  liveWatcherBySerial,
  lastBlockReasonsBySerial,
  lastExecStatusBySerial,
  onToggleLiveWatcher,
  onCheckReadiness,
  onOpenSettings,
  onProvisionDeviceOwner,
  onExecuteZeroTouchSanitize,
  onRunLivePostResetVerify,
  onConfirmOobeClosure,
  onDownloadClosureReport,
  onAssistedReset,
}: SanitizationOemScreenProps) {
  const [filter, setFilter] = useState<"all" | "connected" | "action" | "rebooting" | "closed">(
    "all",
  );

  const currentSlot = slots[selectedSlotIndex] ?? slots[0];
  const serial = currentSlot?.serial ?? null;
  const prereq = serial ? prereqBySerial[serial] ?? null : null;
  const prereqBusy = serial ? prereqBusyBySerial[serial] ?? null : null;
  const prereqNotice = serial ? prereqNoticeBySerial[serial] ?? null : null;
  const assistedReset = serial ? assistedResetBySerial[serial] ?? null : null;
  const rebootWatch = serial ? rebootWatchBySerial[serial] ?? null : null;
  const closure = serial ? closureBySerial[serial] ?? null : null;
  const deviceBusy = serial ? busyBySerial[serial] ?? null : null;
  const liveWatcherOn = serial ? Boolean(liveWatcherBySerial[serial]) : false;
  const blockReasons = serial ? lastBlockReasonsBySerial[serial] ?? [] : [];
  const lastExecStatus = serial ? lastExecStatusBySerial[serial] ?? null : null;

  const isBusyForThisDevice = Boolean(deviceBusy || prereqBusy);

  const counts = useMemo(() => {
    const connected = slots.filter((s) => s.serial !== null).length;
    const action = slots.filter((s) => s.serial !== null && s.actionRequired).length;
    const rebooting = slots.filter(
      (s) =>
        s.serial !== null &&
        (s.rebootPhase === "awaiting_disconnect" ||
          s.rebootPhase === "rebooting" ||
          s.rebootPhase === "verifying" ||
          s.rebootPhase === "oobe_prompt"),
    ).length;
    const closed = slots.filter((s) => s.serial !== null && s.hasClosureReport).length;
    return { connected, action, rebooting, closed };
  }, [slots]);

  const filteredSlots = useMemo(() => {
    if (filter === "connected") return slots.filter((s) => s.serial !== null);
    if (filter === "action") return slots.filter((s) => s.serial !== null && s.actionRequired);
    if (filter === "rebooting") {
      return slots.filter(
        (s) =>
          s.serial !== null &&
          (s.rebootPhase === "awaiting_disconnect" ||
            s.rebootPhase === "rebooting" ||
            s.rebootPhase === "verifying" ||
            s.rebootPhase === "oobe_prompt"),
      );
    }
    if (filter === "closed") return slots.filter((s) => s.serial !== null && s.hasClosureReport);
    return slots;
  }, [slots, filter]);

  const needsOperatorAction =
    prereq !== null &&
    !prereq.deviceOwnerActive &&
    (prereq.frpAccountCount > 0 || prereq.secondaryUserCount > 0 || Boolean(prereq.lastDpmError));

  const readyForZeroTouch =
    Boolean(serial) &&
    currentSlot.scanCompleted &&
    currentSlot.appScanCompleted &&
    !isBusyForThisDevice;

  const deviceTitle = [currentSlot?.make, currentSlot?.model].filter(Boolean).join(" ") || "Android Device";

  const slotStatusBadge = useMemo(() => {
    if (!serial) return { label: "EMPTY SLOT", tone: "muted" };
    if (closure?.closurePdfPath || rebootWatch?.phase === "verified") {
      return { label: "VERIFIED & CLOSED", tone: "success" };
    }
    if (
      rebootWatch?.phase === "awaiting_disconnect" ||
      rebootWatch?.phase === "rebooting" ||
      rebootWatch?.phase === "verifying"
    ) {
      return { label: "REBOOTING / VERIFYING", tone: "info" };
    }
    if (rebootWatch?.phase === "oobe_prompt") {
      return { label: "CONFIRM OOBE / RECONNECT", tone: "warn" };
    }
    if (needsOperatorAction) return { label: "OPERATOR ACTION REQUIRED", tone: "warn" };
    if (prereq?.silentWipeReady || prereq?.canAutoProvisionDeviceOwner) {
      return { label: "ZERO-TOUCH READY", tone: "success" };
    }
    if (currentSlot.scanCompleted && currentSlot.appScanCompleted) {
      return { label: "QUALIFIED FOR SANITIZATION", tone: "info" };
    }
    return { label: "SCAN REQUIRED FIRST", tone: "muted" };
  }, [serial, closure, rebootWatch, needsOperatorAction, prereq, currentSlot]);

  return (
    <div className="workspace sanitize-oem-screen">
      <div className="san-screen-head">
        <div>
          <div className="san-title-row">
            <h1 className="page-title">Sanitization &amp; Multi-OEM Control Center</h1>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={onBackToInspection}
              title="Return to Step 4 (Device Scan) to inspect connected devices."
              data-tip="Go back to Step 4: Device Scan."
            >
              &larr; Back to Device Scan
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={onOpenReportsFolder}
            >
              Open Reports Folder
            </button>
          </div>
          <p className="workflow-note">
            Step 5 of 7 — Slot-isolated zero-touch sanitization, Multi-OEM readiness (Android 8–16), live post-reboot verification, and automatic Device Closure Reports. Every action below applies strictly to the selected target slot.
          </p>
        </div>
      </div>

      {/* ---- 50-Slot Selector Strip ---- */}
      <section className="san-slots-overview" aria-label="50-Slot Sanitization Selector">
        <div className="san-slots-filter-row">
          <div className="san-slots-summary">
            <span><strong>{counts.connected}</strong> Connected</span>
            <span className="divider">•</span>
            <span><strong>{counts.action}</strong> Action Required</span>
            <span className="divider">•</span>
            <span><strong>{counts.rebooting}</strong> Post-Reboot</span>
            <span className="divider">•</span>
            <span><strong>{counts.closed}</strong> Closed</span>
          </div>

          <div className="filter-pill-group" role="radiogroup" aria-label="Filter sanitization slots">
            <button
              type="button"
              className={`filter-pill${filter === "all" ? " is-active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All (50)
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "connected" ? " is-active" : ""}`}
              onClick={() => setFilter("connected")}
            >
              Connected ({counts.connected})
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "action" ? " is-active" : ""}`}
              onClick={() => setFilter("action")}
            >
              Action Needed ({counts.action})
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "rebooting" ? " is-active" : ""}`}
              onClick={() => setFilter("rebooting")}
            >
              Rebooting ({counts.rebooting})
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "closed" ? " is-active" : ""}`}
              onClick={() => setFilter("closed")}
            >
              Closed ({counts.closed})
            </button>
          </div>
        </div>

        <div className="slots-chips-grid">
          {filteredSlots.map((slot) => {
            const isSelected = slot.slotNumber === currentSlot?.slotNumber;
            const isAssigned = slot.serial !== null;
            const toneClass = !isAssigned
              ? "is-unassigned"
              : slot.hasClosureReport
                ? "is-completed"
                : slot.actionRequired
                  ? "is-action"
                  : slot.rebootPhase !== "idle"
                    ? "is-rebooting"
                    : "is-pending";
            return (
              <button
                key={slot.label}
                type="button"
                className={`slot-chip ${toneClass}${isSelected ? " is-selected" : ""}`}
                onClick={() => {
                  onSelectSlot(slot.slotNumber - 1);
                  if (slot.serial && !prereqBySerial[slot.serial] && !prereqBusyBySerial[slot.serial]) {
                    void onCheckReadiness(slot.serial);
                  }
                }}
                aria-pressed={isSelected}
                title={
                  isAssigned
                    ? `${slot.label}: ${[slot.make, slot.model].filter(Boolean).join(" ") || "Device"}`
                    : `${slot.label}: Empty slot`
                }
              >
                <span className="slot-chip-label">{slot.label}</span>
                <span className="slot-chip-status">
                  {!isAssigned
                    ? "—"
                    : slot.hasClosureReport
                      ? "✓"
                      : slot.actionRequired
                        ? "!"
                        : slot.rebootPhase !== "idle"
                          ? "↻"
                          : "●"}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ---- Unmistakable Target Device Identity Banner ---- */}
      <section className="san-target-panel" aria-labelledby="san-target-heading">
        <div className="san-target-banner">
          <div className="san-target-id">
            <span className="san-target-kicker">TARGET BENCH SLOT</span>
            <h2 id="san-target-heading" className="san-target-title">
              <span>{currentSlot.label}</span>
              {serial && <span className="san-target-sep">·</span>}
              {serial && <span>{deviceTitle}</span>}
              <span className={`san-pill is-${slotStatusBadge.tone}`}>{slotStatusBadge.label}</span>
            </h2>
            {serial && (
              <div className="san-target-meta">
                <span>Ref: <strong>{currentSlot.opaqueReference ?? "Bound"}</strong></span>
                <span>·</span>
                <span>
                  OS: <strong>{prereq ? `Android ${prereq.androidVersion} (API ${prereq.apiLevel}) · ${prereq.oemSkin}` : "Click Check Readiness"}</strong>
                </span>
                <span>·</span>
                <span>
                  Pre-Scan Gates:{" "}
                  <strong className={currentSlot.scanCompleted && currentSlot.appScanCompleted ? "text-ok" : "text-warn"}>
                    {currentSlot.scanCompleted ? "H/W ✓" : "H/W Pending"} / {currentSlot.appScanCompleted ? "Apps ✓" : "Apps Pending"}
                  </strong>
                </span>
              </div>
            )}
          </div>

          {serial && (
            <div className="san-target-banner-actions">
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                disabled={isBusyForThisDevice}
                onClick={() => void onCheckReadiness(serial)}
              >
                {prereqBusy === "CHECK" ? "Checking..." : "Re-Check Readiness"}
              </button>
            </div>
          )}
        </div>

        {!serial ? (
          <div className="san-empty-slot-notice">
            <h3>No Physical Device Connected in {currentSlot.label}</h3>
            <p>
              Connect an authorized Android phone with USB Debugging enabled, or choose an occupied slot from the 50-slot selector above.
            </p>
          </div>
        ) : (
          <div className="san-panel-body">
            {/* ---- 1. Readiness Matrix ---- */}
            <div className="san-card">
              <div className="san-card-head">
                <div>
                  <h3>
                    1. Multi-OEM Sanitization Readiness ({currentSlot.label})
                    <HelpTip
                      label="About Multi-OEM Readiness"
                      heading="Multi-OEM Sanitization Readiness"
                      explanation="Checks Android OS and manufacturer locks (FRP accounts, OEM Developer switches, cloned users, and Device Owner status) before wiping. You can also clear these ahead of time on Step 3 (Pre-Check)."
                    />
                  </h3>
                  <p className="san-card-sub">
                    Verifies Android OS &amp; OEM security gates required for 100% zero-touch silent cryptographic wipe.
                  </p>
                </div>
                <span className="san-slot-tag">{currentSlot.label}</span>
              </div>

              {prereq ? (
                <div className="san-readiness-grid">
                  <div className="san-metric-box">
                    <span className="card-label">Device &amp; OEM Skin</span>
                    <strong>
                      {prereq.manufacturer} {prereq.model} · Android {prereq.androidVersion} (API {prereq.apiLevel})
                    </strong>
                    <small>{prereq.oemSkin}</small>
                  </div>

                  <div className="san-metric-box">
                    <span className="card-label">Device Owner (Zero-Touch Wipe)</span>
                    <strong className={prereq.deviceOwnerActive ? "text-ok" : prereq.canAutoProvisionDeviceOwner ? "text-info" : "text-warn"}>
                      {prereq.deviceOwnerActive
                        ? "ACTIVE — Silent Wipe Ready"
                        : prereq.canAutoProvisionDeviceOwner
                          ? "ELIGIBLE — Auto-Enrolls on Sanitize"
                          : "NOT ENROLLED (Waiting on Prerequisite)"}
                    </strong>
                    <small>
                      {prereq.agentInstalled
                        ? `Agent v${prereq.agentVersion ?? "3.0.0"} installed`
                        : "Sanitization agent not installed"}
                    </small>
                  </div>

                  <div className="san-metric-box">
                    <span className="card-label">FRP-Protected Accounts (OS Lock)</span>
                    <strong className={prereq.frpAccountCount === 0 ? "text-ok" : "text-warn"}>
                      {prereq.frpAccountCount === 0
                        ? "0 FRP Accounts (Clean)"
                        : `${prereq.frpAccountCount} FRP Account(s): ${prereq.frpAccountProviders.join(", ")}`}
                    </strong>
                    <small>
                      {prereq.frpAccountCount === 0
                        ? "No Google / OEM FRP lock present"
                        : "Android OS requires signing these out first"}
                    </small>
                  </div>

                  <div className="san-metric-box">
                    <span className="card-label">3rd-Party Accounts &amp; Cloned Profiles</span>
                    <strong className={prereq.secondaryUserCount === 0 ? "text-ok" : "text-warn"}>
                      {prereq.secondaryUserCount === 0
                        ? "0 Cloned Users"
                        : `${prereq.secondaryUserCount} Secondary / Cloned Profile(s)`}
                    </strong>
                    <small>
                      {prereq.thirdPartyAccountCount === 0
                        ? "0 third-party app accounts"
                        : `${prereq.thirdPartyAccountCount} app account(s) (${prereq.thirdPartyAccountProviders.join(", ")}) — auto-cleared by CYVRA`}
                    </small>
                  </div>
                </div>
              ) : (
                <div className="san-loading-prompt">
                  <span>Click &ldquo;Re-Check Readiness&rdquo; to inspect {currentSlot.label}&rsquo;s live OEM &amp; account status.</span>
                </div>
              )}

              {/* ---- Operator Action Required (ONLY shown when Android OS / OEM needs user action) ---- */}
              {needsOperatorAction && prereq && (
                <div className="san-action-required-card" role="region" aria-label="Action required from operator">
                  <div className="san-action-required-head">
                    <div>
                      <strong>ACTION REQUIRED FROM OPERATOR ({currentSlot.label})</strong>
                      <p>
                        {prereq.frpAccountCount > 0
                          ? `Android OS enforces Factory Reset Protection (FRP) for ${prereq.frpAccountCount} Google/OEM account(s). Sign out only those FRP account(s) on the phone — CYVRA will automatically clear remaining 3rd-party app accounts, enroll Device Owner, and perform the silent wipe without manual Factory Reset tapping.`
                          : prereq.secondaryUserCount > 0
                            ? `Remove ${prereq.secondaryUserCount} secondary/cloned user profile(s) (Work Profile / Dual Apps) in Android Settings so Device Owner enrollment can succeed.`
                            : `Android Device Policy Manager reported an OEM restriction. Check the OEM Developer toggle below and retry automatic enrollment.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`btn btn-compact ${liveWatcherOn ? "btn-primary" : "btn-secondary"}`}
                      onClick={() => onToggleLiveWatcher(serial)}
                      title="Automatically checks this phone every 2.5 seconds while you sign out Google/OEM accounts, and enrolls Device Owner the instant FRP hits 0."
                      data-tip="Watches the phone every 2.5s while you remove FRP accounts and auto-enrolls Device Owner at 0."
                    >
                      {liveWatcherOn ? "● Live Auto-Watcher ON (2.5s)" : "Start Live Auto-Watcher"}
                    </button>
                  </div>

                  {prereq.lastDpmError && (
                    <div className="san-dpm-detail">
                      <strong>Android DPM Response:</strong> <code>{prereq.lastDpmError}</code>
                    </div>
                  )}

                  <div className="san-action-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      disabled={isBusyForThisDevice}
                      title="Opens Settings -> Accounts directly on this phone so you can sign out Google or OEM FRP accounts."
                      data-tip="Opens the Accounts screen right on this connected phone."
                      onClick={() => void onOpenSettings(serial, "ACCOUNTS")}
                    >
                      {prereqBusy === "SETTINGS_ACCOUNTS" ? "Opening..." : "Open Accounts on Phone"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      disabled={isBusyForThisDevice}
                      title="Opens Developer Options on this phone so you can enable OEM toggles like ColorOS Disable permission monitoring."
                      data-tip="Opens Developer Options directly on this phone."
                      onClick={() => void onOpenSettings(serial, "DEVELOPER")}
                    >
                      {prereqBusy === "SETTINGS_DEVELOPER" ? "Opening..." : "Open Developer Options"}
                    </button>
                    {prereq.secondaryUserCount > 0 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        disabled={isBusyForThisDevice}
                        onClick={() => void onOpenSettings(serial, "USERS")}
                      >
                        Open Multiple Users
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* ---- Recommended OEM Steps ---- */}
              {prereq && prereq.oemGuidance.length > 0 && (
                <div className="san-oem-steps-box">
                  <span className="card-label">Recommended OEM Steps — {prereq.oemSkin}</span>
                  <ul className="san-oem-steps-list">
                    {prereq.oemGuidance.map((line, idx) => (
                      <li key={idx}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {prereqNotice && (
                <div className="band band-note san-notice" role="status">
                  <strong>{currentSlot.label} READINESS UPDATE</strong>
                  <span>{prereqNotice}</span>
                </div>
              )}
            </div>

            {/* ---- 2. Primary Zero-Touch Sanitization Execution ---- */}
            <div className="san-card">
              <div className="san-card-head">
                <div>
                  <h3>
                    2. Zero-Touch Verified Sanitization ({currentSlot.label})
                    <HelpTip
                      label="About Zero-Touch Verified Sanitization"
                      heading="100% Zero-Touch Silent Erasure"
                      explanation="Once Google/OEM FRP accounts are signed out, CYVRA automatically clears remaining third-party app accounts, enrolls Device Owner, destroys encryption keys silently via DevicePolicyManager, and watches the reboot."
                    />
                  </h3>
                  <p className="san-card-sub">
                    Automatically clears non-FRP 3rd-party app accounts, enrolls Device Owner, and executes hardware-backed cryptographic factory wipe — zero manual phone-screen taps when FRP accounts are cleared.
                  </p>
                </div>
                <span className="san-slot-tag">{currentSlot.label}</span>
              </div>

              {!(currentSlot.scanCompleted && currentSlot.appScanCompleted) && (
                <div className="san-gate-warning">
                  Complete both <strong>Hardware Scan</strong> and <strong>Application Inventory</strong> for {currentSlot.label} on the Device Scan page before executing destructive sanitization.
                </div>
              )}

              <div className="san-action-row">
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={!readyForZeroTouch}
                  aria-label={`Execute Zero-Touch Verified Sanitize for ${currentSlot.label}`}
                  title="Starts the zero-touch cryptographic wipe on this phone after confirming both scans are done. Preserves session if a prerequisite is still missing."
                  data-tip="Runs silent cryptographic erasure on this phone (no manual Factory Reset taps when FRP is clear)."
                  onClick={() => void onExecuteZeroTouchSanitize(serial)}
                >
                  {deviceBusy === "SANITIZE_AUTHORIZE"
                    ? `Sanitizing ${currentSlot.label}...`
                    : `Execute Zero-Touch Verified Sanitize (${currentSlot.label})`}
                </button>

                <button
                  type="button"
                  className="btn btn-primary btn-compact"
                  disabled={isBusyForThisDevice || Boolean(prereq?.deviceOwnerActive)}
                  title="Automatically clears remaining 3rd-party app accounts and enrolls the CYVRA agent as Device Owner so silent wipe can execute."
                  data-tip="Enrolls CYVRA as Device Owner over USB once FRP accounts are 0."
                  onClick={() => void onProvisionDeviceOwner(serial)}
                >
                  {prereqBusy === "PROVISION_DO"
                    ? "Enrolling Device Owner..."
                    : prereq?.deviceOwnerActive
                      ? "✓ Device Owner Active"
                      : "Enroll Device Owner (Auto)"}
                </button>
              </div>

              {lastExecStatus && blockReasons.length > 0 && (
                <div className="band band-blocked san-block-box">
                  <strong>SILENT WIPE PAUSED ({lastExecStatus}) — SESSION PRESERVED FOR RETRY</strong>
                  <span>
                    No scan credit was lost and this session remains open. Resolve the prerequisite above and click Execute Zero-Touch Verified Sanitize again.
                  </span>
                  <ul className="san-block-list">
                    {blockReasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* ---- 3. Post-Reboot Verification & Automatic Device Closure Report ---- */}
            <div className="san-card">
              <div className="san-card-head">
                <div>
                  <h3>
                    3. Post-Reboot Verification &amp; Device Closure Report ({currentSlot.label})
                    <HelpTip
                      label="About Post-Reboot Verification"
                      heading="Automated Post-Reboot Verification & Closure PDF"
                      explanation="Watches the phone reboot after wipe. If USB Debugging stays on, CYVRA reads live post-reset counts automatically; if stock Android resets USB Debugging to OFF at Setup Wizard, you can confirm OOBE in one click to seal the Device Closure PDF."
                    />
                  </h3>
                  <p className="san-card-sub">
                    Automatically re-verifies the phone the moment it reconnects after reboot and downloads the signed Device Closure Report PDF.
                  </p>
                </div>
                <span className="san-slot-tag">{currentSlot.label}</span>
              </div>

              {rebootWatch && rebootWatch.phase !== "idle" && (
                <div className={`san-reboot-banner is-${rebootWatch.phase}`} role="status">
                  <strong>
                    {rebootWatch.phase === "awaiting_disconnect" && "WIPE TRIGGERED — WAITING FOR PHONE TO REBOOT"}
                    {rebootWatch.phase === "rebooting" && "PHONE REBOOTING — WATCHING FOR RECONNECTION"}
                    {rebootWatch.phase === "verifying" && "PHONE RECONNECTED — RUNNING LIVE POST-RESET VERIFICATION..."}
                    {rebootWatch.phase === "oobe_prompt" && "PHONE REBOOTED TO SETUP WIZARD (USB DEBUGGING TURNS OFF AFTER FACTORY RESET)"}
                    {rebootWatch.phase === "verified" && "POST-RESET VERIFICATION COMPLETE — DEVICE CLOSURE REPORT SAVED"}
                  </strong>
                  <p>
                    {rebootWatch.statusMessage ??
                      (rebootWatch.phase === "oobe_prompt"
                        ? "Stock Android resets USB Debugging to OFF after a genuine factory reset. Either re-enable USB Debugging for automated ADB telemetry verification, or confirm that the phone reached the fresh Welcome / Setup Wizard (OOBE) screen to generate the Device Closure Report immediately."
                        : "CYVRA is monitoring this device slot automatically.")}
                  </p>
                </div>
              )}

              {closure && (
                <div className="san-closure-summary">
                  <div className="san-readiness-grid">
                    <div className="san-metric-box">
                      <span className="card-label">Verification Verdict</span>
                      <strong className="text-ok">{closure.status}</strong>
                      <small>{closure.verificationMethod}</small>
                    </div>
                    <div className="san-metric-box">
                      <span className="card-label">Post-Reset Accounts &amp; DO</span>
                      <strong>
                        {closure.postAccountCount !== null ? `${closure.postAccountCount} Accounts` : "OOBE Visual"}
                      </strong>
                      <small>
                        {closure.deviceOwnerCleared === true
                          ? "Device Owner Cleared (Verified)"
                          : closure.deviceOwnerCleared === false
                            ? "Device Owner Still Active"
                            : "ADB off on OOBE"}
                      </small>
                    </div>
                    <div className="san-metric-box">
                      <span className="card-label">Residual 3rd-Party Apps</span>
                      <strong>
                        {closure.residualThirdPartyPackages !== null
                          ? `${closure.residualThirdPartyPackages} 3rd-Party / ${closure.residualTotalPackages ?? "?"} Total`
                          : "Not Measured (OOBE)"}
                      </strong>
                      <small>{closure.bootReason ? `Boot: ${closure.bootReason}` : "Bootloader reason N/A"}</small>
                    </div>
                    <div className="san-metric-box">
                      <span className="card-label">Operator Attestation (Optional)</span>
                      <strong>{closure.attestationIncluded ? "Included in Closure" : "Skipped (Optional)"}</strong>
                      <small>{closure.closurePdfFileName ?? "Ready"}</small>
                    </div>
                  </div>

                  {closure.closurePdfPath && (
                    <div className="san-saved-artifact">
                      <div>
                        <strong>Device Closure Report Saved:</strong>{" "}
                        <code>{closure.closurePdfFileName ?? closure.closurePdfPath}</code>
                        {closure.closurePdfSha256 && (
                          <span className="san-sha-pill">SHA-256: {closure.closurePdfSha256.slice(0, 16)}…</span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-compact"
                        onClick={onOpenReportsFolder}
                      >
                        Open Downloads/CYVRA
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="san-action-row">
                <button
                  type="button"
                  className="btn btn-primary btn-compact"
                  disabled={!currentSlot.scanCompleted || isBusyForThisDevice}
                  onClick={() => void onRunLivePostResetVerify(serial)}
                >
                  {deviceBusy === "SANITIZE_VERIFY"
                    ? "Verifying Post-Reset..."
                    : "Run Live Post-Reset Check & Close (ADB)"}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  disabled={!currentSlot.scanCompleted || isBusyForThisDevice}
                  title="Use when stock Android factory reset booted to the fresh Welcome / Setup Wizard screen with USB Debugging turned off"
                  onClick={() => void onConfirmOobeClosure(serial)}
                >
                  Confirm OOBE Welcome Screen &amp; Download Closure Report
                </button>

                {closure?.closurePdfPath && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={isBusyForThisDevice}
                    onClick={() => void onDownloadClosureReport(serial)}
                  >
                    Re-Download Closure Report PDF
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => onOpenAttestation(currentSlot.slotNumber - 1)}
                >
                  Optional: Operator Physical Attestation ({currentSlot.attestationComplete ? "Completed ✓" : "Open"}) &rarr;
                </button>
              </div>
            </div>

            {/* ---- 4. Collapsed Emergency OEM Fallback ---- */}
            <details className="san-emergency-fallback">
              <summary>
                Emergency OEM Fallback — Universal Assisted Reset (Use ONLY if OEM ROM blocks Device Owner)
              </summary>
              <div className="san-fallback-body">
                <p>
                  Only needed if a vendor ROM strictly refuses <code>dpm set-device-owner</code> even after signing out all FRP accounts and enabling Developer security toggles. Opens the phone&rsquo;s native reset UI or Android Hardware Recovery directly.
                </p>
                <div className="san-action-row">
                  <button
                    type="button"
                    className="btn btn-danger btn-compact"
                    disabled={isBusyForThisDevice}
                    onClick={() => void onAssistedReset(serial, "SETTINGS_UI")}
                  >
                    {prereqBusy === "ASSISTED_SETTINGS_UI"
                      ? "Launching Reset UI..."
                      : "Assisted Reset: Launch Reset UI"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-compact"
                    disabled={isBusyForThisDevice}
                    onClick={() => void onAssistedReset(serial, "RECOVERY_REBOOT")}
                  >
                    {prereqBusy === "ASSISTED_RECOVERY_REBOOT"
                      ? "Rebooting to Recovery..."
                      : "Assisted Reset: Reboot to Recovery"}
                  </button>
                </div>

                {assistedReset && assistedReset.nextSteps.length > 0 && (
                  <div className="san-oem-steps-box">
                    <span className="card-label">
                      Assisted Reset Guidance for {currentSlot.label} ({assistedReset.status})
                    </span>
                    <ol className="san-oem-steps-list">
                      {assistedReset.nextSteps.map((stepText, idx) => (
                        <li key={idx}>{stepText}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}
