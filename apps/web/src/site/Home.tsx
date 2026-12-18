import { Link } from "./router";
import { Photo } from "./Photo";
import { ProcessJourney } from "./ProcessJourney";

const trust = [
  "AI-Enabled Multi-OEM Engine (Android 8–16)",
  "Up to 50 Androids in True Parallel",
  "Company Email OTP Shift Authorization",
  "5 Corporate-Stamped SHA-256 PDF Reports",
];

const idea = [
  [
    "01 · AUTHORIZE & VERIFY",
    "Lock every shift to an OTP-verified technician from the licensed customer company and capture real hardware and app evidence before erasing.",
  ],
  [
    "02 · AI-GUIDED EXECUTION",
    "Handle Samsung, OPPO, Xiaomi, Vivo, Pixel, and Motorola devices side-by-side with self-healing multi-OEM intelligence and Ask CYVRA AI.",
  ],
  [
    "03 · PROVE & HANDOVER",
    "Deliver up to 5 tamper-evident SHA-256 PDFs stamped with customer company, facility location, technician approval ID, and dual local/UTC timestamps.",
  ],
] as const;

const aiLayers = [
  [
    "01",
    "Offline ML Fingerprinting",
    "100% Offline",
    "Instantly identifies brand, model family, OEM skin (One UI, ColorOS, HyperOS, Funtouch, Stock), and Android API 8–16, selecting the highest-success strategy with a live ML Confidence %.",
  ],
  [
    "02",
    "Silent Self-Healing Engine",
    "16 Audited Strategies",
    "When an OS update alters telemetry or enrollment rules, CYVRA automatically executes the next signed safe fallback in milliseconds and records the winning fix locally for future devices.",
  ],
  [
    "03",
    "Zero-PII Fleet Playbook Sync",
    "Privacy-Firewalled",
    "One-click Sync Fleet Playbooks shares strictly anonymized technical strategy stats across workstations — serials, IMEIs, emails, and user accounts never leave your bench.",
  ],
  [
    "04",
    "Ask CYVRA AI Copilot",
    "Cloud Gemini + Offline Engine",
    "Translates cryptic Android errors into plain-English root causes, exact handset menu paths, and one-click recovery buttons — falling back seamlessly to CYVRA's offline expert engine if Wi-Fi drops.",
  ],
] as const;

const safeActions = [
  "Open Accounts Screen on Phone",
  "Open Developer Options on Phone",
  "Re-Check Device Readiness",
  "Auto-Enroll Zero-Touch Agent",
  "Re-Deploy CYVRA Agent (Adaptive)",
  "Recover ADB Session Safely",
];

const aiComparison = [
  [
    "Brand-new Android 16 or unfamiliar OEM arrives on bench",
    "Technician pauses batch, searches forums/YouTube, escalates to IT (15–30 min lost per handset)",
    "1 click on Ask CYVRA AI returns exact OEM menu path + one-click phone screen opener in seconds",
  ],
  [
    "New junior operator starts on a multi-brand shift",
    "Requires weeks of training across Samsung, OPPO ColorOS, Xiaomi HyperOS, and Vivo menus",
    "Built-in Setup Guide, hover tooltips, and Ask CYVRA AI let new staff run compliant wipes on Day 1",
  ],
  [
    "Mixed 50-device batch across 6 Android brands",
    "High failure rates, cross-device port hangs, and wasted scan credits on unprepared devices",
    "Step 3 Pre-Check (0 credits) + Live Auto-Watcher resolves blockers before spending a single credit",
  ],
  [
    "Enterprise ITAD, R2v3 & ISO audit scrutiny",
    "Risk of technicians using unofficial workarounds, unverified operator names, or incomplete evidence",
    "Company Email OTP gate + Zero-PII + 6 Safe Actions allowlist + Zero FRP bypass deliver defensible audits",
  ],
] as const;

