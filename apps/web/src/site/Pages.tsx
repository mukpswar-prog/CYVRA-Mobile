import type { ReactNode } from "react";
import { Link } from "./router";
import { Photo } from "./Photo";
import { ProcessJourney } from "./ProcessJourney";

function Page(props: {
  kicker?: string;
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <article className="inner">
      <header className="inner-hero">
        {props.kicker ? <p className="eyebrow">{props.kicker}</p> : null}
        <h1>{props.title}</h1>
        {props.lead ? <p className="lead">{props.lead}</p> : null}
      </header>
      <div className="inner-body">{props.children}</div>
    </article>
  );
}

export function PlatformPage() {
  return (
    <Page
      kicker="AI-ENABLED PLATFORM · v3.0.0"
      title="One AI-Enabled Platform for the Entire Mobile Lifecycle"
      lead="Verify up to 50 Android devices in parallel, solve multi-OEM quirks automatically with Ask CYVRA AI, enforce Company Email OTP shift control, and deliver 5 corporate-stamped SHA-256 PDFs."
    >
      <p>
        CYVRA Mobile v3.0.0 is an enterprise Windows desktop workstation
        engineered specifically for audited device verification, zero-touch
        cryptographic sanitization, and tamper-evident handover documentation.
        Unlike disconnected grading tools or manual checklist spreadsheets,
        CYVRA governs the entire bench lifecycle from mandatory Step 1 Company
        OTP authorization through Step 7 hash-chained credit accounting.
      </p>

      <div className="compare">
        <article>
          <h3>Manual Bench Process</h3>
          <p>
            Manual menus → Unverified operator names → Ad-hoc factory reset →
            Unproven spreadsheet log
          </p>
        </article>
        <article>
          <h3>Legacy Diagnostic Tools</h3>
          <p>
            Single-brand quirks stall staff → Basic test pass/fail → No OTP
            shift governance → Generic slip
          </p>
        </article>
        <article className="is-cyvra">
          <h3>CYVRA Mobile v3.0.0 (AI-Enabled)</h3>
          <p>
            Company OTP Shift Gate → AI Multi-OEM Pre-Check → 50-Slot Parallel
            Scan → Zero-Touch Wipe → Post-Reset Closure → 5 Corporate-Stamped
            SHA-256 PDFs
          </p>
        </article>
      </div>

      <Photo
        src="/media/10-cyvra-ai-adaptive-engine.jpg"
        alt="CYVRA Mobile 4-Layer Adaptive AI Engine orchestrating multi-brand Android devices"
        className="photo inner-photo"
        width={1280}
        height={720}
      />

      <h2>4-Layer Adaptive OEM Intelligence Built In</h2>
      <div className="card-grid two">
        <article className="soft-card">
          <h3>01 · Offline ML Fingerprinting</h3>
          <p>
            Reads brand, model family, OEM skin, and Android API 8–16 locally
            and selects the highest-success execution strategy with live ML
            Confidence % — zero internet required.
          </p>
        </article>
        <article className="soft-card">
          <h3>02 · Silent Self-Healing Engine</h3>
          <p>
            Automatically steps through 16 pre-audited fallback strategies when
            OS updates change telemetry or agent deployment behavior, saving
            winning fixes locally.
          </p>
        </article>
        <article className="soft-card">
          <h3>03 · Zero-PII Fleet Playbook Sync</h3>
          <p>
            One-click Sync Fleet Playbooks distributes strictly anonymized
            multi-OEM strategy learnings across workstations without ever
            transmitting serials, IMEIs, or emails.
          </p>
        </article>
        <article className="soft-card">
          <h3>04 · Ask CYVRA AI Copilot</h3>
          <p>
            Gives technicians plain-English root causes, exact handset menu
            paths, and safe one-click recovery buttons restricted to 6 audited
            actions (Cloud Gemini online + Offline Expert Engine).
          </p>
        </article>
      </div>

      <p className="callout">
        The difference is accountable, AI-enabled lifecycle evidence — not
        guesswork.
      </p>

      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Your Account
        </Link>
        <Link href="/how-it-works" className="btn btn-ghost">
          View Complete Process Map
        </Link>
      </div>
    </Page>
  );
}

