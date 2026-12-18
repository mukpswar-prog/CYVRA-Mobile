import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
  aiDiagnosisLogs,
  aiSelfHealEvents,
  companyProfiles,
  mobileSerials,
  oemPlaybookTelemetry,
  operatorOtpChallenges,
  operatorShiftApprovals,
  payments,
  staffOperators,
  staffSessions,
} from "@cyvra/database/schema";
import { adminRoutes, SUPER_ADMIN_EMAIL } from "../src/admin.ts";
import { sha256Hex } from "../src/crypto.ts";
import { intelligenceRoutes } from "../src/intelligence.ts";
import { STAFF_TOKEN, staffHarness } from "./helpers/adminHarness.ts";

const PLAYBOOK_ID = "44444444-4444-4444-8444-444444444444";
const SHIFT_ID = "55555555-5555-4555-8555-555555555555";
const SERIAL_ID = "11111111-1111-4111-8111-111111111111";

async function mountPhase2Admin(role: "SUPER_ADMIN" | "LICENCE_ADMIN" | "OPERATOR" | "AUDITOR") {
  const tokenHash = await sha256Hex(STAFF_TOKEN);
  const email = role === "SUPER_ADMIN" ? SUPER_ADMIN_EMAIL : `${role.toLowerCase()}@cyvoriq.com`;
  const session = { email, expiresAt: new Date(Date.now() + 3_600_000) };
  const operator = { id: "33333333-3333-4333-8333-333333333333", email, status: "ACTIVE", role };

  const writes: Array<{ table: string; kind: string; inTransaction: boolean; values: Record<string, unknown> }> = [];
  const state = {
    shift: {
      id: SHIFT_ID,
      approvalRef: "OP-2026-ABCDEF",
      serialId: SERIAL_ID,
      registeredEmail: "ops@orgaano.com",
      companyName: "Orgaano Pvt. Ltd.",
      facilityLocation: "Bengaluru Hub",
      branchCode: "BLR-01",
      registrationId: "R2V3-IND-1",
      technicianName: "Rajesh Kumar",
      employeeId: "EMP-042",
      role: "Senior QA",
      shiftBatchRef: "BATCH-01",
      hostFingerprint: "fp-1",
      approvedAt: new Date("2026-12-18T05:00:00.000Z"),
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      revokedAt: null as Date | null,
    },
    playbook: {
      id: PLAYBOOK_ID,
      compositeKey: "OPLUS_COLOROS|OPPO|CPH2693|36|16|DO_ENROLLMENT|DO_ENROLL_AFTER_3P_AUTOCLEAR",
      oemFamily: "OPLUS_COLOROS",
      manufacturer: "OPPO",
      modelFamily: "CPH2693",
      androidApi: 36,
      oemSkinMajor: 16,
      taskType: "DO_ENROLLMENT",
      strategyId: "DO_ENROLL_AFTER_3P_AUTOCLEAR",
      errorSignature: "SecurityException",
      successes: 42,
      failures: 2,
      avgLatencyMs: 650,
      governanceStatus: "ACTIVE",
      governanceNote: null as string | null,
      governedBy: null as string | null,
      governedAt: null as Date | null,
      createdAt: new Date("2026-12-17T08:00:00.000Z"),
      updatedAt: new Date("2026-12-18T08:00:00.000Z"),
    },
  };

  const tableRows = (table: unknown): unknown[] => {
    if (table === staffSessions) return [session];
    if (table === staffOperators) return [operator];
    if (table === operatorShiftApprovals) return [state.shift];
    if (table === oemPlaybookTelemetry) return [state.playbook];
    if (table === companyProfiles) {
      return [
        {
          id: "66666666-6666-4666-8666-666666666666",
          serialId: SERIAL_ID,
          companyName: "Orgaano Pvt. Ltd.",
          facilityLocation: "Bengaluru Hub",
          branchCode: "BLR-01",
          registrationId: "R2V3-IND-1",
          registeredEmail: "ops@orgaano.com",
          updatedAt: new Date("2026-12-18T05:00:00.000Z"),
        },
      ];
    }
    if (table === operatorOtpChallenges) {
      return [
        {
          id: "77777777-7777-4777-8777-777777777777",
          serialId: SERIAL_ID,
          registeredEmail: "ops@orgaano.com",
          companyName: "Orgaano Pvt. Ltd.",
          facilityLocation: "Bengaluru Hub",
          technicianName: "Rajesh Kumar",
          employeeId: "EMP-042",
          attempts: 2,
          consumedAt: null,
          createdAt: new Date(),
        },
      ];
    }
    if (table === aiSelfHealEvents) {
      return [
        {
          id: "88888888-8888-4888-8888-888888888888",
          oemFamily: "OPLUS_COLOROS",
          manufacturer: "OPPO",
          modelFamily: "CPH2693",
          androidApi: 36,
          oemSkinMajor: 16,
          taskType: "DO_ENROLLMENT",
          failedStrategyId: "DO_ENROLL_STANDARD_DPM",
          winningStrategyId: "DO_ENROLL_AFTER_3P_AUTOCLEAR",
          recovered: true,
          errorSignature: "SecurityException",
          summary: "Switched to 3P auto-clear fallback",
          latencyMs: 540,
          appVersion: "3.0.0",
          createdAt: new Date(),
        },
      ];
    }
    if (table === aiDiagnosisLogs) {
      return [
        {
          id: "99999999-9999-4999-8999-999999999999",
          oemFamily: "OPLUS_COLOROS",
          oemSkinName: "ColorOS",
          oemSkinVersion: "V16.0.0",
          androidApi: 36,
          errorSignature: "SecurityException",
          operatorQuestion: "Enrollment blocked",
          headline: "OEM USB Security Switch Needed",
          source: "CLOUD_GEMINI_COPILOT",
          modelUsed: "gemini-3.5-flash-lite",
          confidencePercent: 96,
          latencyMs: 1200,
          safeActions: ["OPEN_DEV_OPTIONS", "AUTO_ENROLL_DO"],
          createdAt: new Date(),
        },
      ];
    }
    if (table === mobileSerials) {
      return [
        {
          id: SERIAL_ID,
          status: "ACTIVE",
          planCode: "CAP-25",
          hostBindingStatus: "BOUND",
          state: "Karnataka",
          emailError: null,
          createdAt: new Date(),
        },
      ];
    }
    if (table === payments) {
      return [
        {
          licenceId: SERIAL_ID,
          status: "PAID",
          paymentMethod: "UPI",
        },
      ];
    }
    return [];
  };

  const makeHandle = (inTransaction: boolean) => ({
    select: () => ({
      from: (table: unknown) => {
        const rows = tableRows(table);
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: async () => {
            void tokenHash;
            return rows;
          },
          then: (resolve: (v: unknown[]) => void) => resolve(rows),
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        writes.push({ table: String((table as { _?: { name?: string } })?._?.name ?? "table"), kind: "insert", inTransaction, values });
        return Promise.resolve();
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          writes.push({ table: String((table as { _?: { name?: string } })?._?.name ?? "table"), kind: "update", inTransaction, values });
          if (table === operatorShiftApprovals && values.revokedAt instanceof Date) {
            state.shift.revokedAt = values.revokedAt;
          }
          if (table === oemPlaybookTelemetry && typeof values.governanceStatus === "string") {
            state.playbook.governanceStatus = values.governanceStatus;
            state.playbook.governanceNote = (values.governanceNote as string) ?? null;
          }
          return [];
        },
      }),
    }),
    transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb(makeHandle(true)),
  });

  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("db" as never, makeHandle(false) as never);
    await next();
  });
  app.route("/admin", adminRoutes);
  app.route("/v1", intelligenceRoutes);

  return { app, writes, state };
}

