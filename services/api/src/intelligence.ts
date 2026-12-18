import { desc, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  aiDiagnosisLogs,
  aiSelfHealEvents,
  oemPlaybookTelemetry,
} from "@cyvra/database/schema";
import { sha256Hex } from "./crypto";
import type { Database } from "./db";
import type { Env } from "./env";

type Variables = { db: Database };

/**
 * Signed strategy IDs accepted by the CYVRA Fleet Learning API.
 * Mirrors Kotlin `SignedPlaybookCatalog` so no arbitrary command string can ever enter
 * the fleet knowledge base.
 */
export const ALLOWED_STRATEGY_IDS = new Set([
  "AUDIO_DUMPSYS_AUDIO",
  "AUDIO_DUMPSYS_FLINGER",
  "AUDIO_PROC_ASOUND",
  "INTENT_SYNC_SETTINGS",
  "INTENT_COLOROS_ACCOUNTS",
  "INTENT_SETTINGS_FALLBACK",
  "INTENT_DEV_OPTIONS_STANDARD",
  "INTENT_DEV_OPTIONS_SETTINGS_FALLBACK",
  "PARSER_SAMSUNG_OMITTED_ZERO",
  "PARSER_MULTI_OEM_FRP_SPLIT",
  "DO_ENROLL_STANDARD_DPM",
  "DO_ENROLL_AFTER_3P_AUTOCLEAR",
  "APK_INSTALL_GRANT_BYPASS_SDK",
  "APK_INSTALL_GRANT_STANDARD",
  "WIPE_DEVICE_API34_ZERO_TOUCH",
  "WIPE_DATA_LEGACY_ZERO_TOUCH",
]);

export const ALLOWED_SAFE_ACTIONS = new Set([
  "OPEN_ACCOUNTS",
  "OPEN_DEV_OPTIONS",
  "RECHECK_READINESS",
  "AUTO_ENROLL_DO",
  "DEPLOY_AGENT_BYPASS_SDK",
  "RECOVER_ADB_SESSION",
]);

export const ALLOWED_OEM_FAMILIES = new Set([
  "SAMSUNG_ONEUI",
  "OPLUS_COLOROS",
  "XIAOMI_HYPEROS",
  "VIVO_FUNTOUCH",
  "GOOGLE_PIXEL",
  "MOTOROLA_MYUX",
  "NOTHING_OS",
  "HUAWEI_HONOR",
  "GENERIC_AOSP",
]);

