import { useState, useMemo } from "react";
import { HelpTip } from "../ui/HelpTip";
import "./OperatorAttestationScreen.css";

export interface AttestationSlotItem {
  slotNumber: number;
  label: string; // e.g. "CYVRA.01"
  serial: string | null;
  make: string | null;
  model: string | null;
  checklistComplete: boolean;
  checklistAnswered: number;
  checklistExpected: number;
  checklistRecordedAt?: string | null;
  attestationPdfPath?: string | null;
  attestationPdfFileName?: string | null;
  attestationPdfSha256?: string | null;
}

export interface ChecklistCheck {
  id: string;
  title: string;
  category?: string;
  priority?: string;
  description?: string;
}

export interface OperatorAttestationScreenProps {
  slots: AttestationSlotItem[];
  selectedSlotIndex: number;
  onSelectSlot: (index: number) => void;
  activeOperatorId: string;
  onOpenOperatorModal: () => void;
  onRecordAttestation: (
    serial: string,
    answers: Record<string, string>,
    notes?: Record<string, string>,
  ) => Promise<void>;
  onDownloadAttestationPdf?: (serial: string) => Promise<void>;
  onOpenReportsFolder?: () => void;
  onBackToInspection?: () => void;
  checklistCatalogue: ChecklistCheck[];
  checklistOutcomes: string[];
  slotAnswers: Record<string, Record<string, string>>; // slotLabel -> { checkId: outcome }
  slotNotes?: Record<string, Record<string, string>>; // slotLabel -> { checkId: note }
  onUpdateAnswer: (slotLabel: string, checkId: string, outcome: string) => void;
  onUpdateNote?: (slotLabel: string, checkId: string, note: string) => void;
  busy: boolean;
  exportingPdf?: boolean;
  loadingChecklist?: boolean;
  error: string | null;
}

function cleanScopeText(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw
    .replace(/\s*Workbook boundary:.*$/i, "")
    .trim() || undefined;
}

const DEFAULT_CHECKS: ChecklistCheck[] = [
  { id: "PHY-001", priority: "P1", category: "Physical Casing", title: "Enclosure and Chassis Integrity", description: "Enclosure free of cracks, structural bends, punctures, or unauthorized opening." },
  { id: "PHY-002", priority: "P1", category: "Display & Glass", title: "Screen Surface and Touch Assembly", description: "Front glass free of spider cracks, delamination, deep scoring, or lifting." },
  { id: "PHY-003", priority: "P1", category: "Battery Safety", title: "Battery Enclosure and Swelling Check", description: "No swelling, bulging, heat discoloration, sweet odor, or frame separation." },
  { id: "PHY-004", priority: "P1", category: "Port & Connector", title: "USB Connector & Charging Pins", description: "USB port pins intact, free of debris, corrosion, burn marks, or mechanical looseness." },
  { id: "PHY-005", priority: "P1", category: "Camera & Optics", title: "Lens Integrity & Optical Covers", description: "Front and rear camera glass free of cracks, clouding, condensation, or obstruction." },
  { id: "PHY-006", priority: "P1", category: "Tamper Evidence", title: "Hardware Tamper-Evident Seals", description: "Factory warranty stickers, screws, and internal liquid ingress indicators (LDI) uncompromised." },
];

const DEFAULT_OUTCOMES = ["PASS", "DEFECT_OBSERVED", "NOT_APPLICABLE", "NOT_PERFORMED"];

