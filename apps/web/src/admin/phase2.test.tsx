import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminClient } from "./client";
import { AiIntelligencePage } from "./pages/AiIntelligence";
import { OemRadarPage } from "./pages/OemRadar";
import { ReleasesPage } from "./pages/Releases";
import { ReportsPage } from "./pages/Reports";
import { ShiftsPage } from "./pages/Shifts";
import { SignInPage } from "./pages/SignIn";
import { Shell } from "./shell/Shell";
import { SessionContext, visibleNav, type Session } from "./shell/session";
import { multiSheetXlsx } from "./xlsx";

function makeSession(role: Session["role"], isSuperAdmin = false): Session {
  return {
    email: "ops@cyvoriq.com",
    role,
    isSuperAdmin,
    superAdminEmail: "ceo@cyvoriq.com",
  };
}

function withSession(node: React.ReactNode, session: Session = makeSession("SUPER_ADMIN", true)) {
  return render(
    <SessionContext.Provider
      value={{
        status: "ready",
        session,
        error: null,
        reload: vi.fn(),
        signOut: vi.fn(),
      }}
    >
      {node}
    </SessionContext.Provider>,
  );
}

describe("Phase 2 Admin Console — 9-section RBAC nav, drawer, transparent logos & pages", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:mock"),
      });
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps all 9 pages across all 4 roles cleanly", () => {
    expect(visibleNav("SUPER_ADMIN").map((i) => i.id)).toEqual([
      "dashboard",
      "licences",
      "shifts",
      "ai",
      "oem",
      "reports",
      "releases",
      "staff",
      "audit",
    ]);
    expect(visibleNav("LICENCE_ADMIN").map((i) => i.id)).toEqual([
      "dashboard",
      "licences",
      "shifts",
      "ai",
      "oem",
      "reports",
      "releases",
      "staff",
      "audit",
    ]);
    expect(visibleNav("AUDITOR").map((i) => i.id)).toEqual([
      "dashboard",
      "licences",
      "shifts",
      "ai",
      "oem",
      "reports",
      "releases",
      "staff",
      "audit",
    ]);
    expect(visibleNav("OPERATOR").map((i) => i.id)).toEqual([
      "dashboard",
      "licences",
      "shifts",
      "ai",
      "oem",
      "reports",
      "releases",
      "staff",
      "audit",
    ]);
    expect(visibleNav(null)).toEqual([]);
  });

  it("renders transparent CYVORIQ logo and toggles responsive slide-over drawer with Escape", async () => {
    const user = userEvent.setup();
    const { container } = withSession(
      <Shell page="dashboard" onNavigate={vi.fn()}>
        <div>Body</div>
      </Shell>,
    );

    const logos = container.querySelectorAll('img[src="/brand/cyvoriq-logo.png"]');
    expect(logos.length).toBeGreaterThanOrEqual(2);
    for (const img of logos) {
      expect(img.className).toContain("admin-logo");
    }

    const menuBtn = screen.getByRole("button", { name: "Open navigation menu" });
    const aside = container.querySelector("#admin-sidebar-drawer");
    expect(menuBtn).toHaveAttribute("aria-expanded", "false");
    expect(aside?.className).not.toContain("is-open");

    await user.click(menuBtn);
    expect(menuBtn).toHaveAttribute("aria-expanded", "true");
    expect(aside?.className).toContain("is-open");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(aside?.className).not.toContain("is-open");
      expect(menuBtn).toHaveAttribute("aria-expanded", "false");
    });
  });

  it("renders transparent CYVORIQ logo on SignInPage", () => {
    const { container } = render(<SignInPage onSignedIn={vi.fn()} />);
    const logo = container.querySelector('img[src="/brand/cyvoriq-logo.png"]');
    expect(logo).toBeInTheDocument();
    expect(logo?.className).toContain("admin-logo");
  });

  it("renders ShiftsPage with shifts, companies, anomalies, and RBAC revoke dialog", async () => {
    vi.spyOn(adminClient, "listShifts").mockResolvedValue({
      summary: {
        activeShifts: 1,
        totalShifts: 2,
        onboardedCompanies: 1,
        failedOtpAttempts24h: 3,
      },
      shifts: [
        {
          id: "sh-1",
          approvalRef: "OP-2026-000101",
          serialId: "ser-1",
          registeredEmail: "bench@acme.in",
          companyName: "Acme Refurb Pvt Ltd",
          facilityLocation: "Bengaluru Hub",
          branchCode: "BLR-01",
          registrationId: "GST-29ABC",
          technicianName: "Arjun Rao",
          employeeId: "EMP-14",
          role: "BENCH_TECH",
          shiftBatchRef: "BATCH-9",
          hostFingerprint: "fp-1",
          status: "ACTIVE",
          approvedAt: "2026-12-18T05:00:00.000Z",
          expiresAt: "2026-12-18T17:00:00.000Z",
          revokedAt: null,
        },
      ],
      companies: [
        {
          id: "co-1",
          serialId: "ser-1",
          companyName: "Acme Refurb Pvt Ltd",
          facilityLocation: "Bengaluru Hub",
          branchCode: "BLR-01",
          registrationId: "GST-29ABC",
          registeredEmail: "bench@acme.in",
          updatedAt: "2026-12-18T05:00:00.000Z",
        },
      ],
      otpAnomalies: [
        {
          id: "otp-1",
          registeredEmail: "bench@acme.in",
          companyName: "Acme Refurb Pvt Ltd",
          facilityLocation: "Bengaluru Hub",
          technicianName: "Arjun Rao",
          employeeId: "EMP-14",
          attempts: 3,
          consumedAt: null,
          createdAt: "2026-12-18T04:55:00.000Z",
        },
      ],
      pagination: {
        page: 1,
        pageSize: 25,
        offset: 0,
        returned: 1,
        total: 1,
        totalPages: 1,
        hasMore: false,
        nextPage: null,
      },
    });
    const revokeSpy = vi.spyOn(adminClient, "revokeShift").mockResolvedValue({ ok: true });

    const user = userEvent.setup();
    withSession(<ShiftsPage />, makeSession("SUPER_ADMIN", true));

    expect(await screen.findByText("Acme Refurb Pvt Ltd")).toBeInTheDocument();
    expect(screen.getByText("OP-2026-000101")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    const reasonBox = await screen.findByRole("textbox");
    await user.type(reasonBox, "Operator requested early shift closure");
    await user.click(screen.getByRole("button", { name: "Revoke Shift Authorization" }));

    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith(
        "OP-2026-000101",
        "Operator requested early shift closure",
      );
    });
  });

  it("renders AiIntelligencePage, OemRadarPage, and ReleasesPage cleanly", async () => {
    vi.spyOn(adminClient, "intelligenceSummary").mockResolvedValue({
      kpis: {
        totalExecutions: 120,
        totalSuccesses: 114,
        totalFailures: 6,
        firstTrySuccessRate: 95,
        selfHealCount: 8,
        unmitigatedCount: 1,
        diagnosisCount: 15,
        cloudGeminiCount: 12,
        offlineEngineCount: 3,
        cloudGeminiPercent: 80,
        avgDiagnosisLatencyMs: 640,
        activePlaybooksCount: 10,
        pinnedPlaybooksCount: 2,
        quarantinedPlaybooksCount: 1,
        seedPlaybooksCount: 6,
      },
      oemFamilies: ["OPLUS_COLOROS", "SAMSUNG_ONEUI"],
      playbooks: [
        {
          id: "pb-1",
          oemFamily: "OPLUS_COLOROS",
          manufacturer: "OPPO",
          modelFamily: "CPH2585",
          androidApi: 36,
          androidLabel: "Android 16",
          oemSkinMajor: 16,
          taskType: "HW_TELEMETRY",
          strategyId: "COLOROS_AUDIO_DUMPSYS_SAFE",
          errorSignature: "AUDIO_SERVICE_TIMEOUT",
          successes: 45,
          failures: 2,
          successRatePercent: 96,
          avgLatencyMs: 112,
          governanceStatus: "ACTIVE",
          governanceNote: null,
          governedBy: null,
          governedAt: null,
          updatedAt: "2026-12-18T05:00:00.000Z",
        },
      ],
      healingFeed: [
        {
          id: "heal-1",
          oemFamily: "OPLUS_COLOROS",
          manufacturer: "OPPO",
          modelFamily: "CPH2585",
          androidApi: 36,
          androidLabel: "Android 16",
          oemSkinMajor: 16,
          taskType: "HW_TELEMETRY",
          failedStrategyId: "STD_AUDIO_DUMPSYS",
          winningStrategyId: "COLOROS_AUDIO_DUMPSYS_SAFE",
          recovered: true,
          errorSignature: "AUDIO_SERVICE_TIMEOUT",
          summary: "Switched to safe dumpsys fallback cleanly",
          latencyMs: 140,
          appVersion: "3.0.0",
          createdAt: "2026-12-18T05:10:00.000Z",
        },
      ],
      diagnosisFeed: [
        {
          id: "diag-1",
          oemFamily: "OPLUS_COLOROS",
          oemSkinName: "ColorOS",
          oemSkinVersion: "V16.0.0",
          androidApi: 36,
          androidLabel: "Android 16",
          errorSignature: "SecurityException_DeviceOwner",
          operatorQuestion: "Why is Device Owner blocked?",
          headline: "Enable Disable Permission Monitoring in Developer Options",
          source: "CLOUD_GEMINI_COPILOT",
          modelUsed: "gemini-3.8-flash",
          confidencePercent: 94,
          latencyMs: 710,
          safeActions: ["OPEN_DEV_OPTIONS"],
          createdAt: "2026-12-18T05:12:00.000Z",
        },
      ],
      oemMatrix: [
        {
          oemFamily: "OPLUS_COLOROS",
          androidApi: 36,
          androidLabel: "Android 16",
          executions: 47,
          successes: 45,
          failures: 2,
          reliabilityPercent: 96,
          healCount: 5,
          diagnosisCount: 4,
          topErrorSignature: "AUDIO_SERVICE_TIMEOUT",
          status: "HEALTHY",
        },
      ],
      rdBacklog: [
        {
          key: "OPLUS_COLOROS:36:AUDIO",
          oemFamily: "OPLUS_COLOROS",
          androidApi: 36,
          androidLabel: "Android 16",
          taskType: "HW_TELEMETRY",
          errorSignature: "AUDIO_SERVICE_TIMEOUT",
          occurrences: 5,
          unrecoveredCount: 1,
          diagnosisCount: 4,
          priority: "HIGH",
          suggestedAction: "Promote COLOROS_AUDIO_DUMPSYS_SAFE to default priority 1",
        },
      ],
    });
    const governSpy = vi.spyOn(adminClient, "governPlaybook").mockResolvedValue({ ok: true });

    const user = userEvent.setup();
    withSession(<AiIntelligencePage />, makeSession("SUPER_ADMIN", true));

    expect(await screen.findByText("Switched to safe dumpsys fallback cleanly")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Fleet Playbooks Governance/ }));
    expect(await screen.findByText("COLOROS_AUDIO_DUMPSYS_SAFE")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pin" }));
    const noteBox = await screen.findByRole("textbox");
    await user.type(noteBox, "Verified across 45 ColorOS 16 handsets");
    await user.click(screen.getByRole("button", { name: "Pin Playbook" }));

    await waitFor(() => {
      expect(governSpy).toHaveBeenCalledWith(
        "pb-1",
        "PINNED",
        "Verified across 45 ColorOS 16 handsets",
      );
    });

    withSession(<OemRadarPage />, makeSession("SUPER_ADMIN", true));
    expect(await screen.findByText("Live OEM × Android OS Matrix")).toBeInTheDocument();
    expect(await screen.findByText("Promote COLOROS_AUDIO_DUMPSYS_SAFE to default priority 1")).toBeInTheDocument();

    vi.spyOn(adminClient, "buildManifest").mockResolvedValue({
      state: "published",
      version: "3.0.0",
      sha256: "a".repeat(64),
      sizeBytes: 367001600,
      url: "https://github.com/mukpswar-prog/CYVRA-Mobile/releases/download/v3.0.0/setup.exe",
      releasedAt: "2026-12-17T09:17:00.000Z",
    });
    vi.spyOn(adminClient, "health").mockResolvedValue({
      status: "ok",
      service: "cyvra-mobile-api",
      env: "production",
      database: "up",
      mailConfigured: true,
      mailFromHost: "cyvoriq.co.in",
      geminiConfigured: true,
      time: "2026-12-18T06:00:00.000Z",
    });

    withSession(<ReleasesPage />, makeSession("SUPER_ADMIN", true));
    expect(await screen.findByText("CYVRA Mobile v3.0.0")).toBeInTheDocument();
    expect(await screen.findByText("GEMINI_API_KEY Active")).toBeInTheDocument();
  });

  it("preserves Licence Registry tab and exports Management BI CSV + 5-Sheet XLSX", async () => {
    vi.spyOn(adminClient, "report").mockResolvedValue({
      actor: "ceo@cyvoriq.com",
      from: "2026-11-18T00:00:00.000Z",
      to: "2026-12-18T23:59:59.000Z",
      filters: {},
      count: 0,
      rows: [],
    });
    vi.spyOn(adminClient, "managementReport").mockResolvedValue({
      actor: "ceo@cyvoriq.com",
      from: "2026-11-18",
      to: "2026-12-18",
      commercial: {
        totalRequests: 10,
        paymentPending: 2,
        paid: 8,
        issued: 7,
        activeBound: 6,
        suspendedOrRevoked: 1,
        emailDeliveryFailures: 0,
        conversionRatePercent: 70,
        bySlab: [{ planCode: "CAP-50", requests: 10, issued: 7, bound: 6 }],
        byPaymentMethod: [{ method: "UPI", count: 8 }],
        byState: [{ state: "KA", count: 6 }],
      },
      aiRoi: {
        totalExecutions: 200,
        overallSuccessRatePercent: 96,
        selfHealRecoveries: 14,
        unmitigatedFailures: 1,
        diagnosisQueries: 18,
        cloudGeminiPercent: 85,
        avgDiagnosisLatencyMs: 520,
        estimatedBenchHoursSaved: 4.9,
        topHealedQuirks: [],
      },
      oemUpgrade: { oemMatrix: [], rdBacklog: [] },
      shiftGovernance: {
        onboardedCompanies: 3,
        totalShiftsInRange: 12,
        activeShiftsNow: 2,
        revokedShiftsInRange: 1,
        failedOtpAttemptsInRange: 1,
        byCompany: [],
      },
    });
    const exportSpy = vi
      .spyOn(adminClient, "managementExportCsv")
      .mockResolvedValue("Metric,Value\nTotal Requests,10");

    const user = userEvent.setup();
    withSession(<ReportsPage />, makeSession("SUPER_ADMIN", true));

    expect(await screen.findByText("Licence report")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Commercial & Funnel BI" }));
    expect(await screen.findByText("70%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Export Pack CSV" }));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith("commercial", expect.any(String), expect.any(String));
    });

    await user.click(screen.getByRole("button", { name: "Export Executive Multi-Sheet XLSX" }));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith("executive_summary", expect.any(String), expect.any(String));
      expect(exportSpy).toHaveBeenCalledWith("shifts", expect.any(String), expect.any(String));
    });
  });

  it("packages 5 CSVs into a valid multi-sheet XLSX ZIP archive", async () => {
    const blob = multiSheetXlsx([
      { name: "Executive Summary", csv: "Metric,Value\nActive,5" },
      { name: "Commercial Funnel", csv: "Plan,Issued\nCAP-50,3" },
      { name: "AI Self-Healing ROI", csv: "OEM,Heals\nOPLUS_COLOROS,9" },
      { name: "OEM Upgrade Backlog", csv: "OEM,Priority\nSAMSUNG_ONEUI,HIGH" },
      { name: "Shift Governance", csv: "Company,Shifts\nAcme,4" },
    ]);
    const buf = new Uint8Array(await blob.arrayBuffer());
    expect(buf[0]).toBe(0x50); // 'P'
    expect(buf[1]).toBe(0x4b); // 'K'
    const text = new TextDecoder().decode(buf);
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain("xl/worksheets/sheet5.xml");
    expect(text).toContain("Shift Governance");
  });
});