describe("Phase 2 admin API — pulse, customer shifts, AI command center & management BI", () => {
  it("returns v3.0.0 Fleet & AI Pulse for authenticated staff", async () => {
    const { app } = await mountPhase2Admin("AUDITOR");
    const res = await app.request(
      "/admin/overview/pulse",
      { headers: { Authorization: `Bearer ${STAFF_TOKEN}` } },
      { API_ENV: "production", RESEND_API_KEY: "re_x", RESEND_FROM: "ops@cyvoriq.co.in", GEMINI_API_KEY: "gk_x" } as never,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      activeShiftsCount: number;
      totalCompaniesCount: number;
      ai: { selfHealEventsCount: number; diagnosisCount30d: number; cloudGeminiPercent: number };
      health: { geminiConfigured: boolean; mailConfigured: boolean };
    };
    assert.equal(body.activeShiftsCount, 1);
    assert.equal(body.totalCompaniesCount, 1);
    assert.equal(body.ai.selfHealEventsCount, 1);
    assert.equal(body.ai.diagnosisCount30d, 1);
    assert.equal(body.ai.cloudGeminiPercent, 100);
    assert.equal(body.health.geminiConfigured, true);
    assert.equal(body.health.mailConfigured, true);
  });

  it("revokes an active customer 12h shift with SHIFT_REVOKED audit and enforces RBAC + reason", async () => {
    const opCtx = await mountPhase2Admin("OPERATOR");
    const forbidden = await opCtx.app.request(
      "/admin/shifts/OP-2026-ABCDEF/revoke",
      { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Lost tablet" }) },
      {} as never,
    );
    assert.equal(forbidden.status, 403);

    const adminCtx = await mountPhase2Admin("LICENCE_ADMIN");
    const noReason = await adminCtx.app.request(
      "/admin/shifts/OP-2026-ABCDEF/revoke",
      { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "" }) },
      {} as never,
    );
    assert.equal(noReason.status, 400);

    const okRes = await adminCtx.app.request(
      "/admin/shifts/OP-2026-ABCDEF/revoke",
      { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Bench reassigned" }) },
      {} as never,
    );
    assert.equal(okRes.status, 200);
    assert.ok(adminCtx.state.shift.revokedAt !== null);
    assert.ok(adminCtx.writes.some((w) => w.inTransaction && w.values.action === "SHIFT_REVOKED"));
  });

  it("restricts AI playbook Pin/Quarantine governance strictly to SUPER_ADMIN and excludes quarantined rules from fleet feed", async () => {
    const licAdmin = await mountPhase2Admin("LICENCE_ADMIN");
    const refused = await licAdmin.app.request(
      `/admin/intelligence/playbooks/${PLAYBOOK_ID}/governance`,
      { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "QUARANTINED", reason: "Flaky on ColorOS 16.1" }) },
      {} as never,
    );
    assert.equal(refused.status, 403);

    const superAdmin = await mountPhase2Admin("SUPER_ADMIN");
    const ok = await superAdmin.app.request(
      `/admin/intelligence/playbooks/${PLAYBOOK_ID}/governance`,
      { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "QUARANTINED", reason: "Flaky on ColorOS 16.1" }) },
      {} as never,
    );
    assert.equal(ok.status, 200);
    assert.equal(superAdmin.state.playbook.governanceStatus, "QUARANTINED");
    assert.ok(superAdmin.writes.some((w) => w.inTransaction && w.values.action === "PLAYBOOK_GOVERNANCE_UPDATED"));

    // Quarantined DB rule must NOT be returned to customer workstations
    const fleetRes = await superAdmin.app.request("/v1/intelligence/playbooks", { method: "GET" }, {} as never);
    assert.equal(fleetRes.status, 200);
    const fleet = (await fleetRes.json()) as { entries: Array<{ oemFamily: string; modelFamily: string; strategyId: string; successes: number }> };
    const matched = fleet.entries.find((e) => e.strategyId === "DO_ENROLL_AFTER_3P_AUTOCLEAR" && e.successes === 42);
    // Quarantined key removes the matching seed/DB rule from distribution
    assert.equal(matched, undefined);
  });

  it("produces management BI JSON + audited CSV exports and blocks PII in healingEvents", async () => {
    const ctx = await mountPhase2Admin("AUDITOR");
    const biRes = await ctx.app.request(
      "/admin/reports/management",
      { headers: { Authorization: `Bearer ${STAFF_TOKEN}` } },
      {} as never,
    );
    assert.equal(biRes.status, 200);
    const bi = (await biRes.json()) as {
      commercial: { totalRequests: number; issued: number; activeBound: number };
      aiRoi: { selfHealRecoveries: number; diagnosisQueries: number };
      shiftGovernance: { activeShiftsNow: number };
    };
    assert.equal(bi.commercial.totalRequests, 1);
    assert.equal(bi.aiRoi.selfHealRecoveries, 1);
    assert.equal(bi.shiftGovernance.activeShiftsNow, 1);

    const exportRes = await ctx.app.request(
      "/admin/reports/management/export?pack=ai_roi",
      { headers: { Authorization: `Bearer ${STAFF_TOKEN}` } },
      {} as never,
    );
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get("content-type") ?? "", /text\/csv/);
    assert.ok(ctx.writes.some((w) => w.inTransaction && w.values.action === "EXPORT_GENERATED"));

    // Verify Zero-PII blocks email inside healingEvents
    const piiRes = await ctx.app.request(
      "/v1/intelligence/telemetry",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [],
          healingEvents: [
            {
              oemFamily: "OPLUS_COLOROS",
              taskType: "DO_ENROLLMENT",
              summary: "Failed for user john.doe@company.com",
            },
          ],
        }),
      },
      {} as never,
    );
    assert.equal(piiRes.status, 400);
  });

  it("exports legacy staffHarness helper cleanly", () => {
    assert.equal(typeof staffHarness, "function");
  });
});
