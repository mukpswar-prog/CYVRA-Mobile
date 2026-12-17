import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import { sha256Hex } from "../src/crypto.ts";
import { maskEmailAddress, operatorAuthRoutes, SHIFT_VALIDITY_HOURS } from "../src/operatorAuth.ts";

describe("v3.0.0 Customer Company & 12-Hour Technician Shift OTP Authorization", () => {
  it("masks customer email cleanly without exposing full address", () => {
    assert.equal(maskEmailAddress("ops@orgaano.com"), "op**@orgaano.com");
    assert.equal(maskEmailAddress("compliance.team@orgaano.in"), "co*************@orgaano.in");
    assert.equal(SHIFT_VALIDITY_HOURS, 12);
  });

  it("refuses unauthenticated requests without workstation device token", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("db" as never, {} as never);
      await next();
    });
    app.route("/v1", operatorAuthRoutes);

    const res = await app.request("/v1/operator/request-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyName: "Orgaano Pvt. Ltd." }),
    });
    assert.equal(res.status, 401);
  });

  it("sends OTP strictly to customer company email from DB (never client-supplied) and approves 12-hour shift", async () => {
    const rawToken = "dev-tok-orgaano-001";
    const tokenHash = await sha256Hex(rawToken);
    const serialRow = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "ACTIVE",
      customerEmail: "ops@orgaano.com",
      companyName: "Orgaano Pvt. Ltd.",
      addressLine1: "Bengaluru Hub",
      addressLine2: null,
      state: "Karnataka",
      pincode: "560001",
      hostFingerprint: "fp-orgaano-ws1",
      deviceTokenHash: tokenHash,
    };

    let storedChallenge: Record<string, unknown> | null = null;
    const savedApprovals: Array<Record<string, unknown>> = [];
    let selectCall = 0;

    const app = new Hono();
    app.use("*", async (c, next) => {
      const fakeDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              orderBy: () => ({ limit: async () => [] }),
              limit: async () => {
                selectCall++;
                if (selectCall === 1) return [serialRow];
                if (selectCall === 2) return [serialRow];
                if (selectCall === 3) return storedChallenge ? [storedChallenge] : [];
                return [serialRow];
              },
            }),
          }),
        }),
        insert: () => ({
          values: (vals: Record<string, unknown>) => {
            if ("codeHash" in vals) {
              storedChallenge = {
                id: "22222222-2222-4222-8222-222222222222",
                attempts: 0,
                consumedAt: null,
                ...vals,
              };
              return { returning: async () => [{ id: storedChallenge.id }] };
            }
            if ("approvalRef" in vals) {
              savedApprovals.push(vals);
            }
            return { onConflictDoUpdate: async () => [], returning: async () => [] };
          },
        }),
        update: () => ({
          set: () => ({
            where: async () => [],
          }),
        }),
      };
      c.set("db" as never, fakeDb as never);
      await next();
    });
    app.route("/v1", operatorAuthRoutes);

    // 1. Request OTP in preview mode (non-production) — returns devCode & binds strictly to ops@orgaano.com
    const reqRes = await app.request(
      "/v1/operator/request-otp",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CYVRA-Device-Token": rawToken,
        },
        body: JSON.stringify({
          companyName: "Orgaano Pvt. Ltd.",
          facilityLocation: "Bengaluru Refurbishment Hub, Karnataka",
          branchCode: "BLR-01",
          registrationId: "R2V3-IND-8821",
          technicianName: "Rajesh Kumar",
          employeeId: "EMP-042",
          role: "Senior QA Technician",
        }),
      },
      { API_ENV: "preview" } as never,
    );
    assert.equal(reqRes.status, 200);
    const reqBody = (await reqRes.json()) as {
      challengeId: string;
      registeredEmailMasked: string;
      devCode?: string;
    };
    assert.equal(reqBody.registeredEmailMasked, "op**@orgaano.com");
    assert.match(reqBody.devCode ?? "", /^\d{6}$/);
    assert.equal(storedChallenge?.registeredEmail, "ops@orgaano.com");

    // 2. Verify OTP -> issues 12-hour shift approval & records audit row
    const verRes = await app.request(
      "/v1/operator/verify-otp",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CYVRA-Device-Token": rawToken,
        },
        body: JSON.stringify({
          challengeId: reqBody.challengeId,
          code: reqBody.devCode,
        }),
      },
      { API_ENV: "preview" } as never,
    );
    assert.equal(verRes.status, 200);
    const verBody = (await verRes.json()) as {
      approved: boolean;
      shift: {
        approvalRef: string;
        companyName: string;
        facilityLocation: string;
        technicianName: string;
        employeeId: string;
        approvedAtUtc: string;
        expiresAtUtc: string;
      };
    };
    assert.equal(verBody.approved, true);
    assert.equal(verBody.shift.companyName, "Orgaano Pvt. Ltd.");
    assert.equal(verBody.shift.technicianName, "Rajesh Kumar");
    assert.equal(verBody.shift.employeeId, "EMP-042");
    assert.match(verBody.shift.approvalRef, /^OP-\d{4}-[A-F0-9]{6}$/);

    // Verify exact 12-hour shift TTL
    const deltaHours =
      (Date.parse(verBody.shift.expiresAtUtc) - Date.parse(verBody.shift.approvedAtUtc)) / 3_600_000;
    assert.ok(deltaHours >= 11.99 && deltaHours <= 12.01);
    assert.equal(savedApprovals.length, 1);
  });
});