const domains = [
  [
    "01",
    "Device Identity",
    "Verified manufacturer, model, OS version, OEM skin, security patch level, and available device identifiers.",
  ],
  [
    "02",
    "Physical Condition",
    "Optional 14-point technician physical grading covering glass, casing, battery swelling, ports, speakers, lenses, and tamper seals.",
  ],
  [
    "03",
    "Hardware Telemetry",
    "Non-invasive checks across supported processors, displays, cameras, audio paths, and onboard sensors via CYVRA's signed Hardware Agent.",
  ],
  [
    "04",
    "Application Inventory",
    "Complete Primary User installed package enumeration (user and system packages) captured cleanly prior to sanitization.",
  ],
  [
    "05",
    "Connectivity & Radio",
    "Structured verification of supported wireless, Wi-Fi, Bluetooth, cellular, and network communication capabilities.",
  ],
  [
    "06",
    "Power & Storage",
    "Verified battery health indicators, charging metrics, internal storage capacity, and file-based encryption (FBE) state.",
  ],
  [
    "07",
    "Access & Security Scope",
    "Explicit documentation of FRP account state, Device Owner readiness, cloned profiles, and any access-related limitations.",
  ],
] as const;

const reportSuite = [
  [
    "001",
    "HW_SCAN PDF",
    "Pre-erasure verified hardware diagnostics, battery, storage, encryption state, and device identity.",
  ],
  [
    "002",
    "APP_SCAN PDF",
    "Complete pre-erasure Primary User application inventory and completeness verification across Android 8–16.",
  ],
  [
    "003",
    "SANITIZATION_AUDIT PDF",
    "Cryptographic erasure / NIST SP 800-88 sanitization execution record, method audit, and eligibility seal.",
  ],
  [
    "004",
    "OPERATOR_ATTESTATION PDF",
    "Optional 14-point human physical condition inspection bearing the official OPERATOR ATTESTED vector seal.",
  ],
  [
    "005",
    "DEVICE_CLOSURE_REPORT PDF",
    "Final end-to-end handover certificate with post-wipe verification and official DEVICE CLOSURE SEAL.",
  ],
] as const;

const industries = [
  [
    "Refurbishers",
    "Verify incoming multi-brand Android stock, document condition, and certify erasure before resale.",
  ],
  [
    "IT Asset Disposition (ITAD)",
    "Bring Company OTP governance, zero-touch sanitization, and 5 corporate-stamped PDFs to every batch.",
  ],
  [
    "Buyback & Trade-In",
    "Standardize device assessment and application inventory evidence for consistent downstream valuation.",
  ],
  [
    "Wholesale & Distribution",
    "Process up to 50 mixed Android handsets in parallel with traceable per-device handover records.",
  ],
  [
    "Retail & Service",
    "Onboard new bench technicians on Day 1 using Ask CYVRA AI and plain-English guided workflows.",
  ],
  [
    "Enterprise IT",
    "Enforce shift-level operator accountability and tamper-evident retirement records for corporate fleets.",
  ],
  [
    "Insurance & Claims",
    "Combine automated hardware evidence with optional 14-point physical attestation for claim reviews.",
  ],
  [
    "Reuse & Sustainability",
    "Extend device lifespans responsibly with clear condition records and verified cryptographic erasure.",
  ],
] as const;

const why = [
  [
    "AI-Enabled Multi-OEM Speed",
    "4-Layer Adaptive AI learns ColorOS, One UI, HyperOS, and Funtouch quirks automatically so teams never stall on rare models.",
  ],
  [
    "Company Email OTP Accountability",
    "No bench operation starts until an active technician is authorized via a 6-digit OTP sent to the licensed customer company's email.",
  ],
  [
    "50-Device True Concurrency",
    "Slots CYVRA.01 through CYVRA.50 run independently — an older slower phone never blocks the other 49 ports.",
  ],
  [
    "Privacy-First Non-Invasive Design",
    "Never reads, previews, copies, or uploads personal photos, contacts, SMS, call logs, or private user files.",
  ],
  [
    "Offline-Resilient 12-Hour Shifts",
    "Once OTP-authorized, scanning, wiping, PDF generation, and offline AI guidance continue seamlessly if workshop Wi-Fi drops.",
  ],
  [
    "5 Corporate-Stamped SHA-256 PDFs",
    "Every report carries your customer company name, facility location, verified technician approval ID, local + UTC timestamps, and cryptographic hash.",
  ],
] as const;

