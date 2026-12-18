import { useEffect, useState } from "react";
import { api } from "./api";
import { Layout } from "./site/Layout";
import { Home } from "./site/Home";
import {
  AboutPage,
  ContactPage,
  DeviceVerificationPage,
  EnterprisePage,
  FaqPage,
  HowItWorksPage,
  IndustriesPage,
  LegalPage,
  PlatformPage,
  ReportsPage,
  ResourcesPage,
  SanitizationPage,
  StationPage,
} from "./site/Pages";
import { AdminApp } from "./admin/AdminApp";
import { isAdminHost } from "./site/hosts";
import { usePath } from "./site/router";
import { WorkspaceApp } from "./site/WorkspaceApp";

interface RouteMeta {
  title: string;
  description: string;
}

const DEFAULT_META: RouteMeta = {
  title:
    "CYVRA Mobile v3.0.0 | AI-Enabled Android Verification, Zero-Touch Sanitization & Audit Reports",
  description:
    "CYVRA Mobile v3.0.0 by CYVORIQ Solutions is an AI-enabled Windows desktop workstation for parallel multi-OEM Android verification, zero-touch cryptographic sanitization, 12-hour company OTP shift governance, and 5 corporate-stamped SHA-256 PDF reports.",
};

const ROUTE_META: Record<string, RouteMeta> = {
  "/": DEFAULT_META,
  "/platform": {
    title: "AI-Enabled Mobile Device Lifecycle Platform | CYVRA Mobile v3.0.0",
    description:
      "Explore CYVRA Mobile v3.0.0: 4-Layer Adaptive OEM Intelligence (Ask CYVRA AI), 50-device parallel Android 8–16 processing, Company Email OTP shift gating, and 5 SHA-256 corporate PDFs.",
  },
  "/how-it-works": {
    title: "How CYVRA Mobile Works | End-to-End Registration to 5 PDF Reports",
    description:
      "Visual end-to-end blueprint of CYVRA Mobile v3.0.0 from corporate account registration and 12-hour Company Email OTP shift authorization through AI pre-check, 50-phone parallel scan, zero-touch erasure, and 5 corporate-stamped PDFs.",
  },
  "/device-verification": {
    title: "Non-Invasive Android Verification & App Inventory | CYVRA Mobile",
    description:
      "Verify up to 50 sealed Android 8–16 smartphones and tablets in parallel over USB with complete Primary User app inventories and zero access to personal photos, contacts, or messages.",
  },
  "/sanitization": {
    title: "Zero-Touch Android Sanitization & Post-Reset Closure | CYVRA Mobile",
    description:
      "Controlled zero-touch cryptographic erasure aligned with NIST SP 800-88, Live Auto-Watcher Device Owner enrollment, audited multi-OEM fallback, and automatic post-reboot verification.",
  },
  "/reports": {
    title: "5 Corporate-Stamped SHA-256 Device Audit PDFs | CYVRA Mobile",
    description:
      "Review CYVRA Mobile's 5 tamper-evident corporate PDFs (001 HW_SCAN through 005 DEVICE_CLOSURE_REPORT) stamped with customer company, facility location, OTP-verified technician ID, and dual timestamps.",
  },
  "/station": {
    title: "CYVRA Station | 50-Slot Parallel Windows x64 Workstation",
    description:
      "High-throughput Windows x64 workstation orchestrating up to 50 Android devices concurrently with offline-resilient 12-hour shifts, Ask CYVRA AI, and a hash-chained credit ledger.",
  },
  "/enterprise": {
    title: "Enterprise Multi-Facility Governance & Fleet AI Sync | CYVRA Mobile",
    description:
      "Scale Company Email OTP shift accountability and Zero-PII Fleet Playbook Sync across distributed refurbishment, ITAD, and enterprise IT depots.",
  },
  "/industries": {
    title: "Industries | Refurbishment, ITAD, Buyback & Enterprise IT | CYVRA Mobile",
    description:
      "AI-enabled mobile device verification, zero-touch erasure, and corporate audit reporting tailored for refurbishers, ITAD processors, buyback teams, telecoms, and enterprise IT.",
  },
  "/company": {
    title: "CYVORIQ Solutions Pvt. Ltd. | AI-Enabled Evidence Engineering",
    description:
      "Built in India by CYVORIQ Solutions Pvt. Ltd. for global refurbishment, ITAD, and mobile device lifecycle operations.",
  },
  "/about": {
    title: "CYVORIQ Solutions Pvt. Ltd. | AI-Enabled Evidence Engineering",
    description:
      "Built in India by CYVORIQ Solutions Pvt. Ltd. for global refurbishment, ITAD, and mobile device lifecycle operations.",
  },
  "/resources": {
    title: "Guides & Technical Resources | CYVRA Mobile v3.0.0",
    description:
      "Plain-English product guides covering Ask CYVRA AI, multi-OEM Android 8–16 preparation, zero-touch sanitization, and corporate SHA-256 PDF reporting.",
  },
  "/faq": {
    title: "Frequently Asked Questions | CYVRA Mobile v3.0.0",
    description:
      "Answers on Ask CYVRA AI safety guardrails, Zero-PII fleet sync, Company Email OTP shift authorization, 50-device parallelism, privacy, and compliance boundaries.",
  },
  "/contact": {
    title: "Contact & Enterprise Onboarding | CYVORIQ Solutions",
    description:
      "Create your CYVRA Mobile corporate account to request a workstation licence (1, 5, 10, 25, or 50 scan slabs) and onboard your facility.",
  },
  "/privacy": {
    title: "Privacy Policy | CYVRA Mobile — CYVORIQ Solutions",
    description:
      "Privacy-first, Zero-PII architecture and personal data non-access policy for CYVRA Mobile.",
  },
  "/terms": {
    title: "Terms of Use | CYVRA Mobile — CYVORIQ Solutions",
    description: "Operational terms of use and compliance scope for CYVRA Mobile.",
  },
  "/licence": {
    title: "Licence Terms | CYVRA Mobile — CYVORIQ Solutions",
    description:
      "Workstation licensing, Company Email OTP authorization, and account governance terms for CYVRA Mobile.",
  },
  "/cookies": {
    title: "Cookie Policy | CYVRA Mobile — CYVORIQ Solutions",
    description: "Session and cookie disclosure for cyvoriq.co.in.",
  },
  "/create-account": {
    title: "Create Your CYVRA Mobile Account | CYVORIQ Solutions",
    description:
      "Register your corporate workspace to request a CYVRA Mobile v3.0.0 workstation licence.",
  },
  "/sign-in": {
    title: "Sign In | CYVRA Mobile Workspace",
    description:
      "Sign in to your CYVRA Mobile customer workspace to manage licences, builds, and device reports.",
  },
};