export function HowItWorksPage() {
  return (
    <Page
      kicker="HOW IT WORKS · END-TO-END PROCESS"
      title="From Company Registration to 5 Corporate-Stamped PDF Reports"
      lead="Every step in CYVRA Mobile v3.0.0 is ordered, OTP-accountable, AI-assisted, and cryptographically traceable — from account creation through post-reset slot closure."
    >
      <p>
        CYVRA turns multi-brand mobile processing into a deterministic 7-page
        workstation workflow. Steps 3–6 remain locked until an active technician
        completes Step 1 Company Email OTP authorization, ensuring every single
        scan, sanitization event, and PDF report carries verified company and
        operator provenance.
      </p>

      <ProcessJourney />

      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Account
        </Link>
        <Link href="/#ask-cyvra-ai" className="btn btn-ghost">
          Explore Ask CYVRA AI
        </Link>
      </div>
    </Page>
  );
}

export function DeviceVerificationPage() {
  return (
    <Page
      kicker="DEVICE VERIFICATION · ANDROID 8–16"
      title="Non-Invasive Parallel Verification & Complete App Inventory"
      lead="Inspect up to 50 sealed Android smartphones and tablets simultaneously over USB — collecting structured hardware telemetry and full Primary User app lists without touching personal user data."
    >
      <Photo
        src="/media/02-cyvra-mobile-device-verification.jpg"
        alt="Sealed Android smartphone and tablet connected via USB-C to a CYVRA non-invasive verification hub"
        className="photo"
        width={1280}
        height={720}
      />

      <h2>Step 3 Pre-Check (Zero Credits) → Step 4 Parallel Scan</h2>
      <p>
        Before any licence credit is debited, Step 3 (Pre-Check OEM) checks all
        connected ports simultaneously for Android version, OEM skin, Google/OEM
        FRP accounts, third-party app accounts, cloned/work profiles, and Device
        Owner readiness. Once clear, Step 4 executes concurrent hardware
        diagnostics (<code>001 HW_SCAN</code>) and Primary User application
        inventory (<code>002 APP_SCAN</code>) across slots{" "}
        <code>CYVRA.01</code>–<code>CYVRA.50</code>.
      </p>

      <div className="card-grid three">
        <article className="soft-card">
          <h3>Device Identity</h3>
          <p>
            Verified manufacturer, model, OS build, OEM skin, security patch
            level, and supported identifiers.
          </p>
        </article>
        <article className="soft-card">
          <h3>Hardware Profile</h3>
          <p>
            Signed on-device Hardware Agent checks sensors, cameras, audio
            paths, display, and system specifications cleanly.
          </p>
        </article>
        <article className="soft-card">
          <h3>Complete App Inventory</h3>
          <p>
            Enumerates installed Primary User and system packages cleanly across
            Android 8 through Android 16 prior to sanitization.
          </p>
        </article>
        <article className="soft-card">
          <h3>Connectivity &amp; Radio</h3>
          <p>
            Captures supported wireless, Wi-Fi, Bluetooth, and cellular
            capability evidence transparently.
          </p>
        </article>
        <article className="soft-card">
          <h3>Power &amp; Storage</h3>
          <p>
            Records battery health indicators, storage capacity, and file-based
            encryption (FBE) status.
          </p>
        </article>
        <article className="soft-card">
          <h3>Explicit Coverage Honesty</h3>
          <p>
            Distinguishes verified, unavailable, unsupported, and access-limited
            fields — never inventing a fake pass.
          </p>
        </article>
      </div>

      <h2>Multi-OEM Android Compatibility (Android 8–16)</h2>
      <p>
        Engineered with adaptive OEM playbooks and Ask CYVRA AI guidance across
        Samsung (One UI), OPPO / OnePlus / Realme (ColorOS), Xiaomi / Redmi /
        POCO (HyperOS &amp; MIUI), Vivo / iQOO (Funtouch OS), Google Pixel, and
        Motorola smartphones and tablets. Capability is recorded separately from
        test result. Deeper enterprise UEM and OEM-authorized integrations are a
        separate future roadmap item. We do not claim Samsung Authorized.
      </p>

      <p className="callout">
        Privacy-First Guarantee: CYVRA never opens, previews, copies, or uploads
        personal photos, contacts, SMS, call logs, or private files.
      </p>

      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Account
        </Link>
        <Link href="/sanitization" className="btn btn-ghost">
          Next: Zero-Touch Sanitization
        </Link>
      </div>
    </Page>
  );
}

