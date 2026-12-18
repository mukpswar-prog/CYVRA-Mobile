import { Link } from "./router";
import { Photo } from "./Photo";

const phaseASteps = [
  {
    num: "01",
    tag: "Online Portal",
    title: "Create Company Account",
    copy: "Register your organization email at cyvoriq.co.in, choose your device scan slab (1, 5, 10, 25, or 50), and submit your licence request.",
  },
  {
    num: "02",
    tag: "SHA-256 Verified",
    title: "Install & Activate Workstation",
    copy: "Receive your issued licence key at your registered company email, install CYVRA Mobile v3.0.0 on Windows x64, and activate your workstation.",
  },
  {
    num: "03",
    tag: "Mandatory · 12h Shift",
    title: "Step 1 · Company Email OTP Gate",
    copy: "Enter facility location and technician ID. A 6-digit OTP goes strictly to the customer company's registered email, unlocking a 12-hour offline-resilient shift with Approval Ref OP-YYYY-XXXXXX.",
  },
] as const;

const phaseBSteps = [
  {
    num: "04",
    tag: "Always Open · AI",
    title: "Step 2 · Setup Guide & Ask CYVRA AI",
    copy: "Access built-in OEM prep guides (Samsung, OPPO, Xiaomi, Vivo, Pixel, Motorola), click Sync Fleet Playbooks, or ask CYVRA AI for instant plain-English fixes.",
  },
  {
    num: "05",
    tag: "Zero Credits Used",
    title: "Step 3 · Multi-OEM Pre-Check",
    copy: "Verify up to 50 mixed Android 8–16 phones before spending a credit. Live Auto-Watcher (2.5s) enrolls Device Owner the second FRP accounts hit zero.",
  },
  {
    num: "06",
    tag: "Up to 50 Parallel",
    title: "Step 4 · Parallel Device & App Scan",
    copy: "Run concurrent hardware telemetry (001 HW_SCAN) and complete Primary User application inventory (002 APP_SCAN) across slots CYVRA.01–50 without touching personal files.",
  },
  {
    num: "07",
    tag: "Zero-Touch Erasure",
    title: "Step 5 · Erase, Reboot & Close",
    copy: "Execute silent Device Owner cryptographic sanitization (NIST SP 800-88) with audited multi-OEM fallback, verify post-reboot state, seal 003 + 005 PDFs, and lock slot Completed (Closed).",
  },
  {
    num: "08",
    tag: "Optional 14-Point",
    title: "Step 6 · Technician Physical Check",
    copy: "Optionally record glass, housing, battery swelling, port, speaker, lens, and tamper-seal checks to issue standalone 004 OPERATOR_ATTESTATION PDF with official vector seal.",
  },
  {
    num: "09",
    tag: "Tamper-Evident",
    title: "Step 7 · Credit Ledger & 5 PDFs",
    copy: "Every credit debit is recorded in a hash-chained local audit ledger alongside all 5 corporate-stamped SHA-256 PDFs saved neatly to Downloads\\CYVRA.",
  },
] as const;

export function ProcessJourney(props: { showCta?: boolean }) {
  return (
    <div className="journey-wrap">
      <figure className="journey-frame">
        <Photo
          src="/media/09-cyvra-end-to-end-journey.jpg"
          alt="CYVRA Mobile v3.0.0 complete end-to-end workflow from company registration and OTP gate through AI pre-check, 50-device parallel scan, zero-touch silent wipe, and 5 SHA-256 stamped PDF reports"
          className="photo journey-photo"
          width={1280}
          height={720}
        />
        <figcaption className="journey-caption">
          Visual Overview: Complete CYVRA Mobile v3.0.0 journey — from initial
          company registration &amp; Company Email OTP authorization through
          AI-guided 50-device parallel verification, silent sanitization, and
          5 corporate-stamped PDF reports.
        </figcaption>
      </figure>

      <div className="journey-phase">
        <div className="journey-phase-head">
          <span className="phase-pill">Phase A · Onboarding &amp; Governance</span>
          <h3>From Registration to OTP-Authorized Bench Shift</h3>
        </div>
        <div className="journey-grid three">
          {phaseASteps.map((step) => (
            <article key={step.num} className="journey-card">
              <div className="journey-card-top">
                <span className="journey-num">{step.num}</span>
                <span className="journey-tag">{step.tag}</span>
              </div>
              <h4>{step.title}</h4>
              <p>{step.copy}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="journey-phase">
        <div className="journey-phase-head">
          <span className="phase-pill is-orange">
            Phase B · AI-Enabled 50-Phone Parallel Bench Execution
          </span>
          <h3>Guided 7-Page Workstation Flow to Final Audit Handover</h3>
        </div>
        <div className="journey-grid three">
          {phaseBSteps.map((step) => (
            <article key={step.num} className="journey-card">
              <div className="journey-card-top">
                <span className="journey-num">{step.num}</span>
                <span className="journey-tag">{step.tag}</span>
              </div>
              <h4>{step.title}</h4>
              <p>{step.copy}</p>
            </article>
          ))}
        </div>
      </div>

      {props.showCta ? (
        <div className="journey-cta">
          <Link href="/create-account" className="btn btn-primary">
            Start Registration Now
          </Link>
          <Link href="/how-it-works" className="btn btn-ghost">
            Read Full Workflow Guide
          </Link>
        </div>
      ) : null}
    </div>
  );
}
