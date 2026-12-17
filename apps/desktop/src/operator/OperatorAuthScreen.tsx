import { useEffect, useMemo, useState } from "react";
import { HelpTip } from "../ui/HelpTip";
import "./OperatorAuthScreen.css";

export interface CompanyProfile {
  companyName: string;
  facilityLocation: string;
  branchCode: string;
  registrationId: string;
}

export interface OperatorShift {
  approvalRef: string;
  companyName: string;
  facilityLocation: string;
  branchCode: string;
  registrationId: string;
  technicianName: string;
  employeeId: string;
  role: string;
  shiftBatchRef: string;
  registeredEmailMasked: string;
  approvedAtUtc: string;
  expiresAtUtc: string;
}

export interface OperatorSessionState {
  activated: boolean;
  registeredEmailMasked: string;
  shiftValidityHours: number;
  companyProfile: CompanyProfile;
  activeShift: OperatorShift | null;
  offline: boolean;
}

export interface OperatorOtpChallenge {
  challengeId: string;
  registeredEmailMasked: string;
  expiresAtUtc: string;
  delivery: string;
  message: string;
  devCode?: string | null;
}

export interface OperatorOtpRequestPayload {
  companyName: string;
  facilityLocation: string;
  branchCode: string;
  registrationId: string;
  technicianName: string;
  employeeId: string;
  role: string;
  shiftBatchRef: string;
}

interface OperatorAuthScreenProps {
  session: OperatorSessionState | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  challenge: OperatorOtpChallenge | null;
  onRequestOtp: (payload: OperatorOtpRequestPayload) => Promise<void>;
  onVerifyOtp: (challengeId: string, code: string) => Promise<void>;
  onEndShift: () => Promise<void>;
  onRefreshSession: () => Promise<void>;
  onProceedToPreCheck: () => void;
  onOpenSetupGuide: () => void;
}