export function OperatorAttestationScreen({
  slots,
  selectedSlotIndex,
  onSelectSlot,
  activeOperatorId,
  onOpenOperatorModal,
  onRecordAttestation,
  onDownloadAttestationPdf,
  onOpenReportsFolder,
  onBackToInspection,
  checklistCatalogue,
  checklistOutcomes,
  slotAnswers,
  slotNotes = {},
  onUpdateAnswer,
  onUpdateNote,
  busy,
  exportingPdf = false,
  loadingChecklist = false,
  error,
}: OperatorAttestationScreenProps) {
  const [filter, setFilter] = useState<"all" | "assigned" | "unassigned">("all");
  const [localNotes, setLocalNotes] = useState<Record<string, Record<string, string>>>({});
  const [declarationAccepted, setDeclarationAccepted] = useState(true);

  const effectiveChecks = useMemo(() => {
    return checklistCatalogue && checklistCatalogue.length > 0 ? checklistCatalogue : DEFAULT_CHECKS;
  }, [checklistCatalogue]);

  const effectiveOutcomes = useMemo(() => {
    return checklistOutcomes && checklistOutcomes.length > 0 ? checklistOutcomes : DEFAULT_OUTCOMES;
  }, [checklistOutcomes]);

  const currentSlot = slots[selectedSlotIndex] ?? slots[0];
  const slotLabel = currentSlot?.label ?? "CYVRA.01";
  const currentAnswers = slotAnswers[slotLabel] ?? {};
  const currentNotes = useMemo(
    () => ({ ...(localNotes[slotLabel] ?? {}), ...(slotNotes[slotLabel] ?? {}) }),
    [localNotes, slotNotes, slotLabel],
  );

  const filteredSlots = useMemo(() => {
    if (filter === "assigned") return slots.filter((s) => s.serial !== null);
    if (filter === "unassigned") return slots.filter((s) => s.serial === null);
    return slots;
  }, [slots, filter]);

  const assignedCount = useMemo(() => slots.filter((s) => s.serial !== null).length, [slots]);
  const completedCount = useMemo(
    () => slots.filter((s) => s.serial !== null && s.checklistComplete).length,
    [slots],
  );

  const summary = useMemo(() => {
    let passed = 0;
    let failed = 0;
    let notPerformed = 0;
    let notApplicable = 0;
    for (const c of effectiveChecks) {
      const v = currentAnswers[c.id];
      if (v === "PASS" || v === "PASSED") passed++;
      else if (v === "DEFECT_OBSERVED" || v === "FAILED") failed++;
      else if (v === "NOT_PERFORMED") notPerformed++;
      else if (v === "NOT_APPLICABLE" || v === "UNRESOLVED") notApplicable++;
    }
    const answered = passed + failed + notPerformed + notApplicable;
    return {
      passed,
      failed,
      notPerformed,
      notApplicable,
      answered,
      remaining: effectiveChecks.length - answered,
    };
  }, [effectiveChecks, currentAnswers]);

  const allAnswered = Boolean(currentSlot?.serial) && effectiveChecks.length > 0 && summary.remaining === 0;

  const handleSelectOutcome = (checkId: string, outcome: string) => {
    if (!currentSlot || !currentSlot.serial) return;
    onUpdateAnswer(slotLabel, checkId, outcome);
  };

  const handleNoteChange = (checkId: string, note: string) => {
    if (!currentSlot || !currentSlot.serial) return;
    setLocalNotes((prev) => ({
      ...prev,
      [slotLabel]: { ...(prev[slotLabel] ?? {}), [checkId]: note },
    }));
    onUpdateNote?.(slotLabel, checkId, note);
  };

  const handleMarkRemainingPassed = () => {
    if (!currentSlot || !currentSlot.serial) return;
    const passOutcome = effectiveOutcomes.includes("PASS") ? "PASS" : "PASSED";
    for (const check of effectiveChecks) {
      if (!currentAnswers[check.id]) {
        onUpdateAnswer(slotLabel, check.id, passOutcome);
      }
    }
  };

  const handleRecord = async () => {
    if (!currentSlot || !currentSlot.serial || !allAnswered || busy || !declarationAccepted) return;
    await onRecordAttestation(currentSlot.serial, currentAnswers, currentNotes);
  };

  return (
    <div className="workspace attestation-screen">
      <div className="attestation-head">
        <div>
          <div className="attestation-title-row">
            <h1 className="page-title">
              Operator Physical Attestation
              <HelpTip
                label="About Physical Check"
                heading="Optional Physical Grading & Stamped PDF"
                explanation="Records physical checks that software cannot see (screen cracks, speaker distortion, battery swelling, charging port looseness). Completely optional — never blocks a device from finishing erasure or Closure PDF."
              />
            </h1>
            <span
              className="badge badge-optional"
              title="Optional step: devices still reach Completed and generate Device Closure Reports even if you skip this page."
              data-tip="Optional workflow — skipping this never blocks Sanitization or Device Closure Reports."
            >
              Optional Workflow
            </span>
            {onBackToInspection && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={onBackToInspection}
                title="Return to Step 3 (Device Scan) to inspect connected devices."
                data-tip="Go back to Device Scan (Step 3)."
              >
                &larr; Back to Device Scan
              </button>
            )}
          </div>
          <p className="workflow-note">
            Optional human physical inspection for bench slots CYVRA.01–CYVRA.50. Devices can complete sanitization and Device Closure Reports with or without attestation. Recording an attestation generates a <strong>separate standalone PDF report with an Official OPERATOR ATTESTED Seal Stamp</strong>.
          </p>
        </div>

        <div className="operator-identity-badge">
          <span className="card-label">Active Technician</span>
          <div className="operator-identity-row">
            <strong className={activeOperatorId ? "operator-name" : "operator-missing"}>
              {activeOperatorId ? activeOperatorId : "Unspecified Operator"}
            </strong>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={onOpenOperatorModal}
              title="Change or set the technician identity authoring this attestation"
            >
              {activeOperatorId ? "Switch" : "Set Operator"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="band band-bridge" role="alert">
          <strong>ATTESTATION NOTICE</strong>
          <span>{error}</span>
        </div>
      )}

      {/* ---- 50-Slot Overview & Selector Bar ---- */}
      <section className="attestation-slots-overview" aria-label="50-Slot Bench Overview">
        <div className="slots-filter-row">
          <div className="slots-summary-stats">
            <span><strong>{assignedCount}</strong> of 50 slots connected</span>
            <span className="divider">•</span>
            <span><strong>{completedCount}</strong> attested</span>
          </div>

          <div className="filter-pill-group" role="radiogroup" aria-label="Filter Slots">
            <button
              type="button"
              className={`filter-pill${filter === "all" ? " is-active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All (50)
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "assigned" ? " is-active" : ""}`}
              onClick={() => setFilter("assigned")}
            >
              Connected ({assignedCount})
            </button>
            <button
              type="button"
              className={`filter-pill${filter === "unassigned" ? " is-active" : ""}`}
              onClick={() => setFilter("unassigned")}
            >
              Unassigned ({50 - assignedCount})
            </button>
          </div>
        </div>

        <div className="slots-chips-grid">
          {filteredSlots.map((slot) => {
            const isSelected = slot.slotNumber === currentSlot?.slotNumber;
            const isAssigned = slot.serial !== null;
            const isComplete = slot.checklistComplete;
            const statusClass = !isAssigned
              ? "is-unassigned"
              : isComplete
                ? "is-completed"
                : "is-pending";

            return (
              <button
                key={slot.label}
                type="button"
                className={`slot-chip ${statusClass}${isSelected ? " is-selected" : ""}`}
                onClick={() => onSelectSlot(slot.slotNumber - 1)}
                title={
                  isAssigned
                    ? `${slot.label}: ${[slot.make, slot.model].filter(Boolean).join(" ") || slot.serial} (${isComplete ? "Attestation Sealed" : "Optional — Not Attested"})`
                    : `${slot.label}: Unassigned (No device connected)`
                }
                aria-pressed={isSelected}
              >
                <span className="slot-chip-label">{slot.label}</span>
                <span className="slot-chip-status">
                  {!isAssigned ? "—" : isComplete ? "✓" : "●"}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ---- Active Slot Attestation Form ---- */}
      <section className="attestation-panel" aria-labelledby="active-slot-heading">
        <div className="attestation-panel-header">
          <div>
            <span className="card-label">Selected Bench Slot</span>
            <h2 id="active-slot-heading" className="active-slot-title">
              {currentSlot.label}
              {currentSlot.serial ? (
                <span className="badge badge-success">Hardware Bound</span>
              ) : (
                <span className="badge badge-muted">Unassigned</span>
              )}
              {currentSlot.checklistComplete && (
                <span className="badge badge-stamped">✓ ATTESTED STAMP ISSUED</span>
              )}
            </h2>
          </div>

          <div className="slot-meta-strip">
            <div className="meta-item">
              <span className="meta-label">Target Device:</span>
              <strong className="meta-value">
                {currentSlot.model
                  ? `${currentSlot.make ? `${currentSlot.make} ` : ""}${currentSlot.model}`
                  : currentSlot.serial
                    ? "Connected Android Device"
                    : "None"}
              </strong>
            </div>
            <div className="meta-item">
              <span className="meta-label">Checklist Progress:</span>
              <strong className="meta-value">
                {currentSlot.serial
                  ? `${summary.answered} of ${effectiveChecks.length} Answered`
                  : "N/A (Slot Unassigned)"}
              </strong>
            </div>
          </div>
        </div>

        {!currentSlot.serial ? (
          <div className="attestation-unassigned-notice">
            <div className="notice-icon" aria-hidden="true">🔒</div>
            <div className="notice-body">
              <h3>No Physical Device Established</h3>
              <p>
                Slot <strong>{currentSlot.label}</strong> has no physical device bound to it over USB/ADB.
                Connect an authorized device to establish physical hardware identity before recording an optional operator attestation.
              </p>
              <p className="subtle">
                Physical observations cannot be manufactured for an empty slot.
              </p>
            </div>
          </div>
        ) : (
          <div className="attestation-content">
            {/* ---- Official Visual ATTESTED Stamp + Separate Stamped PDF Download Card ---- */}
            {currentSlot.checklistComplete && (
              <div className="attestation-seal-card">
                <div className={`official-stamp-preview${summary.failed > 0 ? " is-amber" : " is-emerald"}`}>
                  <span className="stamp-ribbon">OFFICIAL CYVRA ATTESTATION SEAL</span>
                  <strong className="stamp-headline">
                    {summary.failed > 0 ? "ATTESTED · DEFECTS NOTED" : "✓ OPERATOR ATTESTED"}
                  </strong>
                  <div className="stamp-meta">
                    <span>SCORE: {summary.passed} PASS / {summary.failed} FAIL ({effectiveChecks.length})</span>
                    <span>BY: {activeOperatorId || "OPERATOR"}</span>
                    {currentSlot.checklistRecordedAt && (
                      <span>UTC: {currentSlot.checklistRecordedAt.slice(0, 19)}Z</span>
                    )}
                  </div>
                </div>

                <div className="seal-download-info">
                  <h3>Standalone Attested PDF Report Ready ({currentSlot.label})</h3>
                  <p>
                    Physical inspection observations and technician notes have been cryptographically bound to this session and stamped with the Official CYVRA Operator Attestation Seal.
                  </p>
                  {currentSlot.attestationPdfFileName && (
                    <div className="seal-file-meta">
                      <code>{currentSlot.attestationPdfFileName}</code>
                      {currentSlot.attestationPdfSha256 && (
                        <span className="seal-sha">SHA-256: {currentSlot.attestationPdfSha256.slice(0, 16)}…</span>
                      )}
                    </div>
                  )}
                  <div className="seal-actions">
                    {onDownloadAttestationPdf && (
                      <button
                        type="button"
                        className="btn btn-primary btn-compact"
                        disabled={exportingPdf || busy}
                        onClick={() => void onDownloadAttestationPdf(currentSlot.serial!)}
                      >
                        {exportingPdf ? "Generating Stamped PDF..." : "Download Attested PDF Report"}
                      </button>
                    )}
                    {onOpenReportsFolder && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={onOpenReportsFolder}
                      >
                        Open Downloads/CYVRA
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ---- Physical Condition Summary Counters & Quick Helper ---- */}
            <div className="attestation-summary-bar">
              <div className="attestation-counters">
                <span className="att-counter is-pass">Pass: <strong>{summary.passed}</strong></span>
                <span className="att-counter is-fail">Defect: <strong>{summary.failed}</strong></span>
                <span className="att-counter is-neutral">N/A: <strong>{summary.notApplicable}</strong></span>
                <span className="att-counter is-neutral">N/P: <strong>{summary.notPerformed}</strong></span>
                <span className="att-counter is-remaining">Remaining: <strong>{summary.remaining}</strong></span>
              </div>
              {summary.remaining > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleMarkRemainingPassed}
                  title="Pre-fill unanswered checks as PASSED for rapid bench verification (review every row before sealing)"
                >
                  Mark All Remaining Passed ({summary.remaining})
                </button>
              )}
            </div>

            <div className="checks-table-container">
              {loadingChecklist && (
                <div className="checklist-loading-bar" role="status">
                  Loading ratified 14-point physical inspection checklist from workstation engine...
                </div>
              )}
              <table className="checks-table">
                <thead>
                  <tr>
                    <th className="col-check-id">Check ID</th>
                    <th className="col-check-info">Physical Inspection Criterion &amp; Defect Notes</th>
                    <th className="col-check-actions">Technician Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {effectiveChecks.map((check) => {
                    const selectedOutcome = currentAnswers[check.id];
                    const scopeText = cleanScopeText(check.description);
                    const noteValue = currentNotes[check.id] ?? "";

                    return (
                      <tr key={check.id} className={selectedOutcome ? "is-answered" : "is-unanswered"}>
                        <td className="col-check-id">
                          <span className="check-id-badge">{check.id}</span>
                          {check.priority && (
                            <span
                              className={`check-priority-badge ${
                                check.priority === "P0" ? "is-p0" : "is-p1"
                              }`}
                            >
                              {check.priority}
                            </span>
                          )}
                        </td>
                        <td className="col-check-info">
                          <span className="check-category">{check.category ?? "Hardware Integrity"}</span>
                          <strong className="check-title">{check.title}</strong>
                          {scopeText && <p className="check-desc">{scopeText}</p>}
                          <input
                            type="text"
                            className="check-note-input"
                            placeholder="Optional technician observation / defect note (printed in stamped PDF)..."
                            value={noteValue}
                            maxLength={200}
                            aria-label={`Observation note for ${check.id}`}
                            onChange={(e) => handleNoteChange(check.id, e.target.value)}
                          />
                        </td>
                        <td className="col-check-actions">
                          <div className="outcome-btn-group" role="radiogroup" aria-label={`Outcome for ${check.id}`}>
                            {effectiveOutcomes.map((outcome) => {
                              const isChecked = selectedOutcome === outcome;
                              const toneSlug =
                                outcome === "PASS" || outcome === "PASSED"
                                  ? "pass"
                                  : outcome === "DEFECT_OBSERVED" || outcome === "FAILED"
                                    ? "fail"
                                    : "neutral";

                              const shortLabel =
                                outcome === "PASS" || outcome === "PASSED"
                                  ? "PASS"
                                  : outcome === "DEFECT_OBSERVED"
                                    ? "DEFECT"
                                    : outcome === "FAILED"
                                      ? "FAIL"
                                      : outcome === "NOT_APPLICABLE"
                                        ? "N/A"
                                        : outcome === "NOT_PERFORMED"
                                          ? "N/P"
                                          : "UNRES";

                              return (
                                <button
                                  key={outcome}
                                  type="button"
                                  className={`outcome-btn is-${toneSlug}${isChecked ? " is-active" : ""}`}
                                  onClick={() => handleSelectOutcome(check.id, outcome)}
                                  aria-pressed={isChecked}
                                  title={`Mark ${check.id} as ${outcome}`}
                                >
                                  {shortLabel}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="attestation-declaration">
              <label className="declaration-checkbox">
                <input
                  type="checkbox"
                  checked={declarationAccepted}
                  onChange={(e) => setDeclarationAccepted(e.target.checked)}
                />
                <span>
                  I confirm that I physically inspected device <strong>{currentSlot.label}</strong> on this bench and authorize stamping these human observations onto a standalone CYVRA Operator Attestation PDF Report.
                </span>
              </label>
            </div>

            <div className="attestation-submit-bar">
              <div className="submit-info">
                {!activeOperatorId && (
                  <span className="warning-text">⚠️ No Operator ID set. Click &ldquo;Set Operator&rdquo; above to stamp your name/ID on the official attestation seal.</span>
                )}
                {activeOperatorId && !allAnswered && (
                  <span>Please answer all {effectiveChecks.length} checks ({summary.remaining} remaining).</span>
                )}
                {activeOperatorId && allAnswered && (
                  <span className="success-text">✓ All {effectiveChecks.length} checks answered. Ready to seal &amp; issue Official ATTESTED PDF Report.</span>
                )}
              </div>

              <div className="submit-btn-group">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!allAnswered || busy || !declarationAccepted}
                  onClick={() => void handleRecord()}
                  aria-label={busy ? "Recording..." : `Record Attestation for ${currentSlot.label}`}
                  title="Saves your physical inspection checklist and generates a standalone stamped OPERATOR ATTESTED PDF report with SHA-256 verification."
                  data-tip="Seals your physical grading and saves a separate stamped OPERATOR ATTESTED PDF report."
                >
                  {busy
                    ? "Sealing & Generating Stamped PDF..."
                    : currentSlot.checklistComplete
                      ? `Update & Re-Stamp Attestation (${currentSlot.label})`
                      : `Record & Stamp Attestation (${currentSlot.label})`}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