const faqs = [
  [
    "What makes CYVRA Mobile v3.0.0 AI-enabled?",
    "CYVRA Mobile v3.0.0 includes a 4-Layer Adaptive OEM Intelligence Engine: offline ML device fingerprinting, a 16-strategy silent self-healing engine, Zero-PII fleet playbook sync, and Ask CYVRA AI — an interactive copilot backed by Cloud Gemini and an offline Multi-OEM expert engine.",
  ],
  [
    "Can Ask CYVRA AI run unsafe commands or bypass device security?",
    "Never. Ask CYVRA AI cannot invent shell commands, root phones, unlock bootloaders, or bypass FRP. Every one-click button it suggests is strictly restricted to CYVRA's 6 hard-coded safe actions, and PII is blocked before any query leaves the workstation.",
  ],
  [
    "How does Company Email OTP shift authorization protect our audits?",
    "On Step 1 (Operator & Company), the workstation sends a 6-digit OTP strictly to the customer company's locked licence email. Verifying it unlocks Steps 3–6 for a 12-hour shift and stamps the customer company, facility location, technician ID, and approval reference onto every PDF report.",
  ],
  [
    "Does CYVRA Mobile bypass PINs, passwords, patterns, or FRP locks?",
    "No. CYVRA Mobile operates strictly within legitimate device access and supported Android capabilities. It never bypasses PINs, passwords, patterns, Factory Reset Protection (FRP), or other security controls.",
  ],
  [
    "Does CYVRA Mobile access personal photos, contacts, or messages?",
    "No. CYVRA's signed Hardware and Sanitization Agents collect technical hardware telemetry, package inventories, and erasure verification without ever reading, copying, or uploading personal user files.",
  ],
  [
    "Is CYVRA Mobile a government certification platform?",
    "No. CYVRA Mobile is enterprise technology and evidence software. Use of CYVRA does not constitute government certification, legal advice, or a guarantee of compliance with any specific law or regulation.",
  ],
] as const;