export function SanitizationPage() {
  return (
    <Page
      kicker="STEP 5 · ZERO-TOUCH SANITIZATION"
      title="Zero-Touch Cryptographic Sanitization & Post-Reset Closure"
      lead="Sanitization is executed as an OTP-authorized, silent lifecycle event with cryptographic key destruction, automatic post-reboot verification, and tamper-evident slot closure."
    >
      <Photo
        src="/media/04-cyvra-mobile-sanitization.webp"
        alt="Controlled zero-touch sanitization workflow moving device data through a cryptographic erasure boundary"
        className="photo"
        width={1280}
        height={720}
      />

      <h2>Silent Zero-Touch Execution With Multi-OEM Intelligence</h2>
      <div className="card-grid two">
        <article className="soft-card">
          <h3>Live Auto-Watcher (2.5s)</h3>
          <p>
            Watches the handset while an operator signs out Google or OEM owner
            accounts, automatically clears lingering 3rd-party app accounts, and
            enrolls CYVRA&apos;s signed Device Owner agent the instant FRP
            accounts hit zero.
          </p>
        </article>
        <article className="soft-card">
          <h3>Zero-Touch Cryptographic Wipe</h3>
          <p>
            Executes on-device cryptographic key destruction aligned with NIST
            SP 800-88 without requiring manual Factory Reset menu tapping on
            enrolled devices.
          </p>
        </article>
        <article className="soft-card">
          <h3>Audited Multi-OEM Fallback</h3>
          <p>
            When an OEM security restriction prevents Device Owner enrollment,
            CYVRA logs the exact limitation and provides an explicitly labeled,
            guided fallback path — never misrepresenting the method used.
          </p>
        </article>
        <article className="soft-card">
          <h3>Post-Reboot Verification &amp; Closure</h3>
          <p>
            Tracks device reboot, verifies wiped state (including Welcome-Screen
            OOBE confirmation when stock Android resets USB Debugging off),
            seals the <code>005 DEVICE_CLOSURE_REPORT</code>, and locks the slot{" "}
            <strong>Completed (Closed)</strong>.
          </p>
        </article>
      </div>

      <p className="callout warn">
        CYVRA does not bypass device security or defeat device locks.
        Sanitization capabilities depend on the device, Android version,
        legitimate access state, and supported authorization path.
      </p>

      <h2>Security Is a Boundary — Never an Obstacle to Bypass</h2>
      <p>
        CYVRA Mobile does not bypass PINs, passwords, patterns, Factory Reset
        Protection (FRP), or bootloader controls. A forgotten credential never
        grants permission to circumvent anti-theft security.
      </p>
      <p className="callout">
        Legitimate Access Only. Zero-Touch Precision. Evidence Without Tampering.
      </p>
    </Page>
  );
}