function setMetaTag(selector: string, content: string) {
  const el = document.querySelector(selector);
  if (el) el.setAttribute("content", content);
}

export function App() {
  const path = usePath();
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const meta = ROUTE_META[path] ?? DEFAULT_META;
    const canonicalPath = path === "/about" ? "/company" : path;
    const canonicalUrl = `https://cyvoriq.co.in${canonicalPath === "/" ? "/" : canonicalPath}`;

    document.title = meta.title;
    setMetaTag('meta[name="description"]', meta.description);
    setMetaTag('meta[property="og:title"]', meta.title);
    setMetaTag('meta[property="og:description"]', meta.description);
    setMetaTag('meta[property="og:url"]', canonicalUrl);
    setMetaTag('meta[name="twitter:title"]', meta.title);
    setMetaTag('meta[name="twitter:description"]', meta.description);

    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", canonicalUrl);
  }, [path]);

  useEffect(() => {
    api
      .me()
      .then((result) => setSignedIn(Boolean(result.user)))
      .catch(() => setSignedIn(false));
  }, [path]);

  if (isAdminHost()) return <AdminApp />;
  if (path === "/create-account") return <WorkspaceApp mode="register" />;
  if (path === "/sign-in" || path === "/verify-email") {
    return <WorkspaceApp mode="signin" />;
  }
  if (path === "/dashboard" || path === "/devices" || path === "/settings") {
    return <WorkspaceApp mode="dashboard" />;
  }

  let page = <Home />;
  if (path === "/platform") page = <PlatformPage />;
  else if (path === "/how-it-works") page = <HowItWorksPage />;
  else if (path === "/device-verification") page = <DeviceVerificationPage />;
  else if (path === "/sanitization") page = <SanitizationPage />;
  else if (path === "/reports") page = <ReportsPage />;
  else if (path === "/station") page = <StationPage />;
  else if (path === "/enterprise") page = <EnterprisePage />;
  else if (path === "/industries") page = <IndustriesPage />;
  else if (path === "/company" || path === "/about") page = <AboutPage />;
  else if (path === "/resources") page = <ResourcesPage />;
  else if (path === "/faq") page = <FaqPage />;
  else if (path === "/contact") page = <ContactPage />;
  else if (path === "/privacy") page = <LegalPage title="Privacy Policy" />;
  else if (path === "/terms") page = <LegalPage title="Terms of Use" />;
  else if (path === "/licence") page = <LegalPage title="Licence Terms" />;
  else if (path === "/cookies") page = <LegalPage title="Cookie Policy" />;
  else if (path !== "/") page = <Home />;

  return <Layout signedIn={signedIn}>{page}</Layout>;
}