export function Home() {
  return (
    <>
      <section className="hero-block">
        <div className="hero-copy">
          <p className="ai-hero-badge">
            <span className="ai-dot" aria-hidden="true" />
            AI-Enabled · CYVRA Mobile v3.0.0
          </p>
          <h1>
            Know the Device.
            <br />
            Prove the Result.
          </h1>
          <p className="lead">
            The <strong>AI-enabled</strong> enterprise workstation for multi-OEM
            Android verification, zero-touch cryptographic sanitization, and
            corporate-stamped audit evidence — built to process up to{" "}
            <strong>50 smartphones and tablets in parallel</strong>.
          </p>
          <div className="hero-ctas">
            <Link href="/create-account" className="btn btn-primary">
              Create Account
            </Link>
            <Link href="/platform" className="btn btn-ghost">
              Explore CYVRA Mobile
            </Link>
            <Link href="/#ask-cyvra-ai" className="btn btn-ai">
              Meet Ask CYVRA AI
            </Link>
          </div>
          <p className="trust-line">
            Windows x64 Workstation · Android 8–16 Multi-OEM · Company Email OTP
            Shift Control · Privacy-First Architecture.
          </p>
        </div>
        <Photo
          src="/media/01-cyvra-mobile-hero.webp"
          alt="Smartphone and tablet in an AI-enabled CYVRA Mobile verification and sanitization workflow"
          className="photo hero-photo"
          width={1280}
          height={720}
          priority
        />
      </section>

      <ul className="trust-strip">
        {trust.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <section className="band">
        <p className="eyebrow">Built for Commercial Refurbishment &amp; ITAD</p>
        <h2>A Better Way to Understand, Erase, and Prove Every Device</h2>
        <p className="lead narrow">
          A smartphone or tablet should never move to resale, redeployment, or
          retirement on assumptions or manual spreadsheets. CYVRA Mobile v3.0.0
          unifies OTP-verified operator accountability, AI-guided multi-OEM
          diagnostics, zero-touch cryptographic erasure, and SHA-256 corporate
          PDF evidence in one guided workstation.
        </p>
        <div className="card-grid three">
          {idea.map(([title, copy]) => (
            <article key={title} className="soft-card">
              <h3>{title}</h3>
              <p>{copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="band dark ai-band" id="ask-cyvra-ai">
        <div className="ai-header">
          <p className="ai-pill-dark">
            <span className="ai-dot" aria-hidden="true" />
            AI-Enabled Adaptive OEM Intelligence
          </p>
          <h2>
            Meet Ask CYVRA AI — Self-Learning Intelligence for Mixed Android
            Benches
          </h2>
          <p className="lead narrow dark-lead">
            Every Android manufacturer moves menus, invents custom USB switches
            (ColorOS permission monitoring, Xiaomi USB security settings, One UI
            profiles), and changes behavior across Android 8–16. CYVRA&apos;s{" "}
            <strong>4-Layer Adaptive AI Engine</strong> handles those OEM
            differences automatically — so technicians never stall and never
            need to be Android engineers.
          </p>
        </div>

        <div className="ai-showcase-split">
          <Photo
            src="/media/10-cyvra-ai-adaptive-engine.jpg"
            alt="CYVRA Mobile AI-Enabled neural core orchestrating multiple Android smartphones simultaneously with safe-action verification"
            className="photo ai-hero-photo"
            width={1280}
            height={720}
          />
          <div className="ai-guardrail-box">
            <p className="eyebrow">Built-In Compliance Guardrail</p>
            <h3>AI That Solves OEM Friction — Never Breaks Security Rules</h3>
            <p>
              Ask CYVRA AI automatically reads anonymized technical context
              (brand, OEM skin, Android API, error code) and returns a
              plain-English root cause, exact handset menu path, and one-click
              fix buttons strictly locked to CYVRA&apos;s{" "}
              <strong>6 Hard-Coded Safe Actions</strong>:
            </p>
            <ul className="safe-action-grid">
              {safeActions.map((action) => (
                <li key={action}>{action}</li>
              ))}
            </ul>
            <p className="ai-security-note">
              Strict Zero-PII firewall: serial numbers, IMEIs, emails, and
              personal data are stripped on the workstation and can never be
              transmitted. Works with Cloud Gemini online and seamlessly falls
              back to CYVRA&apos;s Offline Multi-OEM Expert Engine when Wi-Fi is
              unavailable.
            </p>
          </div>
        </div>

        <div className="ai-layer-grid">
          {aiLayers.map(([num, title, badge, copy]) => (
            <article key={num} className="ai-layer-card">
              <div className="ai-layer-top">
                <span className="ai-layer-num">Layer {num}</span>
                <span className="ai-layer-tag">{badge}</span>
              </div>
              <h3>{title}</h3>
              <p>{copy}</p>
            </article>
          ))}
        </div>

        <div className="ai-roi-block">
          <h3 id="ai-roi-caption">
            How Ask CYVRA AI Cuts Bench Downtime &amp; Protects Audits
          </h3>
          <div
            className="table-wrapper dark-table-wrap"
            role="region"
            tabIndex={0}
            aria-labelledby="ai-roi-caption"
          >
            <table className="data-table dark-table">
              <thead>
                <tr>
                  <th scope="col">Real-World Bench Challenge</th>
                  <th scope="col">Without Ask CYVRA AI</th>
                  <th scope="col">With Ask CYVRA AI (v3.0.0)</th>
                </tr>
              </thead>
              <tbody>
                {aiComparison.map(([challenge, withoutAi, withAi]) => (
                  <tr key={challenge}>
                    <th scope="row" data-label="Challenge">
                      {challenge}
                    </th>
                    <td data-label="Without AI">{withoutAi}</td>
                    <td data-label="With Ask CYVRA AI" className="cell-highlight">
                      {withAi}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="band alt" id="lifecycle">
        <div id="process-map" className="stack-head">
          <p className="eyebrow">Complete End-to-End Application Flow</p>
          <h2>From Company Registration to 5 Corporate-Stamped PDF Reports</h2>
          <p className="lead narrow">
            Follow the exact, audit-grade sequence built into CYVRA Mobile
            v3.0.0 — keeping Company OTP operator authorization, pre-wipe
            verification, zero-touch sanitization, and final handover closure
            clearly separated and cryptographically traceable.
          </p>
        </div>
        <ProcessJourney showCta />
      </section>

      <section className="band split">
        <Photo
          src="/media/02-cyvra-mobile-device-verification.jpg"
          alt="Non-invasive USB verification of a sealed Android smartphone and tablet connected to a CYVRA verification hub"
          className="photo"
          width={1280}
          height={720}
        />
        <div>
          <p className="eyebrow">Non-Invasive · Privacy-First Verification</p>
          <h2>Verify Up to 50 Sealed Devices Before Spending a Credit</h2>
          <p>
            Before a smartphone or tablet is refurbished, resold, redeployed, or
            retired, organizations need verified technical facts without opening
            casings or invading privacy. CYVRA Mobile v3.0.0 connects cleanly
            over USB to verify hardware telemetry and full Primary User app
            inventories — never reading, previewing, or copying personal photos,
            contacts, SMS, or messages.
          </p>
          <p>
            Step 3 (Pre-Check OEM) validates all 50 slots before any scan credit
            is debited, clearly distinguishing verified results from unavailable
            or access-limited capabilities.
          </p>
          <Link href="/device-verification" className="btn btn-primary">
            Explore Device Verification
          </Link>
        </div>
      </section>

      <section className="band alt">
        <div className="stack-head">
          <p className="eyebrow">Structured Evidence Architecture</p>
          <h2>Evidence Across Seven Device Domains</h2>
          <p className="lead narrow">
            CYVRA Mobile organizes technical diagnostics, app inventories,
            optional human physical grading, and security scope into seven
            structured evidence domains.
          </p>
        </div>
        <figure className="feature-frame">
          <Photo
            src="/media/03-cyvra-mobile-diagnostics-workspace.webp"
            alt="Device hardware domains used in CYVRA Mobile verification: camera, chip, battery, connectivity and storage"
            className="photo feature-photo"
            width={1280}
            height={720}
          />
        </figure>
        <div className="card-grid domain-grid">
          {domains.map(([n, title, copy]) => (
            <article key={n} className="soft-card">
              <span>{n}</span>
              <h3>{title}</h3>
              <p>{copy}</p>
            </article>
          ))}
        </div>
        <p className="callout">
          If evidence is unavailable on a specific device or Android API, CYVRA
          Mobile makes the limitation explicit. It never silently converts
          missing evidence into a pass or failure.
        </p>
      </section>

      <section className="band">
        <div className="split report-split">
          <div>
            <p className="eyebrow">5 Tamper-Evident Corporate PDFs</p>
            <h2>Turn Every Device Job Into Defensible Corporate Documentation</h2>
            <p>
              Every device processed through CYVRA Mobile v3.0.0 produces a
              complete, SHA-256 hashed PDF report suite saved cleanly to{" "}
              <code>Downloads\CYVRA</code>. Every document is automatically
              stamped with your licensed customer company, facility location,
              OTP-verified technician approval ID, and dual Local + UTC
              timestamps.
            </p>
            <div className="stamp-preview" aria-label="Sample corporate report attribution header">
              <div className="stamp-preview-head">
                <span className="stamp-badge">SHA-256 VERIFIED AUDIT HEADER</span>
                <span className="stamp-ref">REF: OP-2026-847291</span>
              </div>
              <dl className="stamp-grid">
                <div>
                  <dt>Activity Performed By</dt>
                  <dd>Licensed Customer Legal Entity · Facility / Bench Site ID</dd>
                </div>
                <div>
                  <dt>Authorized Technician</dt>
                  <dd>OTP-Verified Name · Employee ID · 12-Hour Shift Gate</dd>
                </div>
                <div>
                  <dt>Timestamp</dt>
                  <dd>Local Facility Date &amp; Time + UTC Audit Timestamp</dd>
                </div>
                <div>
                  <dt>Platform Attribution</dt>
                  <dd>Executed Using CYVRA MOBILE v3.0.0 — CYVORIQ Solutions</dd>
                </div>
              </dl>
            </div>
            <Link href="/reports" className="btn btn-primary">
              Explore Reports
            </Link>
          </div>
          <Photo
            src="/media/06-cyvra-mobile-device-verification-report.webp"
            alt="CYVRA corporate-stamped SHA-256 device verification and closure PDF report beside an Android smartphone"
            className="photo"
            width={1280}
            height={720}
          />
        </div>

        <div className="reports-table-section">
          <h3 id="report-suite-caption">Complete 5-Report Enterprise Evidence Suite</h3>
          <div
            className="table-wrapper"
            role="region"
            tabIndex={0}
            aria-labelledby="report-suite-caption"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Report Document</th>
                  <th scope="col">What It Proves for Enterprise Audits &amp; Buyers</th>
                </tr>
              </thead>
              <tbody>
                {reportSuite.map(([code, name, desc]) => (
                  <tr key={code}>
                    <th scope="row" data-label="Code">
                      <span className="code-pill">{code}</span>
                    </th>
                    <td data-label="Report" className="cell-strong">
                      {name}
                    </td>
                    <td data-label="Audit Proof">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="band dark split">
        <Photo
          src="/media/04-cyvra-mobile-sanitization.webp"
          alt="Zero-touch cryptographic sanitization workflow erasing mobile device keys through a controlled security boundary"
          className="photo"
          width={1280}
          height={720}
        />
        <div>
          <p className="eyebrow">Step 5 · Zero-Touch Cryptographic Erasure</p>
          <h2>Sanitization as a Controlled, Silent Lifecycle Event</h2>
          <p>
            Data sanitization should never depend on manual menu tapping or
            unverified assumptions. CYVRA Mobile v3.0.0 enrolls its signed
            Device Owner Sanitization Agent (with Live Auto-Watcher) to execute
            silent cryptographic key destruction aligned with NIST SP 800-88 —
            plus an explicitly labeled, audited multi-OEM fallback whenever an
            OEM security boundary restricts Device Owner mode.
          </p>
          <p className="site-markline light">
            OTP Authorize. Pre-Check. Scan. Zero-Touch Erase. Verify Reboot.
            Seal Closure.
          </p>
          <Link href="/sanitization" className="btn btn-primary">
            Explore Sanitization
          </Link>
        </div>
      </section>

      <section className="band split">
        <div>
          <p className="eyebrow">Automatic Post-Reset Closure</p>
          <h2>The Process Does Not End With Erasure</h2>
          <p>
            Issuing a wipe command is not the same as proving the resulting
            post-reset device state. CYVRA Mobile monitors device reboot,
            verifies the wiped state (or captures explicit Welcome-Screen OOBE
            confirmation when stock Android resets USB Debugging off), issues
            the <strong>005 DEVICE_CLOSURE_REPORT</strong> PDF, and seals the
            bench slot as <strong>Completed (Closed)</strong>.
          </p>
          <p className="chain">
            OTP Shift → Pre-Checked → Scanned → Sanitized → Post-Reset Verified
            → Closed
          </p>
          <p className="callout">
            Measured. Recorded. Hash-Chained. Never assumed.
          </p>
        </div>
        <Photo
          src="/media/05-cyvra-mobile-post-sanitization-verification.webp"
          alt="Post-sanitization verification confirming cryptographic erasure and sealing final device closure evidence"
          className="photo"
          width={1280}
          height={720}
        />
      </section>

      <section className="band dark station-band">
        <div className="station-copy">
          <p className="eyebrow">Windows x64 Desktop Workstation · Live v3.0.0</p>
          <h2>CYVRA Station &amp; 50-Slot Parallel Processing</h2>
          <p className="subhead">
            High-throughput Windows desktop engineering built for real
            production benches.
          </p>
          <p>
            CYVRA Mobile v3.0.0 runs as a dedicated Windows x64 workstation
            capable of driving up to <strong>50 Android devices in true parallel</strong>{" "}
            across slots <code>CYVRA.01</code>–<code>CYVRA.50</code>. Built with
            offline-resilient 12-hour OTP shifts, plain-English hover tooltips
            on every control, a hash-chained local credit ledger, and a built-in
            SHA-256 verified auto-updater.
          </p>
          <Link href="/station" className="btn btn-primary">
            Explore CYVRA Station
          </Link>
        </div>
        <Photo
          src="/media/07-cyvra-mobile-station-workflow.jpg"
          alt="CYVRA Mobile 50-slot enterprise Android workstation floor with multi-bay USB rack, Windows monitoring dashboard, and barcode scanner"
          className="photo station-photo"
          width={1280}
          height={720}
        />
      </section>

      <section className="band">
        <p className="eyebrow">Legitimate Access Only</p>
        <h2>Security Boundaries Are Part of the Evidence</h2>
        <p className="lead narrow">
          CYVRA Mobile operates strictly within legitimate device access and
          supported Android platform capabilities. It never bypasses PINs,
          passwords, patterns, Factory Reset Protection (FRP), or bootloader
          controls — and never reads or copies personal user files.
        </p>
        <p className="callout warn">
          No legitimate access does not automatically mean hardware failure —
          CYVRA records access state transparently for audit clarity.
        </p>
      </section>

      <section className="band alt center-band">
        <p className="eyebrow">Android 8 through Android 16</p>
        <h2>Engineered for Real-World Multi-OEM Android Diversity</h2>
        <p className="lead narrow">
          Built and adaptive across Samsung One UI, OPPO / OnePlus / Realme
          ColorOS, Xiaomi / Redmi / POCO HyperOS &amp; MIUI, Vivo / iQOO
          Funtouch OS, Google Pixel, and Motorola smartphones and tablets.
          Capability is recorded separately from test results. We do not claim
          Samsung Authorized.
        </p>
        <Link href="/device-verification" className="btn btn-ghost">
          View Compatibility
        </Link>
      </section>

      <section className="band">
        <div className="stack-head">
          <p className="eyebrow">Enterprise Sectors</p>
          <h2>Built for High-Volume Mobile Device Lifecycles</h2>
          <p className="lead narrow">
            Designed for organizations processing smartphones and tablets at
            scale that require consistent AI-assisted execution and tamper-evident
            records across shifts, technicians, and facilities.
          </p>
        </div>
        <figure className="feature-frame">
          <Photo
            src="/media/08-cyvra-mobile-enterprise-device-lifecycle.webp"
            alt="Enterprise Android processing facility in India supporting refurbishment, ITAD, and device lifecycle operations"
            className="photo feature-photo"
            width={1280}
            height={720}
          />
        </figure>
        <div className="card-grid four">
          {industries.map(([title, copy]) => (
            <article key={title} className="soft-card">
              <h3>{title}</h3>
              <p>{copy}</p>
            </article>
          ))}
        </div>
        <div className="band-action">
          <Link href="/industries" className="btn btn-ghost">
            Explore industries
          </Link>
        </div>
      </section>

      <section className="band alt">
        <p className="eyebrow">Enterprise Advantage</p>
        <h2>Why Operations Teams Choose CYVRA Mobile v3.0.0</h2>
        <div className="card-grid three">
          {why.map(([title, copy]) => (
            <article key={title} className="soft-card">
              <h3>{title}</h3>
              <p>{copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="band">
        <h2>Better Evidence Supports Responsible Technology Reuse</h2>
        <p className="lead narrow">
          Devices cannot be confidently resold or redeployed when their
          condition and erasure history are unclear. CYVRA Mobile does not claim
          environmental certification — it gives organizations verified hardware
          diagnostics and cryptographic erasure records to extend device life
          responsibly.
        </p>
        <p className="callout">
          Extend useful device life. Eliminate bench guesswork. Prove every
          handover.
        </p>
      </section>

      <section className="band alt">
        <p className="eyebrow">CYVORIQ Solutions Pvt. Ltd.</p>
        <h2>Built in India. Engineered for Global Device Operations.</h2>
        <p className="lead narrow">
          CYVRA Mobile is engineered by{" "}
          <strong>CYVORIQ Solutions Pvt. Ltd.</strong>, an Indian technology
          company building AI-enabled, evidence-led workstation software for
          modern mobile and IT asset lifecycles.
        </p>
        <p className="site-markline">
          Technology moves fast. Evidence and intelligence should move with it.
        </p>
        <Link href="/company" className="btn btn-ghost">
          About CYVORIQ
        </Link>
      </section>

      <section className="band">
        <h2>Frequently Asked Questions</h2>
        <dl className="faq-list">
          {faqs.map(([q, a]) => (
            <div key={q} className="faq-item">
              <dt>{q}</dt>
              <dd>{a}</dd>
            </div>
          ))}
        </dl>
        <div className="band-action">
          <Link href="/faq" className="btn btn-ghost">
            Full FAQ
          </Link>
        </div>
      </section>

      <section className="cta-band">
        <p className="ai-pill-dark">
          <span className="ai-dot" aria-hidden="true" />
          Ready to Deploy · CYVRA Mobile v3.0.0
        </p>
        <h2>Ready to Power Your Bench With AI-Enabled Device Evidence?</h2>
        <p>
          Create your corporate workspace account to request your CYVRA Mobile
          v3.0.0 licence (1, 5, 10, 25, or 50 scan slabs) and bring parallel
          multi-OEM verification, Ask CYVRA AI, and 5 corporate-stamped PDF
          reports to your operations.
        </p>
        <div className="hero-ctas">
          <Link href="/create-account" className="btn btn-primary">
            Create Account
          </Link>
          <Link href="/contact" className="btn btn-ghost light">
            Talk to Our Team
          </Link>
        </div>
        <p className="trust-line light">
          Built for refurbishment, ITAD, buyback, enterprise IT, and audited
          device lifecycle operations.
        </p>
      </section>
    </>
  );
}