export function ReportsPage() {
  const reportRows = [
    [
      "001",
      "HW_SCAN PDF",
      "Pre-Erasure Verification",
      "Hardware diagnostics, battery health, storage, file-based encryption state, security patch, and verified identity.",
    ],
    [
      "002",
      "APP_SCAN PDF",
      "Pre-Erasure Inventory",
      "Complete Primary User installed user & system package inventory and completeness check (Android 8–16).",
    ],
    [
      "003",
      "SANITIZATION_AUDIT PDF",
      "Erasure Execution",
      "Cryptographic sanitization execution record, NIST SP 800-88 alignment details, method log, and eligibility seal.",
    ],
    [
      "004",
      "OPERATOR_ATTESTATION PDF",
      "Optional Physical Check",
      "Standalone 14-point technician physical inspection (glass, housing, swelling, ports, seals) with official OPERATOR ATTESTED vector seal.",
    ],
    [
      "005",
      "DEVICE_CLOSURE_REPORT PDF",
      "Final Handover Seal",
      "End-to-end lifecycle certificate linking pre-scan, erasure, post-reboot verification, and official DEVICE CLOSURE SEAL.",
    ],
  ] as const;

  return (
    <Page
      kicker="5 CORPORATE-STAMPED PDFs"
      title="Tamper-Evident Corporate Audit Reports Built for Real Decisions"
      lead="Every device processed in CYVRA Mobile v3.0.0 generates up to 5 cryptographically hashed (SHA-256) corporate PDFs stamped with your customer company, facility location, and OTP-verified technician approval ID."
    >
      <Photo
        src="/media/06-cyvra-mobile-device-verification-report.webp"
        alt="CYVRA Mobile SHA-256 corporate-stamped device verification and closure PDF report"
        className="photo"
        width={1280}
        height={720}
      />

      <h2>Automatic Corporate Provenance on Every Single Report</h2>
      <p>
        Because Step 1 locks bench activity behind a 6-digit Company Email OTP,
        technicians cannot type unverified operator names onto certificates.
        Every PDF saved to <code>Downloads\CYVRA</code> automatically carries:
      </p>

      <div className="stamp-preview light-border">
        <div className="stamp-preview-head">
          <span className="stamp-badge">MANDATORY CORPORATE REPORT HEADER</span>
          <span className="stamp-ref">SHA-256 SEALED · OP-YYYY-XXXXXX</span>
        </div>
        <dl className="stamp-grid">
          <div>
            <dt>Activity Performed By</dt>
            <dd>
              Customer Company Legal Name, Facility / Site Location, optional
              Branch / Bench Code &amp; ISO / R2v3 / GSTIN ID
            </dd>
          </div>
          <div>
            <dt>Authorized Technician</dt>
            <dd>
              Company Email OTP-Verified Name, Employee ID, Role &amp; Approval
              Reference
            </dd>
          </div>
          <div>
            <dt>Dual Timestamps</dt>
            <dd>Both Local Facility Date &amp; Time and UTC Audit Timestamp</dd>
          </div>
          <div>
            <dt>Platform Attribution</dt>
            <dd>Executed Using CYVRA MOBILE v3.0.0 — CYVORIQ Solutions</dd>
          </div>
        </dl>
      </div>

      <h2 id="reports-page-table">The Complete 5-Report Suite</h2>
      <div
        className="table-wrapper"
        role="region"
        tabIndex={0}
        aria-labelledby="reports-page-table"
      >
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Report Name</th>
              <th scope="col">Stage</th>
              <th scope="col">Audit Scope &amp; Evidence</th>
            </tr>
          </thead>
          <tbody>
            {reportRows.map(([code, name, stage, scope]) => (
              <tr key={code}>
                <th scope="row" data-label="Code">
                  <span className="code-pill">{code}</span>
                </th>
                <td data-label="Report" className="cell-strong">
                  {name}
                </td>
                <td data-label="Stage">{stage}</td>
                <td data-label="Audit Scope">{scope}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="callout">
        Pre-erasure verification reports (001 &amp; 002) never claim
        sanitization — erasure proof is issued strictly in 003 and sealed upon
        post-reboot verification in 005.
      </p>

      <Link href="/create-account" className="btn btn-primary">
        Create an Account to Access Your Workspace
      </Link>
    </Page>
  );
}

export function StationPage() {
  return (
    <Page
      kicker="WINDOWS x64 WORKSTATION · v3.0.0"
      title="CYVRA Station — High-Throughput 50-Slot Android Processing"
      lead="A dedicated Windows 10/11 (x64) desktop workstation engineered to orchestrate up to 50 Android smartphones and tablets concurrently across high-volume refurbishment and ITAD floors."
    >
      <Photo
        src="/media/07-cyvra-mobile-station-workflow.jpg"
        alt="CYVRA Mobile 50-slot enterprise Android workstation bench with USB docking rack and monitoring dashboard"
        className="photo"
        width={1280}
        height={720}
      />

      <h2>Engineered for Real Floor Operations</h2>
      <div className="card-grid three">
        <article className="soft-card">
          <h3>50 Independent Parallel Slots</h3>
          <p>
            Dedicated concurrent execution across <code>CYVRA.01</code>–
            <code>CYVRA.50</code>. Scanning or resetting an older device never
            blocks throughput on the other 49 USB ports.
          </p>
        </article>
        <article className="soft-card">
          <h3>Offline-Resilient 12-Hour Shifts</h3>
          <p>
            Once activated and Company Email OTP-authorized for the shift,
            multi-device diagnostics, wiping, PDF sealing, and offline AI
            guidance continue uninterrupted if workshop Wi-Fi drops.
          </p>
        </article>
        <article className="soft-card">
          <h3>Built-In Ask CYVRA AI &amp; Tooltips</h3>
          <p>
            Every tab, button, lock indicator, and status pill carries a
            plain-English hover explanation backed by Step 2&apos;s interactive
            Ask CYVRA AI troubleshooter.
          </p>
        </article>
        <article className="soft-card">
          <h3>Hash-Chained Credit Ledger</h3>
          <p>
            Step 7 records every scan credit debit and operational event in a
            cryptographically chained local ledger that detects missing lines or
            file tampering immediately.
          </p>
        </article>
        <article className="soft-card">
          <h3>SHA-256 Verified Auto-Updater</h3>
          <p>
            Checks CYVORIQ&apos;s signed release manifest for verified desktop
            upgrades without interrupting in-progress bench batches.
          </p>
        </article>
        <article className="soft-card">
          <h3>Zero-PII Fleet Playbook Sync</h3>
          <p>
            Sync newly learned multi-OEM Android strategy improvements across
            workstations in one click while keeping device serials and user data
            strictly on-premise.
          </p>
        </article>
      </div>

      <p className="callout">
        Installer access and licence activation are managed directly inside your
        verified CYVRA Customer Workspace after licence issuance.
      </p>

      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Request Workstation Licence
        </Link>
        <Link href="/how-it-works" className="btn btn-ghost">
          See 7-Page Workstation Flow
        </Link>
      </div>
    </Page>
  );
}

export function EnterprisePage() {
  return (
    <Page
      kicker="CYVRA ENTERPRISE"
      title="Multi-Facility Governance & Fleet-Wide AI Learning"
      lead="Scale consistent verification, OTP shift accountability, and self-learning multi-OEM playbooks across distributed refurbishment centers, ITAD hubs, and corporate IT depots."
    >
      <div className="card-grid two">
        <article className="soft-card">
          <h3>Centralized Company Email OTP Governance</h3>
          <p>
            Every workstation shift is authorized exclusively through the
            licensed customer company&apos;s registered email, stamping facility
            codes, ISO/R2v3/GSTIN identifiers, and technician approval refs onto
            every PDF.
          </p>
        </article>
        <article className="soft-card">
          <h3>Fleet-Wide Zero-PII Playbook Learning</h3>
          <p>
            When Workstation #1 discovers a winning fallback strategy on a new
            Android 16/17 OEM update, anonymized strategy stats sync to every
            other bench in your fleet via one click.
          </p>
        </article>
      </div>

      <h2>Roadmap Disclosure: OEM-Authorized &amp; UEM Paths</h2>
      <p>
        Deeper enterprise UEM and direct OEM-authorized integrations (such as
        proprietary OEM enterprise APIs) are maintained as a separate future
        capability roadmap. CYVORIQ Solutions does not claim Knox certification,
        Samsung Authorized status, or any OEM partnership not formally held.
      </p>

      <Link href="/contact" className="btn btn-primary">
        Contact Enterprise Onboarding
      </Link>
    </Page>
  );
}

export function IndustriesPage() {
  return (
    <Page
      kicker="INDUSTRIES"
      title="AI-Enabled Evidence for Every Mobile Device Lifecycle"
      lead="Purpose-built for high-throughput commercial teams handling mixed Android fleets under strict buyer, corporate, and audit expectations."
    >
      <Photo
        src="/media/08-cyvra-mobile-enterprise-device-lifecycle.webp"
        alt="Enterprise refurbishment and ITAD device-processing floor"
        className="photo"
        width={1280}
        height={720}
      />
      <div className="card-grid four">
        {[
          [
            "Refurbishment",
            "Verify incoming mixed-OEM stock, document hardware & app state, and certify zero-touch erasure before resale.",
          ],
          [
            "IT Asset Disposition",
            "Deliver OTP-verified shift records, NIST SP 800-88 cryptographic erasure logs, and 5 corporate-stamped PDFs.",
          ],
          [
            "Buyback & Trade-In",
            "Capture non-invasive hardware telemetry and optional 14-point physical grading for consistent valuation.",
          ],
          [
            "Wholesale & Distribution",
            "Process up to 50 devices concurrently per station with per-unit handover documentation.",
          ],
          [
            "Retail & Telecom",
            "Let store and depot staff process unfamiliar Android brands on Day 1 using Ask CYVRA AI.",
          ],
          [
            "Repair & Service",
            "Document pre-service and post-service hardware evidence without accessing customer photos or messages.",
          ],
          [
            "Enterprise IT",
            "Standardize employee handset offboarding and redeployment with full facility and operator attribution.",
          ],
          [
            "Insurance & Claims",
            "Pair automated hardware verification with signed 14-point physical attestation reports.",
          ],
        ].map(([title, copy]) => (
          <article key={title} className="soft-card">
            <h3>{title}</h3>
            <p>{copy}</p>
          </article>
        ))}
      </div>
      <div className="band-action">
        <Link href="/create-account" className="btn btn-primary">
          Get Started With CYVRA Mobile
        </Link>
      </div>
    </Page>
  );
}

export function AboutPage() {
  return (
    <Page
      kicker="COMPANY · CYVORIQ SOLUTIONS PVT. LTD."
      title="Building AI-Enabled Evidence for the Global Technology Lifecycle"
      lead="CYVRA Mobile is engineered in India by CYVORIQ Solutions Pvt. Ltd. to make every mobile device decision faster to execute, easier to audit, and impossible to guess."
    >
      <p>
        Refurbishers, ITAD processors, and enterprise IT teams handle millions
        of diverse Android devices every year across dozens of manufacturer
        skins and OS versions. CYVORIQ Solutions combines practical bench
        engineering with responsible, privacy-firewalled AI so organizations can
        verify hardware, sanitize data silently, and prove every outcome with
        cryptographic clarity.
      </p>
      <div className="card-grid three">
        <article className="soft-card">
          <h3>Evidence Before Claims</h3>
          <p>
            Every report documents exactly what was verified, what was
            unavailable, and which OTP-authorized operator performed the work.
          </p>
        </article>
        <article className="soft-card">
          <h3>Responsible AI Engineering</h3>
          <p>
            Ask CYVRA AI accelerates multi-OEM bench work while obeying strict
            Zero-PII filtering and a hard-coded 6-action safety boundary.
          </p>
        </article>
        <article className="soft-card">
          <h3>Built in India for the World</h3>
          <p>
            Engineered for real workshop bandwidth, offline resilience, and
            mixed Android fleets across global reuse and ITAD operations.
          </p>
        </article>
      </div>
      <p className="site-markline">Know Every Device. Prove Every Decision.</p>
      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Account
        </Link>
        <Link href="/contact" className="btn btn-ghost">
          Contact CYVORIQ
        </Link>
      </div>
    </Page>
  );
}

export function ResourcesPage() {
  const guides = [
    [
      "End-to-End Application Workflow",
      "Step-by-step visual guide from Company Registration & OTP Shift Gate through 50-device processing and 5 PDFs.",
      "/how-it-works",
    ],
    [
      "Ask CYVRA AI & 4-Layer OEM Engine",
      "Plain-English guide to offline ML fingerprinting, self-healing fallbacks, Zero-PII fleet sync, and 6 safe actions.",
      "/#ask-cyvra-ai",
    ],
    [
      "Non-Invasive Device Verification & Compatibility",
      "Hardware telemetry, Primary User App Inventory, and multi-OEM Android 8–16 compatibility details.",
      "/device-verification",
    ],
    [
      "Zero-Touch Cryptographic Sanitization",
      "Device Owner silent wiping, Live Auto-Watcher, audited fallback paths, and post-reboot closure.",
      "/sanitization",
    ],
    [
      "5 Corporate-Stamped SHA-256 PDF Reports",
      "Breakdown of 001 HW_SCAN through 005 DEVICE_CLOSURE_REPORT and mandatory corporate attribution headers.",
      "/reports",
    ],
    [
      "CYVRA Station Windows x64 Architecture",
      "50-slot parallel bench design, 12-hour offline shift resilience, and hash-chained local credit ledger.",
      "/station",
    ],
    [
      "Frequently Asked Questions",
      "Direct answers on AI security guardrails, OTP governance, privacy, compatibility, and compliance scope.",
      "/faq",
    ],
  ] as const;

  return (
    <Page
      kicker="RESOURCES & DOCUMENTATION"
      title="Product Guides & Technical Overview"
      lead="Plain-English documentation covering CYVRA Mobile v3.0.0 architecture, AI capabilities, multi-OEM preparation, and enterprise audit reporting."
    >
      <div className="card-grid two">
        {guides.map(([title, copy, href]) => (
          <article key={title} className="soft-card resource-card">
            <h3>{title}</h3>
            <p>{copy}</p>
            <Link href={href} className="resource-link">
              Read guide →
            </Link>
          </article>
        ))}
      </div>
    </Page>
  );
}

export function FaqPage() {
  const items = [
    [
      "What is CYVRA Mobile v3.0.0?",
      "CYVRA Mobile v3.0.0 is CYVORIQ Solutions' AI-enabled Windows desktop workstation for parallel multi-OEM Android verification, zero-touch cryptographic sanitization, 12-hour Company Email OTP shift authorization, and 5 corporate-stamped SHA-256 PDF reports.",
    ],
    [
      "How does Ask CYVRA AI work on our bench?",
      "Ask CYVRA AI combines offline ML device fingerprinting, a 16-strategy silent self-healing engine, Zero-PII fleet playbook sync, and an interactive AI copilot (Cloud Gemini online + built-in Offline Multi-OEM Expert Engine). It turns OEM errors into plain-English menu paths and safe one-click recovery buttons.",
    ],
    [
      "Can Ask CYVRA AI leak device serials, IMEIs, or customer emails?",
      "No. A strict Zero-PII firewall on both the workstation and server strips all identifiers before any telemetry or AI query is sent. Only generic OEM family, Android API number, and technical error codes are used.",
    ],
    [
      "How does Step 1 Company Email OTP shift authorization work?",
      "Before Steps 3–6 unlock, the workstation sends a 6-digit OTP strictly to the licensed customer company's registered email address. Once verified, the shift unlocks for 12 hours (offline-resilient) and stamps your customer company, facility location, technician ID, and approval reference onto all 5 PDFs.",
    ],
    [
      "How many Android devices can CYVRA Mobile process simultaneously?",
      "CYVRA Mobile supports up to 50 smartphones and tablets in true parallel across independent workstation slots (CYVRA.01–CYVRA.50), with flexible scan licence slabs (1, 5, 10, 25, or 50).",
    ],
    [
      "Which Android brands and OS versions are supported?",
      "CYVRA Mobile supports Android 8 through Android 16 across Samsung (One UI), OPPO / OnePlus / Realme (ColorOS), Xiaomi / Redmi / POCO (HyperOS & MIUI), Vivo / iQOO (Funtouch OS), Google Pixel, and Motorola. Deeper OEM-authorized / Knox integration is a separate future roadmap item; we do not claim Samsung Authorized.",
    ],
    [
      "Does CYVRA Mobile bypass PINs, passwords, patterns, or FRP locks?",
      "No. CYVRA Mobile operates strictly within legitimate device access and never bypasses PINs, passwords, patterns, Factory Reset Protection (FRP), or bootloader security controls.",
    ],
    [
      "Does CYVRA Mobile ever access personal photos, contacts, or messages?",
      "No. CYVRA collects hardware telemetry, application inventories, and erasure verification without ever reading, previewing, copying, or uploading personal user files.",
    ],
    [
      "What are the 5 PDF reports generated by CYVRA Mobile v3.0.0?",
      "001 HW_SCAN (hardware verification), 002 APP_SCAN (complete Primary User app inventory), 003 SANITIZATION_AUDIT (cryptographic erasure record), 004 OPERATOR_ATTESTATION (optional 14-point physical check with vector seal), and 005 DEVICE_CLOSURE_REPORT (final post-wipe handover certificate).",
    ],
    [
      "What happens if workshop internet drops during a 50-phone batch?",
      "Once activated and OTP-authorized for the 12-hour shift, scanning, zero-touch sanitization, PDF generation, hash-chained ledger logging, and CYVRA's offline ML & Multi-OEM Expert Engine continue seamlessly without internet.",
    ],
    [
      "Does every unavailable test mean hardware failure?",
      "No. CYVRA distinguishes verified, unavailable, unsupported, access-limited, and failed results so reports remain transparent and audit-honest.",
    ],
    [
      "Is CYVRA Mobile a government certification platform?",
      "No. CYVRA Mobile is enterprise technology and evidence software. It does not constitute government certification, legal advice, or a guarantee of regulatory compliance.",
    ],
  ] as const;

  return (
    <Page
      kicker="FREQUENTLY ASKED QUESTIONS"
      title="Questions, Answered Plainly"
      lead="Clear answers covering Ask CYVRA AI, Company Email OTP governance, 50-device parallelism, multi-OEM Android support, privacy, and enterprise reports."
    >
      <dl className="faq-list">
        {items.map(([q, a]) => (
          <div key={q} className="faq-item">
            <dt>{q}</dt>
            <dd>{a}</dd>
          </div>
        ))}
      </dl>
      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Account
        </Link>
        <Link href="/contact" className="btn btn-ghost">
          Talk to Our Team
        </Link>
      </div>
    </Page>
  );
}

export function ContactPage() {
  return (
    <Page
      kicker="CONTACT & ONBOARDING"
      title="Get Started With CYVORIQ Solutions"
      lead="Ready to deploy CYVRA Mobile v3.0.0 across your refurbishment, ITAD, buyback, or enterprise IT bench? Start directly through your verified customer workspace."
    >
      <div className="card-grid two">
        <article className="soft-card">
          <h3>1. Create Your Corporate Account</h3>
          <p>
            Register using your official company email address. That email
            becomes your locked licence delivery and Step 1 Company OTP
            authorization address.
          </p>
        </article>
        <article className="soft-card">
          <h3>2. Select Your Licence Slab &amp; Submit Request</h3>
          <p>
            Inside your workspace, choose your scan slab (1, 5, 10, 25, or 50
            devices), enter your Indian PIN and facility details, and submit
            your request directly to CYVORIQ Solutions for review and key
            issuance.
          </p>
        </article>
      </div>

      <p className="callout">
        Already have a CYVRA Mobile account? Sign in to check licence status,
        download published workstation builds, and review your frozen device
        reports.
      </p>

      <div className="hero-ctas">
        <Link href="/create-account" className="btn btn-primary">
          Create Your Account
        </Link>
        <Link href="/sign-in" className="btn btn-ghost">
          Sign In to Workspace
        </Link>
      </div>
    </Page>
  );
}

export function LegalPage(props: { title: string }) {
  return (
    <Page
      kicker="LEGAL & GOVERNANCE · CYVORIQ SOLUTIONS PVT. LTD."
      title={props.title}
      lead="Operational terms, privacy boundaries, and compliance scope governing CYVRA Mobile v3.0.0."
    >
      <div className="card-grid two">
        <article className="soft-card">
          <h3>Privacy-First &amp; Zero-PII Architecture</h3>
          <p>
            CYVRA Mobile collects structured technical device telemetry and
            audit evidence without reading, copying, or uploading personal
            photos, contacts, messages, or private user files. Optional fleet
            intelligence and Ask CYVRA AI queries strictly strip all serial
            numbers, IMEIs, and customer emails before transmission.
          </p>
        </article>
        <article className="soft-card">
          <h3>Account &amp; Licence Separation</h3>
          <p>
            CYVRA Mobile accounts on cyvoriq.co.in are separate from Windows
            Erase (cyvra.co.in) accounts. Licence keys and Step 1 shift OTPs are
            delivered strictly to the licensed customer company&apos;s verified
            registered email address.
          </p>
        </article>
      </div>

      <p className="callout warn">
        CYVRA Mobile is enterprise technology and evidence software developed by
        CYVORIQ Solutions Pvt. Ltd. Use of CYVRA Mobile does not by itself
        constitute government certification, legal advice, or a guarantee of
        compliance with any specific law or regulation.
      </p>
    </Page>
  );
}