function formatLocalDateTime(isoUtc?: string | null): string {
  if (!isoUtc) return "—";
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;
  return dt.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatRemainingShift(expiresAtUtc?: string | null, nowMs?: number): string {
  if (!expiresAtUtc) return "—";
  const expMs = Date.parse(expiresAtUtc);
  if (Number.isNaN(expMs)) return "—";
  const diffMs = expMs - (nowMs ?? Date.now());
  if (diffMs <= 0) return "Expired — re-authorization required";
  const totalMins = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hours > 0 ? `${hours}h ${mins}m remaining` : `${mins}m remaining`;
}

export function OperatorAuthScreen({
  session,
  loading,
  busy,
  error,
  notice,
  challenge,
  onRequestOtp,
  onVerifyOtp,
  onEndShift,
  onRefreshSession,
  onProceedToPreCheck,
  onOpenSetupGuide,
}: OperatorAuthScreenProps) {
  const activeShift = session?.activeShift ?? null;
  const savedProfile = session?.companyProfile;

  const [companyName, setCompanyName] = useState(
    activeShift?.companyName || savedProfile?.companyName || "",
  );
  const [facilityLocation, setFacilityLocation] = useState(
    activeShift?.facilityLocation || savedProfile?.facilityLocation || "",
  );
  const [branchCode, setBranchCode] = useState(
    activeShift?.branchCode || savedProfile?.branchCode || "",
  );
  const [registrationId, setRegistrationId] = useState(
    activeShift?.registrationId || savedProfile?.registrationId || "",
  );
  const [technicianName, setTechnicianName] = useState(activeShift?.technicianName || "");
  const [employeeId, setEmployeeId] = useState(activeShift?.employeeId || "");
  const [role, setRole] = useState(activeShift?.role || "Bench Diagnostics Technician");
  const [shiftBatchRef, setShiftBatchRef] = useState(activeShift?.shiftBatchRef || "");
  const [otpCode, setOtpCode] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showReauthForm, setShowReauthForm] = useState(false);

  // Sync saved company profile when loaded asynchronously from Tauri/API
  useEffect(() => {
    if (!savedProfile) return;
    setCompanyName((prev) => prev || savedProfile.companyName || "");
    setFacilityLocation((prev) => prev || savedProfile.facilityLocation || "");
    setBranchCode((prev) => prev || savedProfile.branchCode || "");
    setRegistrationId((prev) => prev || savedProfile.registrationId || "");
  }, [savedProfile]);

  useEffect(() => {
    if (!activeShift) return;
    setCompanyName((prev) => prev || activeShift.companyName);
    setFacilityLocation((prev) => prev || activeShift.facilityLocation);
    setBranchCode((prev) => prev || activeShift.branchCode);
    setRegistrationId((prev) => prev || activeShift.registrationId);
    setTechnicianName((prev) => prev || activeShift.technicianName);
    setEmployeeId((prev) => prev || activeShift.employeeId);
    setRole((prev) => prev || activeShift.role);
    setShiftBatchRef((prev) => prev || activeShift.shiftBatchRef);
    setOtpCode("");
    setShowReauthForm(false);
  }, [activeShift]);

  // Refresh live clock every 30 seconds for shift countdown & report timestamp preview
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const maskedEmail =
    challenge?.registeredEmailMasked ||
    activeShift?.registeredEmailMasked ||
    session?.registeredEmailMasked ||
    "Registered Company Email";

  const shiftHours = session?.shiftValidityHours ?? 12;

  const formValid = useMemo(
    () =>
      companyName.trim().length >= 2 &&
      facilityLocation.trim().length >= 2 &&
      technicianName.trim().length >= 2 &&
      employeeId.trim().length >= 2,
    [companyName, facilityLocation, technicianName, employeeId],
  );

  const otpValid = /^\d{6}$/.test(otpCode.trim());

  const previewCompany = activeShift?.companyName || companyName.trim() || "Your Company Name";
  const previewLocation = activeShift?.facilityLocation || facilityLocation.trim() || "Facility / Site Location";
  const previewBranch = activeShift?.branchCode || branchCode.trim();
  const previewRegId = activeShift?.registrationId || registrationId.trim();
  const previewTech = activeShift
    ? `${activeShift.technicianName} (${activeShift.employeeId})`
    : technicianName.trim()
      ? `${technicianName.trim()}${employeeId.trim() ? ` (${employeeId.trim()})` : ""}`
      : "Pending Authorized Technician";
  const previewRole = activeShift?.role || role.trim() || "Bench Technician";
  const previewRef = activeShift?.approvalRef || "PENDING COMPANY EMAIL OTP";

  const previewNowLocal = useMemo(() => {
    const dt = new Date(nowMs);
    return `${dt.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    })} (${dt.toISOString().slice(0, 19)}Z)`;
  }, [nowMs]);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formValid || busy) return;
    setOtpCode("");
    await onRequestOtp({
      companyName: companyName.trim(),
      facilityLocation: facilityLocation.trim(),
      branchCode: branchCode.trim(),
      registrationId: registrationId.trim(),
      technicianName: technicianName.trim(),
      employeeId: employeeId.trim(),
      role: role.trim() || "Bench Technician",
      shiftBatchRef: shiftBatchRef.trim(),
    });
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge || !otpValid || busy) return;
    await onVerifyOtp(challenge.challengeId, otpCode.trim());
  };

  const showForm = !activeShift || showReauthForm || Boolean(challenge);

  return (
    <section className="op-auth-shell" aria-label="Step 1: Operator and Company Authorization">
      {/* HEADER BAR */}
      <div className="op-auth-header">
        <div>
          <span className="op-auth-kicker">
            STEP 1 OF 7 · MANDATORY COMPANY &amp; TECHNICIAN SHIFT AUTHORIZATION
          </span>
          <h1 className="page-title">
            Operator &amp; Company Authorization
            <HelpTip
              label="About Operator & Company Authorization"
              heading="Why Company Email OTP Approval Comes First"
              explanation="Every workstation licence belongs to your company (for example, Orgaano). Before any phone can be checked, scanned, or wiped, the active technician enters your company details and receives a 6-digit OTP sent strictly to your company's registered licence email. Once approved, the shift stays valid for 12 hours and stamps your company name, facility location, verified technician, date & time, and 'CYVRA MOBILE v3.0.0 — CYVORIQ Solutions' onto every PDF report."
            />
          </h1>
          <p className="op-auth-sub">
            Verify who is operating this bench under your company licence. Required before Steps 3–6 unlock.
          </p>
        </div>

        <div className="op-auth-header-actions">
          <span
            className={`op-gate-pill ${activeShift ? "is-unlocked" : "is-locked"}`}
            title={
              activeShift
                ? `Shift approved via ${activeShift.registeredEmailMasked} (${activeShift.approvalRef}). All 7 pages are unlocked.`
                : "Steps 3–6 (Pre-Check, Device Scan, Erase & Verify, Physical Check) stay locked until Company Email OTP approval succeeds."
            }
            data-tip={
              activeShift
                ? "Verified 12-hour shift active — all 7 workstation steps are unlocked."
                : "Locked until a 6-digit OTP from your company's registered email is verified."
            }
            data-tip-pos="bottom"
          >
            {activeShift ? "✓ SHIFT AUTHORIZED (12H)" : "🔒 OTP APPROVAL REQUIRED"}
          </span>

          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={onOpenSetupGuide}
            title="Open Step 2 (Setup Guide) to review OEM prerequisites or ask CYVRA AI while waiting for OTP."
            data-tip="Step 2 (Setup Guide) is always open so you can read OEM guides anytime."
            data-tip-pos="bottom"
          >
            Open Setup Guide
          </button>

          {activeShift && (
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={onProceedToPreCheck}
              title="Move to Step 3 (Pre-Check OEM) to verify all connected Android devices in parallel."
              data-tip="Continue to Step 3: Pre-Check (OEM) to verify connected phones."
              data-tip-pos="bottom"
            >
              Next: Pre-Check (OEM) →
            </button>
          )}
        </div>
      </div>

      {/* STATUS / ERROR BANNERS */}
      {error && (
        <div className="op-alert op-alert-error" role="alert">
          <strong>AUTHORIZATION NOTICE</strong>
          <span>{error}</span>
        </div>
      )}

      {notice && !error && (
        <div className="op-alert op-alert-info" role="status">
          <strong>UPDATE</strong>
          <span>{notice}</span>
        </div>
      )}

      {/* ACTIVE SHIFT BANNER OR LOCKED GATE BANNER */}
      {activeShift ? (
        <div className="op-shift-active-card" role="status">
          <div className="op-shift-active-head">
            <div>
              <span className="op-shift-badge">✓ ACTIVE VERIFIED SHIFT · 12-HOUR AUDIT AUTHORIZATION</span>
              <h2>
                {activeShift.technicianName}{" "}
                <span className="op-shift-emp">({activeShift.employeeId})</span>
              </h2>
              <p className="op-shift-company-line">
                <strong>{activeShift.companyName}</strong> — {activeShift.facilityLocation}
                {activeShift.branchCode ? ` · Branch: ${activeShift.branchCode}` : ""}
                {activeShift.registrationId ? ` · Reg ID: ${activeShift.registrationId}` : ""}
              </p>
            </div>

            <div className="op-shift-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={onProceedToPreCheck}
                title="Jump straight to Step 3: Pre-Check (OEM) to verify plugged-in phones."
                data-tip="Start verifying connected Android phones on Step 3."
              >
                Proceed to Pre-Check (OEM) →
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                disabled={busy}
                onClick={() => setShowReauthForm((v) => !v)}
                title="Update company details or request a fresh OTP to hand off this bench to a different technician."
                data-tip="Update company details or switch to another shift technician via OTP."
              >
                {showReauthForm ? "Hide Re-Authorization Form" : "Update / Switch Operator"}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-compact"
                disabled={busy}
                onClick={() => void onEndShift()}
                title="Immediately closes this technician's shift and re-locks Steps 3–6 until the next technician is approved by company email OTP."
                data-tip="Ends the active 12-hour shift immediately and locks scanning until next OTP."
              >
                {busy ? "Ending Shift…" : "End Shift"}
              </button>
            </div>
          </div>

          <div className="op-shift-meta-grid">
            <div className="op-meta-cell">
              <span>APPROVAL REFERENCE</span>
              <strong>{activeShift.approvalRef}</strong>
            </div>
            <div className="op-meta-cell">
              <span>ROLE / DESIGNATION</span>
              <strong>{activeShift.role || "Bench Technician"}</strong>
            </div>
            <div className="op-meta-cell">
              <span>VERIFIED VIA COMPANY EMAIL</span>
              <strong>{activeShift.registeredEmailMasked}</strong>
            </div>
            <div className="op-meta-cell">
              <span>SHIFT VALIDITY ({shiftHours}H)</span>
              <strong>
                {formatRemainingShift(activeShift.expiresAtUtc, nowMs)}
              </strong>
              <small>
                Approved {formatLocalDateTime(activeShift.approvedAtUtc)} · Expires{" "}
                {formatLocalDateTime(activeShift.expiresAtUtc)}
              </small>
            </div>
          </div>
        </div>
      ) : (
        <div className="op-gate-locked-banner" role="status">
          <div className="op-gate-locked-icon" aria-hidden="true">🔒</div>
          <div className="op-gate-locked-copy">
            <strong>Workstation Bench Locked Pending Company Email OTP Approval</strong>
            <p>
              To preserve audit authenticity, <strong>Pre-Check (OEM)</strong>, <strong>Device Scan</strong>,{" "}
              <strong>Erase &amp; Verify</strong>, and <strong>Physical Check</strong> remain locked until the active
              technician verifies a 6-digit approval OTP sent strictly to your company&apos;s registered licence email (
              <code>{maskedEmail}</code>). Once approved, your shift stays authorized for{" "}
              <strong>{shiftHours} hours</strong> (even if Wi-Fi drops temporarily).
            </p>
          </div>
          {session?.offline && (
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              disabled={loading || busy}
              onClick={() => void onRefreshSession()}
              title="Re-check connection to CYVRA approval service and load saved company details."
              data-tip="Retry connecting to the company profile & OTP approval service."
            >
              {loading ? "Checking…" : "Retry Connection"}
            </button>
          )}
        </div>
      )}

      {/* MAIN 2-COLUMN WORKSPACE */}
      <div className="op-auth-grid">
        {/* LEFT COLUMN: COMPANY DETAILS + TECHNICIAN + OTP */}
        <div className="op-auth-left">
          {showForm ? (
            <div className="op-card">
              <div className="op-card-head">
                <h2>
                  {activeShift
                    ? "Switch Technician or Update Company Attribution"
                    : "1. Enter Company & Active Technician Details"}
                </h2>
                <span className="op-required-note">* Required for audit reports</span>
              </div>

              {/* READ-ONLY LOCKED COMPANY EMAIL STRIP */}
              <div
                className="op-locked-email-box"
                title="Bound directly to your activated company licence in CYVRA's database. Approval OTPs are always sent here and cannot be redirected by the workstation."
                data-tip="OTP is sent strictly to your company's registered licence email — cannot be edited here."
              >
                <div>
                  <span className="op-locked-label">REGISTERED COMPANY LICENCE EMAIL (OTP RECIPIENT)</span>
                  <strong className="op-locked-value">{maskedEmail}</strong>
                </div>
                <span className="op-locked-tag">🔒 Licence-Bound</span>
              </div>

              <form onSubmit={(e) => void handleRequestSubmit(e)} className="op-form">
                <fieldset className="op-fieldset">
                  <legend>Customer Company Details (Printed on Every PDF Report)</legend>

                  <div className="op-field">
                    <label htmlFor="op-company-name">
                      Company Legal Name <span className="req">*</span>
                      <HelpTip
                        label="Help for Company Legal Name"
                        heading="Your Company Name (Licence Holder)"
                        explanation="Enter the legal name of the company operating this workstation (for example, Orgaano Pvt. Ltd.). CYVRA prints this as 'Activity Performed By' on every PDF report."
                      />
                    </label>
                    <input
                      id="op-company-name"
                      type="text"
                      required
                      maxLength={120}
                      placeholder="e.g., Orgaano Pvt. Ltd."
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                    />
                  </div>

                  <div className="op-field">
                    <label htmlFor="op-facility-location">
                      Facility / Site Location <span className="req">*</span>
                      <HelpTip
                        label="Help for Facility Location"
                        heading="Audit Site / Hub Location"
                        explanation="City, processing center, or branch address where these mobile devices are being inspected and erased."
                      />
                    </label>
                    <input
                      id="op-facility-location"
                      type="text"
                      required
                      maxLength={160}
                      placeholder="e.g., Bengaluru Processing Hub, Karnataka"
                      value={facilityLocation}
                      onChange={(e) => setFacilityLocation(e.target.value)}
                    />
                  </div>

                  <div className="op-field-row">
                    <div className="op-field">
                      <label htmlFor="op-branch-code">Branch / Bench Code (Optional)</label>
                      <input
                        id="op-branch-code"
                        type="text"
                        maxLength={64}
                        placeholder="e.g., BLR-BENCH-01"
                        value={branchCode}
                        onChange={(e) => setBranchCode(e.target.value)}
                      />
                    </div>
                    <div className="op-field">
                      <label htmlFor="op-reg-id">Company Reg / ISO / R2v3 / GSTIN (Optional)</label>
                      <input
                        id="op-reg-id"
                        type="text"
                        maxLength={80}
                        placeholder="e.g., R2v3-CERT-8841"
                        value={registrationId}
                        onChange={(e) => setRegistrationId(e.target.value)}
                      />
                    </div>
                  </div>
                </fieldset>

                <fieldset className="op-fieldset">
                  <legend>Active Bench Technician (Performing This Shift)</legend>

                  <div className="op-field-row">
                    <div className="op-field">
                      <label htmlFor="op-tech-name">
                        Technician Full Name <span className="req">*</span>
                      </label>
                      <input
                        id="op-tech-name"
                        type="text"
                        required
                        maxLength={100}
                        placeholder="e.g., Rajesh Kumar"
                        value={technicianName}
                        onChange={(e) => setTechnicianName(e.target.value)}
                      />
                    </div>
                    <div className="op-field">
                      <label htmlFor="op-emp-id">
                        Employee / Operator ID <span className="req">*</span>
                      </label>
                      <input
                        id="op-emp-id"
                        type="text"
                        required
                        maxLength={64}
                        placeholder="e.g., EMP-1042"
                        value={employeeId}
                        onChange={(e) => setEmployeeId(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="op-field-row">
                    <div className="op-field">
                      <label htmlFor="op-role">Role / Designation</label>
                      <input
                        id="op-role"
                        type="text"
                        maxLength={80}
                        placeholder="e.g., Senior Sanitization Engineer"
                        value={role}
                        onChange={(e) => setRole(e.target.value)}
                      />
                    </div>
                    <div className="op-field">
                      <label htmlFor="op-shift-ref">Shift / Batch Reference (Optional)</label>
                      <input
                        id="op-shift-ref"
                        type="text"
                        maxLength={64}
                        placeholder="e.g., SHIFT-A-MORNING"
                        value={shiftBatchRef}
                        onChange={(e) => setShiftBatchRef(e.target.value)}
                      />
                    </div>
                  </div>
                </fieldset>

                <div className="op-submit-row">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!formValid || busy}
                    title="Emails a one-time 6-digit approval code to your company's registered licence email address."
                    data-tip="Sends a 6-digit shift approval OTP to your company's registered licence email."
                  >
                    {busy
                      ? "Sending Approval OTP…"
                      : challenge
                        ? "Resend 6-Digit Approval OTP"
                        : "Send 6-Digit Approval OTP to Company Email"}
                  </button>
                  <span className="op-submit-hint">
                    OTP expires in 10 minutes · Approved shift stays valid for <strong>{shiftHours} hours</strong>.
                  </span>
                </div>
              </form>

              {/* STEP 2: ENTER 6-DIGIT OTP */}
              {challenge && (
                <form onSubmit={(e) => void handleVerifySubmit(e)} className="op-otp-verify-box">
                  <div className="op-otp-header">
                    <strong>2. Enter 6-Digit Company Approval OTP</strong>
                    <span className="op-otp-sent-tag">
                      Sent to {challenge.registeredEmailMasked}
                    </span>
                  </div>
                  <p className="op-otp-message">{challenge.message}</p>

                  {challenge.devCode && (
                    <div className="op-dev-code-banner" role="note">
                      <div>
                        <strong>NON-PRODUCTION PREVIEW MODE CODE:</strong>{" "}
                        <code className="op-dev-code-digits">{challenge.devCode}</code>
                        <span className="op-dev-code-sub">
                          (Displayed only in non-production preview mode; production strictly emails OTP via Resend.)
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={() => setOtpCode(challenge.devCode ?? "")}
                      >
                        Fill Code
                      </button>
                    </div>
                  )}

                  <div className="op-otp-input-row">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      className="op-otp-input"
                      placeholder="000000"
                      aria-label="6-digit Company Approval OTP"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    />
                    <button
                      type="submit"
                      className="btn btn-success"
                      disabled={!otpValid || busy}
                      title="Validates the 6-digit OTP, activates a 12-hour signed shift, and unlocks Steps 3–6."
                      data-tip="Verifies the 6-digit code and unlocks all workstation steps for 12 hours."
                    >
                      {busy ? "Verifying OTP…" : "Verify OTP & Authorize 12-Hour Shift"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <div className="op-card op-ready-summary-card">
              <h2>Shift Ready — Bench Authorized</h2>
              <p>
                Your company attribution and active technician identity are sealed for this 12-hour shift and pushed to
                the local inspection engine. Every Hardware Scan, Application Scan, Sanitization Audit, Physical
                Attestation, and Device Closure PDF generated during this shift will carry your verified corporate header
                automatically.
              </p>
              <ul className="op-ready-checklist">
                <li>✓ Company legal name &amp; facility location bound to every PDF report</li>
                <li>✓ Verified technician name, employee ID, and approval reference stamped automatically</li>
                <li>✓ Local + UTC date &amp; time and &ldquo;Executed Using CYVRA MOBILE v3.0.0 — CYVORIQ Solutions&rdquo; included</li>
                <li>✓ Offline-resilient 12-hour shift seal (temporary Wi-Fi drops will never interrupt a 50-phone batch)</li>
              </ul>
              <div className="op-ready-cta-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onProceedToPreCheck}
                  title="Go to Step 3: Pre-Check (OEM) to inspect connected Android phones."
                  data-tip="Continue to Step 3: Pre-Check (OEM)."
                >
                  Continue to Step 3: Pre-Check (OEM) →
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowReauthForm(true)}
                  title="Switch bench technician or update company details with a fresh OTP."
                  data-tip="Authorize a different technician or update company profile."
                >
                  Switch Technician / Edit Company Details
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: LIVE REPORT ATTRIBUTION PREVIEW */}
        <aside className="op-auth-right" aria-label="Live PDF Report Attribution Preview">
          <div className="op-preview-card">
            <div className="op-preview-head">
              <span className="op-preview-kicker">LIVE PDF REPORT STAMP PREVIEW</span>
              <h3>How Every Generated Report Will Look</h3>
              <p>
                Automatically printed inside the official header and seal of all 5 CYVRA PDF reports:
              </p>
            </div>

            <div className="op-report-mock">
              <div className="op-mock-title">EXECUTING ORGANIZATION &amp; AUTHORIZED OPERATOR</div>
              <div className="op-mock-row">
                <span>Activity Performed By:</span>
                <strong>{previewCompany}</strong>
              </div>
              <div className="op-mock-row">
                <span>Facility / Location:</span>
                <strong>
                  {previewLocation}
                  {previewBranch ? ` · Branch: ${previewBranch}` : ""}
                  {previewRegId ? ` · Reg: ${previewRegId}` : ""}
                </strong>
              </div>
              <div className="op-mock-row">
                <span>Authorized Technician:</span>
                <strong>
                  {previewTech} · {previewRole}
                </strong>
              </div>
              <div className="op-mock-row">
                <span>Company Approval Ref:</span>
                <strong className={activeShift ? "is-verified-text" : "is-pending-text"}>
                  {previewRef} {activeShift ? `(OTP Verified · ${maskedEmail})` : ""}
                </strong>
              </div>
              <div className="op-mock-row">
                <span>Date &amp; Time:</span>
                <strong>{previewNowLocal}</strong>
              </div>
              <div className="op-mock-platform-footer">
                Executed Using <strong>CYVRA MOBILE v3.0.0</strong> — <strong>CYVORIQ Solutions</strong>
              </div>
            </div>

            <div className="op-stamped-reports-list">
              <span className="op-stamped-title">Applied Automatically To All 5 Reports:</span>
              <div className="op-report-chips">
                <span className="op-report-chip">001 · Hardware Scan PDF</span>
                <span className="op-report-chip">002 · Application Scan PDF</span>
                <span className="op-report-chip">003 · Sanitization Audit PDF</span>
                <span className="op-report-chip">004 · Operator Attestation PDF</span>
                <span className="op-report-chip">005 · Device Closure PDF</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