export const ALLOWED_TASK_TYPES = new Set([
  "AUDIO_PROBE",
  "ACCOUNTS_INTENT",
  "DEV_OPTIONS_INTENT",
  "ACCOUNT_PARSER",
  "DO_ENROLLMENT",
  "APK_INSTALL",
  "WIPE_EXECUTION",
  "CLONE_USER_CLEANUP",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const IMEI_RE = /\b\d{14,16}\b/;

export function containsForbiddenPii(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return EMAIL_RE.test(value) || IMEI_RE.test(value);
}

/**
 * Curated fleet-verified multi-OEM baseline playbooks shipped to every workstation.
 */
export const FLEET_SEED_ENTRIES = [
  {
    oemFamily: "OPLUS_COLOROS",
    manufacturer: "OPPO",
    modelFamily: "CPH2693",
    androidApi: 36,
    oemSkinMajor: 16,
    taskType: "AUDIO_PROBE",
    strategyId: "AUDIO_DUMPSYS_AUDIO",
    errorSignature: "NONE",
    successes: 48,
    failures: 0,
  },
  {
    oemFamily: "OPLUS_COLOROS",
    manufacturer: "OPPO",
    modelFamily: "CPH2693",
    androidApi: 36,
    oemSkinMajor: 16,
    taskType: "DO_ENROLLMENT",
    strategyId: "DO_ENROLL_AFTER_3P_AUTOCLEAR",
    errorSignature: "NONE",
    successes: 42,
    failures: 1,
  },
  {
    oemFamily: "OPLUS_COLOROS",
    manufacturer: "OPPO",
    modelFamily: "CPH2693",
    androidApi: 36,
    oemSkinMajor: 16,
    taskType: "WIPE_EXECUTION",
    strategyId: "WIPE_DEVICE_API34_ZERO_TOUCH",
    errorSignature: "NONE",
    successes: 40,
    failures: 0,
  },
  {
    oemFamily: "SAMSUNG_ONEUI",
    manufacturer: "SAMSUNG",
    modelFamily: "SM-A107F",
    androidApi: 30,
    oemSkinMajor: 3,
    taskType: "ACCOUNT_PARSER",
    strategyId: "PARSER_SAMSUNG_OMITTED_ZERO",
    errorSignature: "NONE",
    successes: 65,
    failures: 0,
  },
  {
    oemFamily: "XIAOMI_HYPEROS",
    manufacturer: "XIAOMI",
    modelFamily: "GENERIC",
    androidApi: 34,
    oemSkinMajor: 1,
    taskType: "AUDIO_PROBE",
    strategyId: "AUDIO_DUMPSYS_AUDIO",
    errorSignature: "NONE",
    successes: 35,
    failures: 0,
  },
  {
    oemFamily: "VIVO_FUNTOUCH",
    manufacturer: "VIVO",
    modelFamily: "GENERIC",
    androidApi: 34,
    oemSkinMajor: 14,
    taskType: "AUDIO_PROBE",
    strategyId: "AUDIO_DUMPSYS_AUDIO",
    errorSignature: "NONE",
    successes: 30,
    failures: 0,
  },
];

export interface DiagnosisOutput {
  headline: string;
  plainEnglishRootCause: string;
  oemMenuPath: string;
  stepByStepFix: string[];
  safeActions: string[];
  confidencePercent: number;
  source: string;
}

export function buildDeterministicDiagnosis(input: {
  oemFamily: string;
  oemSkinName: string;
  oemSkinVersion: string;
  androidApi: number;
  errorSignature: string;
  operatorQuestion: string;
}): DiagnosisOutput {
  const combined = `${input.errorSignature} ${input.operatorQuestion}`.toLowerCase();
  const skinLabel = `${input.oemSkinName} ${input.oemSkinVersion} (API ${input.androidApi})`;

  if (combined.includes("account") || combined.includes("frp") || combined.includes("blocked_not_eligible")) {
    return {
      headline: `FRP Owner Account Lock Active on ${skinLabel}`,
      plainEnglishRootCause:
        "Android anti-theft Factory Reset Protection (FRP) prevents zero-touch Device Owner enrollment while Google or manufacturer owner accounts remain signed in. Sign out only those FRP accounts — CYVRA clears all remaining third-party app accounts automatically.",
      oemMenuPath:
        input.oemFamily === "OPLUS_COLOROS"
          ? "Settings → Users & accounts → Google / HeyTap"
          : input.oemFamily === "SAMSUNG_ONEUI"
            ? "Settings → Accounts and backup → Manage accounts"
            : "Settings → Passwords & accounts",
      stepByStepFix: [
        "Click 'Open Accounts Screen on Phone' to jump directly to Accounts on the handset.",
        "Sign out only Google / OEM FRP accounts listed in Pre-Check.",
        "Keep Live Auto-Watcher ON: CYVRA will enroll Device Owner automatically as soon as FRP reaches 0.",
      ],
      safeActions: ["OPEN_ACCOUNTS", "OPEN_DEV_OPTIONS", "RECHECK_READINESS", "AUTO_ENROLL_DO"],
      confidencePercent: 97,
      source: "CLOUD_KNOWLEDGE_ENGINE",
    };
  }

  if (
    combined.includes("permission monitoring") ||
    combined.includes("securityexception") ||
    combined.includes("device owner") ||
    combined.includes("coloros") ||
    combined.includes("miui") ||
    combined.includes("hyperos")
  ) {
    return {
      headline: `OEM USB Security Switch Needed on ${skinLabel}`,
      plainEnglishRootCause:
        "This OEM skin blocks USB Device Owner enrollment until its Developer Options security toggle is switched on.",
      oemMenuPath:
        input.oemFamily === "OPLUS_COLOROS"
          ? "Settings → System & update → Developer options → Disable permission monitoring"
          : "Settings → Additional settings → Developer options → USB debugging (Security settings)",
      stepByStepFix: [
        "Click 'Open Developer Options on Phone' below.",
        input.oemFamily === "OPLUS_COLOROS"
          ? "Scroll to the bottom and turn ON 'Disable permission monitoring'."
          : "Turn ON 'USB debugging (Security settings)' and 'Install via USB'.",
        "Click 'Auto-Enroll Zero-Touch Agent' to complete setup.",
      ],
      safeActions: ["OPEN_DEV_OPTIONS", "AUTO_ENROLL_DO", "RECHECK_READINESS"],
      confidencePercent: 96,
      source: "CLOUD_KNOWLEDGE_ENGINE",
    };
  }

  return {
    headline: `Adaptive Multi-OEM Guidance for ${skinLabel}`,
    plainEnglishRootCause:
      "Verified CYVRA Fleet Knowledge matched your device family. Run Pre-Check to confirm USB debugging, OEM permission switches, 0 FRP accounts, and 0 cloned profiles before scanning or wiping.",
    oemMenuPath:
      input.oemFamily === "OPLUS_COLOROS"
        ? "Settings → System & update → Developer options"
        : "Settings → Developer options",
    stepByStepFix: [
      "Confirm USB Debugging is ON and 'Always allow from this computer' was accepted on the phone.",
      "Click 'Re-Check Device Readiness' to refresh live OEM account & Device Owner status.",
      "If any FRP account appears, click 'Open Accounts Screen on Phone' and sign out Google/OEM accounts only.",
    ],
    safeActions: ["RECHECK_READINESS", "OPEN_ACCOUNTS", "OPEN_DEV_OPTIONS", "AUTO_ENROLL_DO"],
    confidencePercent: 91,
    source: "CLOUD_KNOWLEDGE_ENGINE",
  };
}

export const intelligenceRoutes = new Hono<{ Bindings: Env; Variables: Variables }>();

/**
 * GET /v1/intelligence/playbooks
 * Serves signed fleet-verified OEM playbooks for CYVRA workstations (Zero PII).
 * Respects admin governance (QUARANTINED excluded, PINNED prioritized).
 */
intelligenceRoutes.get("/intelligence/playbooks", async (c) => {
  const db = c.get("db");
  const dbEntries: Array<(typeof FLEET_SEED_ENTRIES)[number] & { pinned?: boolean }> = [];
  const quarantinedKeys = new Set<string>();

  try {
    const rows = await db
      .select()
      .from(oemPlaybookTelemetry)
      .orderBy(desc(oemPlaybookTelemetry.successes))
      .limit(150);

    for (const row of rows) {
      const gov = String((row as { governanceStatus?: string }).governanceStatus ?? "ACTIVE").toUpperCase();
      const key = `${row.oemFamily}|${row.manufacturer.toUpperCase()}|${row.modelFamily.toUpperCase()}|${row.androidApi}|${row.taskType}|${row.strategyId}`;
      if (gov === "QUARANTINED") {
        quarantinedKeys.add(key);
        continue;
      }
      if (
        ALLOWED_STRATEGY_IDS.has(row.strategyId) &&
        ALLOWED_OEM_FAMILIES.has(row.oemFamily) &&
        ALLOWED_TASK_TYPES.has(row.taskType) &&
        (gov === "PINNED" || row.successes > row.failures)
      ) {
        dbEntries.push({
          oemFamily: row.oemFamily,
          manufacturer: row.manufacturer,
          modelFamily: row.modelFamily,
          androidApi: row.androidApi,
          oemSkinMajor: row.oemSkinMajor,
          taskType: row.taskType,
          strategyId: row.strategyId,
          errorSignature: row.errorSignature,
          successes: row.successes,
          failures: row.failures,
          pinned: gov === "PINNED",
        });
      }
    }
  } catch {
    // Graceful degradation if migration 0011/0013 hasn't been applied to Neon yet
  }

  const mergedMap = new Map<string, (typeof FLEET_SEED_ENTRIES)[number] & { pinned?: boolean }>();
  for (const entry of [...FLEET_SEED_ENTRIES, ...dbEntries]) {
    const key = `${entry.oemFamily}|${entry.manufacturer.toUpperCase()}|${entry.modelFamily.toUpperCase()}|${entry.androidApi}|${entry.taskType}|${entry.strategyId}`;
    if (quarantinedKeys.has(key)) continue;
    const existing = mergedMap.get(key);
    const isPinned = (entry as { pinned?: boolean }).pinned === true;
    const existingPinned = existing?.pinned === true;
    if (!existing || (isPinned && !existingPinned) || (isPinned === existingPinned && entry.successes > existing.successes)) {
      mergedMap.set(key, entry);
    }
  }

  const entries = Array.from(mergedMap.values())
    .sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || b.successes - a.successes)
    .map(({ pinned: _p, ...rest }) => rest);
  const playbookVersion = `fleet-v3.0.0-${entries.length}`;
  const catalogSha256 = await sha256Hex(JSON.stringify(entries));

  return c.json({
    playbookVersion,
    catalogSha256,
    zeroPiiEnforced: true,
    entries,
  });
});

/**
 * POST /v1/intelligence/telemetry
 * Ingests strictly anonymized, Zero-PII strategy execution statistics and optional
 * step-by-step self-healing traces into Neon DB.
 */
intelligenceRoutes.post("/intelligence/telemetry", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    records?: Array<Record<string, unknown>>;
    healingEvents?: Array<Record<string, unknown>>;
    appVersion?: string;
  } | null;

  if (!body || !Array.isArray(body.records)) {
    return c.json({ error: "Expected JSON body with records array." }, 400);
  }
  if (body.records.length > 100) {
    return c.json({ error: "At most 100 telemetry records per sync batch." }, 400);
  }
  if (body.healingEvents && (!Array.isArray(body.healingEvents) || body.healingEvents.length > 50)) {
    return c.json({ error: "At most 50 healingEvents per sync batch." }, 400);
  }

  // Strict Zero-PII & signed strategy enforcement
  const validated: Array<{
    compositeKey: string;
    oemFamily: string;
    manufacturer: string;
    modelFamily: string;
    androidApi: number;
    oemSkinMajor: number;
    taskType: string;
    strategyId: string;
    errorSignature: string;
    successes: number;
    failures: number;
    avgLatencyMs: number;
  }> = [];

  for (const raw of body.records) {
    if (
      containsForbiddenPii(raw.manufacturer) ||
      containsForbiddenPii(raw.modelFamily) ||
      containsForbiddenPii(raw.errorSignature)
    ) {
      return c.json({ error: "REJECTED_PII: Telemetry payload must never contain emails, IMEIs, or serial numbers." }, 400);
    }

    const oemFamily = String(raw.oemFamily ?? "");
    const taskType = String(raw.taskType ?? "");
    const strategyId = String(raw.strategyId ?? "");
    if (
      !ALLOWED_OEM_FAMILIES.has(oemFamily) ||
      !ALLOWED_TASK_TYPES.has(taskType) ||
      !ALLOWED_STRATEGY_IDS.has(strategyId)
    ) {
      continue;
    }

    const manufacturer = String(raw.manufacturer ?? "Unknown").trim().slice(0, 32) || "Unknown";
    const modelFamily = String(raw.modelFamily ?? "UNKNOWN").trim().toUpperCase().slice(0, 12) || "UNKNOWN";
    const androidApi = Math.max(26, Math.min(45, Number(raw.androidApi) || 34));
    const oemSkinMajor = Math.max(0, Math.min(99, Number(raw.oemSkinMajor) || 0));
    const errorSignature = String(raw.errorSignature ?? "NONE").trim().slice(0, 160) || "NONE";
    const successes = Math.max(0, Math.min(10000, Number(raw.successes) || 0));
    const failures = Math.max(0, Math.min(10000, Number(raw.failures) || 0));
    const avgLatencyMs = Math.max(0, Math.min(600000, Number(raw.avgLatencyMs) || 0));

    validated.push({
      compositeKey: `${oemFamily}|${manufacturer.toUpperCase()}|${modelFamily}|${androidApi}|${oemSkinMajor}|${taskType}|${strategyId}`,
      oemFamily,
      manufacturer,
      modelFamily,
      androidApi,
      oemSkinMajor,
      taskType,
      strategyId,
      errorSignature,
      successes,
      failures,
      avgLatencyMs,
    });
  }

  const appVersion = String(body.appVersion ?? "3.0.0").trim().slice(0, 24) || "3.0.0";
  const validatedHealing: Array<{
    oemFamily: string;
    manufacturer: string;
    modelFamily: string;
    androidApi: number;
    oemSkinMajor: number;
    taskType: string;
    failedStrategyId: string | null;
    winningStrategyId: string | null;
    recovered: boolean;
    errorSignature: string;
    summary: string;
    latencyMs: number;
    appVersion: string;
  }> = [];

  for (const raw of body.healingEvents ?? []) {
    if (
      containsForbiddenPii(raw.manufacturer) ||
      containsForbiddenPii(raw.modelFamily) ||
      containsForbiddenPii(raw.errorSignature) ||
      containsForbiddenPii(raw.summary)
    ) {
      return c.json({ error: "REJECTED_PII: Self-healing payload must never contain emails, IMEIs, or serial numbers." }, 400);
    }

    const oemFamily = String(raw.oemFamily ?? "");
    const taskType = String(raw.taskType ?? "");
    if (!ALLOWED_OEM_FAMILIES.has(oemFamily) || !ALLOWED_TASK_TYPES.has(taskType)) {
      continue;
    }

    const failedRaw = typeof raw.failedStrategyId === "string" ? raw.failedStrategyId.trim() : "";
    const winningRaw = typeof raw.winningStrategyId === "string" ? raw.winningStrategyId.trim() : "";
    const failedStrategyId = failedRaw && ALLOWED_STRATEGY_IDS.has(failedRaw) ? failedRaw : null;
    const winningStrategyId = winningRaw && ALLOWED_STRATEGY_IDS.has(winningRaw) ? winningRaw : null;

    validatedHealing.push({
      oemFamily,
      manufacturer: String(raw.manufacturer ?? "Unknown").trim().slice(0, 32) || "Unknown",
      modelFamily: String(raw.modelFamily ?? "UNKNOWN").trim().toUpperCase().slice(0, 12) || "UNKNOWN",
      androidApi: Math.max(26, Math.min(45, Number(raw.androidApi) || 34)),
      oemSkinMajor: Math.max(0, Math.min(99, Number(raw.oemSkinMajor) || 0)),
      taskType,
      failedStrategyId,
      winningStrategyId,
      recovered: raw.recovered !== false && winningStrategyId !== null,
      errorSignature: String(raw.errorSignature ?? "NONE").trim().slice(0, 160) || "NONE",
      summary: String(raw.summary ?? "").trim().slice(0, 300),
      latencyMs: Math.max(0, Math.min(600000, Number(raw.latencyMs) || 0)),
      appVersion,
    });
  }

  let persisted = 0;
  let healingPersisted = 0;
  const db = c.get("db");
  try {
    for (const row of validated) {
      await db
        .insert(oemPlaybookTelemetry)
        .values(row)
        .onConflictDoUpdate({
          target: oemPlaybookTelemetry.compositeKey,
          set: {
            successes: sql`${oemPlaybookTelemetry.successes} + ${row.successes}`,
            failures: sql`${oemPlaybookTelemetry.failures} + ${row.failures}`,
            errorSignature: row.errorSignature,
            avgLatencyMs: row.avgLatencyMs,
            updatedAt: new Date(),
          },
        });
      persisted++;
    }
    if (validatedHealing.length > 0) {
      await db.insert(aiSelfHealEvents).values(validatedHealing);
      healingPersisted = validatedHealing.length;
    }
  } catch {
    // Do not break client sync if migration 0011/0013 hasn't run yet
  }

  return c.json({
    accepted: validated.length,
    persisted,
    healingAccepted: validatedHealing.length,
    healingPersisted,
    zeroPiiEnforced: true,
  });
});

