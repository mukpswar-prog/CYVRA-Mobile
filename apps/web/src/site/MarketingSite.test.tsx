import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Layout } from "./Layout";
import { Home } from "./Home";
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
} from "./Pages";

const join = (parts: string[], sep: string) => parts.join(sep);

const FORBIDDEN_TOKENS = [
  join(["NIST", "SP", "800", "88"], "_"),
  join(["SUCCESS", "VERIFIED"], "_"),
  join(["CYVRA", "CERT"], "-"),
  join(["100%", "clean"], " "),
  join(["device", "is", "perfect"], " "),
];

const OBSOLETE_STRINGS = [
  "Gate G9",
  "not available to download",
  "not live yet",
  "This is a placeholder",
  "1 is frozen",
  "SECUREER",
  "These pages will grow into an SEO",
];

afterEach(() => {
  cleanup();
});

describe("CYVORIQ public marketing website v3.0.0", () => {
  it("highlights AI-Enabled capabilities, Ask CYVRA AI, End-to-End journey, and 5 corporate PDFs on Home", () => {
    render(
      <Layout>
        <Home />
      </Layout>,
    );

    expect(screen.getByText(/AI-Enabled · CYVRA Mobile v3\.0\.0/i)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Meet Ask CYVRA AI/i })).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: /From Company Registration to 5 Corporate-Stamped PDF Reports/i,
      }),
    ).toBeTruthy();

    // Verify all 4 upgraded studio images are referenced cleanly
    const images = Array.from(document.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    expect(images).toContain("/media/09-cyvra-end-to-end-journey.jpg");
    expect(images).toContain("/media/10-cyvra-ai-adaptive-engine.jpg");
    expect(images).toContain("/media/07-cyvra-mobile-station-workflow.jpg");
    expect(images).toContain("/media/02-cyvra-mobile-device-verification.jpg");

    // Verify all 5 corporate-stamped PDF codes appear
    for (const code of ["HW_SCAN PDF", "APP_SCAN PDF", "SANITIZATION_AUDIT PDF", "OPERATOR_ATTESTATION PDF", "DEVICE_CLOSURE_REPORT PDF"]) {
      expect(screen.getByText(code)).toBeTruthy();
    }
  });

  it("preserves all primary navigation links, dropdown toggle/Escape, and footer links", () => {
    render(
      <Layout>
        <Home />
      </Layout>,
    );

    const header = screen.getByRole("banner");
    const nav = within(header).getByRole("navigation", { name: "Primary" });
    for (const label of ["Home", "Platform", "CYVRA Station", "Industries", "Resources"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeTruthy();
    }
    expect(within(header).getByRole("link", { name: "Get Started" })).toBeTruthy();

    const dropBtn = within(nav).getByRole("button", { name: "How It Works" });
    expect(dropBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(dropBtn);
    expect(dropBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dropBtn.getAttribute("aria-expanded")).toBe("false");

    const footer = screen.getByRole("contentinfo");
    for (const label of [
      "Device Verification",
      "Sanitization",
      "Reports",
      "Create Account",
      "Sign In",
      "Privacy Policy",
      "Terms of Use",
      "Licence Terms",
      "Cookie Policy",
    ]) {
      expect(within(footer).getByRole("link", { name: label })).toBeTruthy();
    }
  });

  it("contains zero forbidden governance tokens and zero obsolete placeholders across all public pages", () => {
    const pages = [
      <Home key="home" />,
      <PlatformPage key="platform" />,
      <HowItWorksPage key="how" />,
      <DeviceVerificationPage key="verify" />,
      <SanitizationPage key="sanitize" />,
      <ReportsPage key="reports" />,
      <StationPage key="station" />,
      <EnterprisePage key="enterprise" />,
      <IndustriesPage key="industries" />,
      <AboutPage key="about" />,
      <ResourcesPage key="resources" />,
      <FaqPage key="faq" />,
      <ContactPage key="contact" />,
      <LegalPage key="legal" title="Privacy Policy" />,
    ];

    for (const page of pages) {
      const { unmount } = render(<Layout>{page}</Layout>);
      const text = document.body.textContent ?? "";
      for (const token of FORBIDDEN_TOKENS) {
        expect(text).not.toContain(token);
      }
      for (const obsolete of OBSOLETE_STRINGS) {
        expect(text).not.toContain(obsolete);
      }
      unmount();
    }
  });
});
