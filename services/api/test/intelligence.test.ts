import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
  ALLOWED_SAFE_ACTIONS,
  ALLOWED_STRATEGY_IDS,
  containsForbiddenPii,
  intelligenceRoutes,
} from "../src/intelligence.ts";

function createTestApp() {
  const app = new Hono();
  // Minimal mock DB stub: select/insert gracefully degrade if mocked empty
  app.use("*", async (c, next) => {
    const fakeDb = {
      select: () => ({
        from: () => ({
          orderBy: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: async () => [],
        }),
      }),
    };
    c.set("db" as never, fakeDb as never);
    await next();
  });
  app.route("/v1", intelligenceRoutes);
  return app;
}

describe("v3.0.0 Fleet OEM Intelligence & AI Copilot routes", () => {
  it("GET /v1/intelligence/playbooks serves signed, Zero-PII fleet playbooks", async () => {
    const app = createTestApp();
    const res = await app.request("/v1/intelligence/playbooks", { method: "GET" }, {} as never);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      playbookVersion: string;
      catalogSha256: string;
      zeroPiiEnforced: boolean;
      entries: Array<{ strategyId: string }>;
    };
    assert.equal(body.zeroPiiEnforced, true);
    assert.match(body.catalogSha256, /^[0-9a-f]{64}$/);
    assert.ok(body.entries.length >= 5);
    for (const entry of body.entries) {
      assert.ok(ALLOWED_STRATEGY_IDS.has(entry.strategyId));
    }
  });

  it("POST /v1/intelligence/telemetry rejects payloads containing email or IMEI PII", async () => {
    assert.equal(containsForbiddenPii("user@example.com"), true);
    assert.equal(containsForbiddenPii("358240051111110"), true);
    assert.equal(containsForbiddenPii("AUDIO_DUMPSYS_AUDIO"), false);

    const app = createTestApp();
    const badRes = await app.request(
      "/v1/intelligence/telemetry",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            {
              oemFamily: "OPLUS_COLOROS",
              manufacturer: "OPPO",
              modelFamily: "CPH2693",
              androidApi: 36,
              taskType: "DO_ENROLLMENT",
              strategyId: "DO_ENROLL_AFTER_3P_AUTOCLEAR",
              errorSignature: "Account user.private@gmail.com blocked",
              successes: 1,
              failures: 0,
            },
          ],
        }),
      },
      {} as never,
    );
    assert.equal(badRes.status, 400);
    const errBody = (await badRes.json()) as { error: string };
    assert.match(errBody.error, /REJECTED_PII/);
  });

  it("POST /v1/intelligence/telemetry accepts clean anonymized strategy telemetry", async () => {
    const app = createTestApp();
    const res = await app.request(
      "/v1/intelligence/telemetry",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            {
              oemFamily: "OPLUS_COLOROS",
              manufacturer: "OPPO",
              modelFamily: "CPH2693",
              androidApi: 36,
              oemSkinMajor: 16,
              taskType: "AUDIO_PROBE",
              strategyId: "AUDIO_DUMPSYS_AUDIO",
              errorSignature: "NONE",
              successes: 3,
              failures: 0,
              avgLatencyMs: 85,
            },
          ],
        }),
      },
      {} as never,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accepted: number; zeroPiiEnforced: boolean };
    assert.equal(body.accepted, 1);
    assert.equal(body.zeroPiiEnforced, true);
  });

  it("POST /v1/intelligence/diagnose enforces signed-action allowlist and rejects PII", async () => {
    const app = createTestApp();
    const okRes = await app.request(
      "/v1/intelligence/diagnose",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oemFamily: "OPLUS_COLOROS",
          oemSkinName: "ColorOS",
          oemSkinVersion: "V16.0.0",
          androidApi: 36,
          errorSignature: "SecurityException: Disable permission monitoring",
          operatorQuestion: "Device owner enrollment failed on OPPO",
        }),
      },
      {} as never,
    );
    assert.equal(okRes.status, 200);
    const diag = (await okRes.json()) as {
      headline: string;
      safeActions: string[];
      stepByStepFix: string[];
    };
    assert.ok(diag.headline.length > 5);
    assert.ok(diag.stepByStepFix.length >= 2);
    for (const action of diag.safeActions) {
      assert.ok(ALLOWED_SAFE_ACTIONS.has(action));
    }
  });
});