/**
 * Active Google AI Studio Free-Tier models ordered for fast, reliable workstation replies
 * inside CYVRA's 30-second low-bandwidth desktop timeout; falls back cleanly to CYVRA's
 * built-in deterministic multi-OEM knowledge engine if unavailable or rate-limited.
 */
const GEMINI_COPILOT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"] as const;

/**
 * POST /v1/intelligence/diagnose
 * Cloud AI Troubleshooting Copilot (Zero-PII + Strict Signed-Action Allowlist).
 * Uses Gemini 3.8 Flash (with Gemini 3.5 Flash-Lite fallback) when `GEMINI_API_KEY`
 * is configured on the Worker; falls back cleanly to deterministic multi-OEM
 * knowledge guidance otherwise.
 */
intelligenceRoutes.post("/intelligence/diagnose", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (
    containsForbiddenPii(body.manufacturer) ||
    containsForbiddenPii(body.modelFamily) ||
    containsForbiddenPii(body.errorSignature) ||
    containsForbiddenPii(body.operatorQuestion)
  ) {
    return c.json(
      { error: "REJECTED_PII: Diagnostic requests must never contain emails, IMEIs, or personal identifiers." },
      400,
    );
  }

  const input = {
    oemFamily: ALLOWED_OEM_FAMILIES.has(String(body.oemFamily ?? ""))
      ? String(body.oemFamily)
      : "GENERIC_AOSP",
    oemSkinName: String(body.oemSkinName ?? "Android").slice(0, 40),
    oemSkinVersion: String(body.oemSkinVersion ?? "Unknown").slice(0, 40),
    androidApi: Math.max(26, Math.min(45, Number(body.androidApi) || 34)),
    errorSignature: String(body.errorSignature ?? "NONE").slice(0, 200),
    operatorQuestion: String(body.operatorQuestion ?? "").slice(0, 300),
  };

  const startMs = Date.now();
  const db = c.get("db");

  async function recordDiagnosis(result: DiagnosisOutput, modelUsed: string) {
    try {
      await db.insert(aiDiagnosisLogs).values({
        oemFamily: input.oemFamily,
        oemSkinName: input.oemSkinName,
        oemSkinVersion: input.oemSkinVersion,
        androidApi: input.androidApi,
        errorSignature: input.errorSignature,
        operatorQuestion: input.operatorQuestion,
        headline: result.headline.slice(0, 200),
        source: result.source,
        modelUsed,
        confidencePercent: result.confidencePercent,
        latencyMs: Math.max(0, Date.now() - startMs),
        safeActions: result.safeActions,
      });
    } catch {
      // Non-blocking: never fail operator Ask CYVRA AI guidance if migration 0013 is pending
    }
  }

  const fallback = buildDeterministicDiagnosis(input);
  const apiKey = c.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    await recordDiagnosis(fallback, "deterministic-oem-engine");
    return c.json(fallback);
  }

  try {
    const prompt = [
      "You are CYVRA Mobile's enterprise Android refurbishment & NIST-compliant sanitization copilot.",
      "Reply ONLY with valid JSON matching keys: headline (string), plainEnglishRootCause (string), oemMenuPath (string), stepByStepFix (string[]), safeActions (string[]), confidencePercent (integer 70..99).",
      "NEVER suggest bypassing FRP, rooting, unlocking bootloaders, or running arbitrary shell commands.",
      `safeActions MUST contain ONLY IDs from this exact allowlist: ${Array.from(ALLOWED_SAFE_ACTIONS).join(", ")}.`,
      `Device context: OEM=${input.oemFamily}, Skin=${input.oemSkinName} ${input.oemSkinVersion}, API=${input.androidApi}.`,
      `Error signature: ${input.errorSignature}.`,
      `Operator question: ${input.operatorQuestion || "Explain prerequisite or fix for this device."}`,
    ].join("\n");

    let text: string | undefined;
    let winningModel = "deterministic-oem-engine";
    for (const model of GEMINI_COPILOT_MODELS) {
      const geminiResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              thinkingConfig: {
                thinkingLevel: "LOW",
              },
            },
          }),
          signal: AbortSignal.timeout(18000),
        },
      );

      if (!geminiResp.ok) {
        continue;
      }

      const geminiJson = (await geminiResp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const candidateText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text;
      if (candidateText) {
        text = candidateText;
        winningModel = model;
        break;
      }
    }

    if (!text) {
      await recordDiagnosis(fallback, "deterministic-oem-engine");
      return c.json(fallback);
    }

    const parsed = JSON.parse(text) as Partial<DiagnosisOutput>;
    const filteredActions = Array.isArray(parsed.safeActions)
      ? parsed.safeActions.filter((id): id is string => typeof id === "string" && ALLOWED_SAFE_ACTIONS.has(id))
      : [];

    const responsePayload: DiagnosisOutput = {
      headline: typeof parsed.headline === "string" && parsed.headline.trim() ? parsed.headline.trim() : fallback.headline,
      plainEnglishRootCause:
        typeof parsed.plainEnglishRootCause === "string" && parsed.plainEnglishRootCause.trim()
          ? parsed.plainEnglishRootCause.trim()
          : fallback.plainEnglishRootCause,
      oemMenuPath:
        typeof parsed.oemMenuPath === "string" && parsed.oemMenuPath.trim()
          ? parsed.oemMenuPath.trim()
          : fallback.oemMenuPath,
      stepByStepFix:
        Array.isArray(parsed.stepByStepFix) && parsed.stepByStepFix.length > 0
          ? parsed.stepByStepFix.map((s) => String(s)).slice(0, 6)
          : fallback.stepByStepFix,
      safeActions: filteredActions.length > 0 ? filteredActions : fallback.safeActions,
      confidencePercent:
        typeof parsed.confidencePercent === "number"
          ? Math.max(70, Math.min(99, Math.round(parsed.confidencePercent)))
          : 94,
      source: "CLOUD_GEMINI_COPILOT",
    };
    await recordDiagnosis(responsePayload, winningModel);
    return c.json(responsePayload);
  } catch {
    await recordDiagnosis(fallback, "deterministic-oem-engine");
    return c.json(fallback);
  }
});
