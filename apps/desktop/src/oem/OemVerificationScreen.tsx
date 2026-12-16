import { useMemo } from "react";
import { HelpTip } from "../ui/HelpTip";
import type { SanitizationSlotSummary } from "../sanitization/SanitizationOemScreen";
import "./OemVerificationScreen.css";

interface OemVerificationScreenProps {
  slots: SanitizationSlotSummary[];
  selectedSlotCode: string;
  operatorId: string;
  onOperatorIdChange: (value: string) => void;
  onSelectSlot: (slotCode: string, serial: string | null) => void;
  verifyAllBusy: boolean;
  onVerifyAllConnected: () => void;
  onCheckPrerequisites: (serial: string) => void;
  onEnrollDeviceOwner: (serial: string) => void;
  onOpenDeviceSettings: (serial: string, target: "ACCOUNTS" | "DEVELOPER_OPTIONS") => void;
  onToggleWatcher: (serial: string) => void;
  onAskAiForDevice: (serial: string, errorHint?: string) => void;
  onProceedToScan: () => void;
  onOpenSetupGuide: () => void;
}

export function OemVerificationScreen({
  slots,
  selectedSlotCode,
  operatorId,
  onOperatorIdChange,
  onSelectSlot,
  verifyAllBusy,
  onVerifyAllConnected,
  onCheckPrerequisites,
  onEnrollDeviceOwner,
  onOpenDeviceSettings,
  onToggleWatcher,
  onAskAiForDevice,
  onProceedToScan,
  onOpenSetupGuide,
}: OemVerificationScreenProps) {
  const activeSlot = useMemo(
    () => slots.find((s) => s.slotCode === selectedSlotCode) ?? slots.find((s) => s.connected) ?? slots[0],
    [slots, selectedSlotCode],
  );

  const connectedSlots = useMemo(() => slots.filter((s) => s.connected && s.serial), [slots]);
  const readyCount = useMemo(
    () => connectedSlots.filter((s) => s.prereq?.silentWipeReady || s.prereq?.deviceOwnerActive).length,
    [connectedSlots],
  );
  const actionNeededCount = useMemo(
    () =>
      connectedSlots.filter(
        (s) =>
          s.prereq &&
          !s.prereq.silentWipeReady &&
          ((s.prereq.frpAccountCount ?? s.prereq.accountCount) > 0 || s.prereq.secondaryUserCount > 0),
      ).length,
    [connectedSlots],
  );
  const cleanEnrollableCount = useMemo(
    () =>
      connectedSlots.filter(
        (s) =>
          s.prereq &&
          !s.prereq.deviceOwnerActive &&
          (s.prereq.frpAccountCount ?? s.prereq.accountCount) === 0 &&
          s.prereq.secondaryUserCount === 0,
      ).length,
    [connectedSlots],
  );

  const prereq = activeSlot?.prereq ?? null;
  const serial = activeSlot?.serial ?? null;
  const frpCount = prereq ? (prereq.frpAccountCount ?? prereq.accountCount) : 0;
  const thirdPartyCount = prereq ? (prereq.thirdPartyAccountCount ?? 0) : 0;

  return (
    <section className="oem-precheck-shell" aria-label="OEM Verification and 50-Device Pre-Check">
      {/* HEADER + PERSISTENT OPERATOR ID BAR */}
      <div className="oem-top-bar">
        <div>
          <span className="oem-kicker">STEP 2 OF 6 · 50-DEVICE MULTI-OS PRE-FLIGHT GATE (BEFORE SCANNING)</span>
          <h2>
            OEM Verification &amp; Readiness Pre-Check
            <HelpTip
              label="About OEM Verification"
              heading="Why Pre-Check Comes Before Device Scan"
              explanation="Up to 50 connected phones can run 50 different Android skins and versions. Checking USB debugging, FRP accounts, OEM switches, and Device Owner readiness here ensures zero wasted licence credits and smooth zero-touch wiping later."
            />
          </h2>
          <p className="oem-sub">
            Verify every plugged-in brand &amp; Android OS version in parallel before running Inspection or Erasure.
          </p>
        </div>

        <div className="oem-top-controls">
          <label
            className="oem-operator-box"
            title="Enter your Technician Name or Employee ID once. CYVRA stamps this Operator ID automatically onto every Hardware, App, Sanitization, Closure, and Attestation PDF."
            data-tip="Saved automatically for this session and stamped onto every PDF report instead of 'unspecified-operator'."
            data-tip-pos="bottom"
          >
            <span>Technician / Operator ID</span>
            <input
              type="text"
              value={operatorId}
              onChange={(e) => onOperatorIdChange(e.target.value)}
              placeholder="e.g., TECH-01 / Rajesh K."
              aria-label="Technician Operator ID"
            />
          </label>

          <button
            type="button"
            className="oem-verify-all-btn"
            disabled={verifyAllBusy || connectedSlots.length === 0}
            onClick={onVerifyAllConnected}
            title="Inspect OEM skin, Android OS version, FRP accounts, cloned profiles, and ML playbook readiness for every connected phone in parallel."
            data-tip="Checks all plugged-in phones simultaneously without consuming any licence credits."
            data-tip-pos="bottom"
          >
            {verifyAllBusy
              ? "Verifying Connected Phones…"
              : `Verify All Connected (${connectedSlots.length})`}
          </button>

          <button
            type="button"
            className="oem-proceed-btn"
            onClick={onProceedToScan}
            title="Move to Step 3 (Device Scan) to run parallel Hardware & Application Scans."
            data-tip="Proceed to Device Scan (Step 3) once your connected devices are verified."
            data-tip-pos="bottom"
          >
            Next: Device Scan →
          </button>
        </div>
      </div>

      {/* BENCH SUMMARY KPIS */}
      <div className="oem-kpi-strip">
        <div
          className="oem-kpi-card"
          title="Total Android phones currently detected and authorized over USB across all 50 bench slots."
          data-tip="Phones currently authorized over USB and ready for OEM verification."
        >
          <span className="oem-kpi-label">CONNECTED PHONES</span>
          <strong className="oem-kpi-num">{connectedSlots.length}</strong>
        </div>
        <div
          className="oem-kpi-card oem-kpi-green"
          title="Phones that already have Device Owner active and are 100% ready for zero-touch silent wipe."
          data-tip="Zero-touch wipe ready immediately after Device Scan."
        >
          <span className="oem-kpi-label">ZERO-TOUCH READY</span>
          <strong className="oem-kpi-num">{readyCount}</strong>
        </div>
        <div
          className="oem-kpi-card oem-kpi-blue"
          title="Phones with 0 FRP accounts and 0 cloned users — ready for 1-click automatic Device Owner enrollment."
          data-tip="Clean phones ready for automatic Device Owner enrollment."
        >
          <span className="oem-kpi-label">CLEAN (AUTO-ENROLLABLE)</span>
          <strong className="oem-kpi-num">{cleanEnrollableCount}</strong>
        </div>
        <div
          className="oem-kpi-card oem-kpi-amber"
          title="Phones that still have Google/OEM FRP accounts or cloned profiles requiring sign-out before zero-touch wipe."
          data-tip="Devices needing Google/OEM FRP sign-out or an OEM switch before silent wipe."
        >
          <span className="oem-kpi-label">ACTION NEEDED (FRP / OEM)</span>
          <strong className="oem-kpi-num">{actionNeededCount}</strong>
        </div>
      </div>

      {/* 50-SLOT COMPACT VISUAL RACK SELECTOR */}
      <div className="oem-rack-card">
        <div className="oem-rack-head">
          <h3>
            50-Slot Multi-OS Bench Selector
            <HelpTip
              label="About 50-Slot Bench Selector"
              heading="50 Different Phones, 50 Independent States"
              explanation="Click any connected bench slot below to inspect its exact Android version, OEM skin, ML playbook match, and prerequisite status independently — zero cross-device bleed."
            />
          </h3>
          <span className="oem-rack-legend">
            <span className="oem-dot oem-dot-green" /> Ready · <span className="oem-dot oem-dot-amber" /> Action Needed ·{" "}
            <span className="oem-dot oem-dot-blue" /> Connected / Unchecked · <span className="oem-dot oem-dot-gray" /> Empty
          </span>
        </div>

        <div className="oem-slot-grid" role="list">
          {slots.map((slot) => {
            const isSelected = activeSlot?.slotCode === slot.slotCode;
            const slotFrp = slot.prereq ? (slot.prereq.frpAccountCount ?? slot.prereq.accountCount) : 0;
            const stateClass = !slot.connected
              ? "is-empty"
              : slot.prereq?.silentWipeReady || slot.prereq?.deviceOwnerActive
                ? "is-ready"
                : slot.prereq && (slotFrp > 0 || slot.prereq.secondaryUserCount > 0)
                  ? "is-action"
                  : "is-connected";
            const statusText = !slot.connected
              ? "Empty"
              : slot.prereqBusy
                ? "Checking…"
                : slot.prereq?.silentWipeReady
                  ? "✓ Ready"
                  : slot.prereq
                    ? slotFrp > 0
                      ? `! ${slotFrp} FRP`
                      : slot.prereq.secondaryUserCount > 0
                        ? `! ${slot.prereq.secondaryUserCount} Cloned`
                        : "Clean"
                    : "Tap to check";

            return (
              <button
                key={slot.slotCode}
                type="button"
                role="listitem"
                disabled={!slot.connected}
                className={`oem-slot-tile ${stateClass} ${isSelected ? "is-selected" : ""}`}
                onClick={() => onSelectSlot(slot.slotCode, slot.serial)}
                title={
                  slot.connected
                    ? `${slot.slotCode} (${slot.makeModel}) — ${statusText}. Click to view OEM skin, ML strategy, and prerequisites.`
                    : `${slot.slotCode} — No phone connected to this slot.`
                }
              >
                <span className="oem-slot-code">{slot.slotCode}</span>
                <span className="oem-slot-model">{slot.connected ? slot.makeModel : "—"}</span>
                <span className="oem-slot-state">{statusText}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SELECTED SLOT DETAILED OEM & ML INTELLIGENCE INSPECTOR */}
      {activeSlot && activeSlot.connected && serial ? (
        <div className="oem-detail-card">
          <div className="oem-detail-banner">
            <div>
              <span className="oem-banner-kicker">SELECTED BENCH SLOT</span>
              <h3>
                {activeSlot.slotCode} · {activeSlot.makeModel}
                <span
                  className={`oem-pill ${
                    prereq?.silentWipeReady
                      ? "oem-pill-green"
                      : prereq && (frpCount > 0 || prereq.secondaryUserCount > 0)
                        ? "oem-pill-amber"
                        : "oem-pill-blue"
                  }`}
                >
                  {prereq?.silentWipeReady
                    ? "ZERO-TOUCH READY"
                    : prereq && frpCount > 0
                      ? `${frpCount} FRP ACCOUNT(S) TO SIGN OUT`
                      : prereq && prereq.secondaryUserCount > 0
                        ? `${prereq.secondaryUserCount} CLONED PROFILE(S)`
                        : prereq
                          ? "CLEAN — READY TO AUTO-ENROLL"
                          : "NOT YET VERIFIED"}
                </span>
              </h3>
              <p className="oem-banner-meta">
                Ref: <strong>{activeSlot.opaqueRef}</strong> · OS:{" "}
                <strong>
                  {prereq
                    ? `Android ${prereq.androidVersion} (API ${prereq.apiLevel}) · ${prereq.oemSkin}`
                    : "Click Re-Check Readiness to fingerprint OS & OEM skin"}
                </strong>
              </p>
            </div>

            <div className="oem-banner-actions">
              <button
                type="button"
                className="oem-btn-light"
                disabled={activeSlot.prereqBusy}
                onClick={() => onCheckPrerequisites(serial)}
                title="Run an immediate live check of Android version, OEM skin, accounts, cloned profiles, and Device Owner enrollment on this phone."
                data-tip="Instantly refreshes accounts, OEM security status, and ML playbook prediction for this phone."
                data-tip-pos="bottom"
              >
                {activeSlot.prereqBusy ? "Checking…" : "Re-Check Readiness"}
              </button>
              <button
                type="button"
                className={`oem-btn-watcher ${activeSlot.watcherActive ? "is-on" : ""}`}
                onClick={() => onToggleWatcher(serial)}
                title="Automatically checks this phone every 2.5 seconds while you sign out Google/OEM accounts, and auto-enrolls Device Owner the instant FRP reaches 0."
                data-tip="Polls every 2.5s while you sign out FRP accounts and enrolls Device Owner automatically at 0."
                data-tip-pos="bottom"
              >
                {activeSlot.watcherActive ? "● Live Auto-Watcher ON (2.5s)" : "Start Live Auto-Watcher"}
              </button>
              <button
                type="button"
                className="oem-btn-ai"
                onClick={() => onAskAiForDevice(serial, prereq?.lastDpmError ?? prereq?.blockers?.[0])}
                title="Open CYVRA AI Copilot pre-loaded with this phone's exact OEM skin, Android version, and latest diagnostic status."
                data-tip="Ask CYVRA AI for tailored step-by-step help and one-click safe fixes for this exact phone."
                data-tip-pos="bottom"
              >
                Ask CYVRA AI
              </button>
            </div>
          </div>

          {activeSlot.prereqNotice && <div className="oem-notice">{activeSlot.prereqNotice}</div>}

          {/* ML INTELLIGENCE MATCH BANNER */}
          {prereq && (
            <div className="oem-ml-banner">
              <div>
                <span className="oem-ml-tag">ADAPTIVE ML PLAYBOOK MATCH</span>
                <strong>
                  {prereq.oemFamilyDisplay ?? prereq.oemSkin} · {prereq.mlStrategyTitle ?? "Multi-OEM Zero-Touch Strategy"}
                </strong>
                <p>
                  {prereq.mlRationale ??
                    "CYVRA Adaptive Intelligence automatically matched this OS family and selected the optimal enrollment and erasure strategy."}
                </p>
              </div>
              <div className="oem-ml-score" title="Predicted success confidence from CYVRA's on-device ML similarity & fleet playbook model.">
                <span>ML CONFIDENCE</span>
                <strong>{prereq.mlConfidencePercent ?? 94}%</strong>
              </div>
            </div>
          )}

          {/* 4-CARD READINESS MATRIX */}
          {prereq ? (
            <>
              <div className="oem-matrix-grid">
                <div className="oem-matrix-card">
                  <span>1. DEVICE &amp; OEM OS</span>
                  <strong>
                    {prereq.manufacturer} {prereq.model}
                  </strong>
                  <small>
                    Android {prereq.androidVersion} (API {prereq.apiLevel}) · {prereq.oemSkin}
                  </small>
                </div>

                <div className="oem-matrix-card">
                  <span>2. ZERO-TOUCH ENROLLMENT</span>
                  <strong className={prereq.deviceOwnerActive ? "text-green" : "text-amber"}>
                    {prereq.deviceOwnerActive ? "ENROLLED (Active)" : "NOT YET ENROLLED"}
                  </strong>
                  <small>
                    {prereq.agentInstalled
                      ? `CYVRA Agent v${prereq.agentVersion ?? "3.0.0"} installed`
                      : "Agent auto-deploys during enrollment"}
                  </small>
                </div>

                <div className="oem-matrix-card">
                  <span>3. FRP OWNER ACCOUNTS (OS LOCK)</span>
                  <strong className={frpCount === 0 ? "text-green" : "text-amber"}>
                    {frpCount === 0
                      ? "0 FRP Accounts (Clean)"
                      : `${frpCount} FRP Account(s): ${(prereq.frpAccountProviders ?? prereq.accountProviders).join(", ")}`}
                  </strong>
                  <small>
                    {frpCount === 0
                      ? "Android anti-theft FRP lock is clear"
                      : `Menu: ${prereq.accountsMenuPath ?? "Settings → Accounts"}`}
                  </small>
                </div>

                <div className="oem-matrix-card">
                  <span>4. 3RD-PARTY APPS &amp; CLONED PROFILES</span>
                  <strong className={prereq.secondaryUserCount === 0 ? "text-green" : "text-amber"}>
                    {prereq.secondaryUserCount === 0
                      ? "0 Cloned Users"
                      : `${prereq.secondaryUserCount} Cloned / Work Profile(s)`}
                  </strong>
                  <small>
                    {thirdPartyCount > 0
                      ? `${thirdPartyCount} app account(s) (${(prereq.thirdPartyAccountProviders ?? []).join(", ")}) — auto-cleared by CYVRA`
                      : "No residual app accounts blocking enrollment"}
                  </small>
                </div>
              </div>

              {/* ACTION BAR FOR THIS SLOT */}
              <div className="oem-action-panel">
                <div className="oem-action-copy">
                  <strong>
                    {prereq.silentWipeReady
                      ? `✓ ${activeSlot.slotCode} passed all OEM prerequisites — ready for Device Scan & Zero-Touch Wipe.`
                      : frpCount > 0
                        ? `Operator Action Needed on ${activeSlot.slotCode}: Sign out ${frpCount} Google/OEM FRP account(s)`
                        : `Ready to Enroll ${activeSlot.slotCode}: Click 'Enroll Device Owner (Auto)' below`}
                  </strong>
                  <p>
                    {prereq.oemToggleInstruction ??
                      "Ensure USB Debugging is ON and any OEM permission monitoring toggle is enabled."}
                  </p>
                </div>

                <div className="oem-action-buttons">
                  <button
                    type="button"
                    className="oem-act-btn"
                    onClick={() => onOpenDeviceSettings(serial, "ACCOUNTS")}
                    title="Automatically opens the Accounts screen on this exact phone so you can sign out Google or OEM FRP accounts."
                    data-tip="Opens Settings → Accounts directly on the connected phone."
                  >
                    Open Accounts on Phone
                  </button>
                  <button
                    type="button"
                    className="oem-act-btn"
                    onClick={() => onOpenDeviceSettings(serial, "DEVELOPER_OPTIONS")}
                    title="Automatically opens Developer Options on this phone so you can toggle OEM USB security settings (such as ColorOS Disable permission monitoring)."
                    data-tip="Opens Developer Options directly on this phone."
                  >
                    Open Developer Options
                  </button>
                  <button
                    type="button"
                    className="oem-act-btn oem-act-primary"
                    disabled={activeSlot.prereqBusy || prereq.deviceOwnerActive || frpCount > 0 || prereq.secondaryUserCount > 0}
                    onClick={() => onEnrollDeviceOwner(serial)}
                    title="Automatically clears remaining 3rd-party app accounts and enrolls CYVRA as Device Owner for silent zero-touch erasure."
                    data-tip="Auto-clears non-FRP app accounts and enrolls Device Owner for silent wiping."
                  >
                    {prereq.deviceOwnerActive ? "✓ Device Owner Enrolled" : "Enroll Device Owner (Auto)"}
                  </button>
                  <button
                    type="button"
                    className="oem-act-btn"
                    onClick={onOpenSetupGuide}
                    title="Jump to Step 1 (Setup Guide) for brand-specific photos/menu instructions and troubleshooting."
                    data-tip="View detailed What/Where/How/Why instructions for this phone brand."
                  >
                    View OEM Guide
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="oem-empty-detail">
              <p>
                Click <strong>Re-Check Readiness</strong> above (or <strong>Verify All Connected</strong> at the top) to
                run CYVRA&apos;s multi-OEM fingerprint, account check, and ML playbook matcher on{" "}
                <strong>{activeSlot.slotCode}</strong>.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="oem-empty-detail">
          <p>
            No Android phone is connected right now. Plug in 1 to 50 Android phones with <strong>USB Debugging ON</strong>{" "}
            — or review the <strong>Setup Guide</strong> (Step 1) if you need help enabling USB Debugging on OPPO,
            Samsung, Xiaomi, or Vivo.
          </p>
        </div>
      )}
    </section>
  );
}
