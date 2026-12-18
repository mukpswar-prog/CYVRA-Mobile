import { and, desc, eq, gte, isNull, lte, or } from "drizzle-orm";
import {
  aiDiagnosisLogs,
  aiSelfHealEvents,
  companyProfiles,
  mobileSerials,
  oemPlaybookTelemetry,
  operatorOtpChallenges,
  operatorShiftApprovals,
  payments,
  type AiDiagnosisLogRow,
  type AiSelfHealEventRow,
  type OemPlaybookTelemetryRow,
} from "@cyvra/database/schema";
import type { Database } from "../db";
import { istDay } from "../format/datetime";
import { ALLOWED_OEM_FAMILIES, FLEET_SEED_ENTRIES } from "../intelligence";

export type PlaybookGovernanceStatus = "ACTIVE" | "PINNED" | "QUARANTINED";

export const ANDROID_API_LABELS: Record<number, string> = {
  26: "Android 8.0",
  27: "Android 8.1",
  28: "Android 9",
  29: "Android 10",
  30: "Android 11",
  31: "Android 12",
  32: "Android 12L",
  33: "Android 13",
  34: "Android 14",
  35: "Android 15",
  36: "Android 16",
  37: "Android 17",
};

export function androidLabelForApi(api: number): string {
  return ANDROID_API_LABELS[api] ?? `API ${api}`;
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function buildCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const headLine = headers.map(csvCell).join(",");
  const bodyLines = rows.map((row) => row.map(csvCell).join(","));
  return [headLine, ...bodyLines].join("\r\n");
}

function isoOrNull(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

export async function safeSelect<T>(fn: () => Promise<T[]>, fallback: T[] = []): Promise<{ rows: T[]; missing: boolean }> {
  try {
    return { rows: await fn(), missing: false };
  } catch {
    return { rows: fallback, missing: true };
  }
}

export function buildOemMatrixAndBacklog(
  playbooks: readonly OemPlaybookTelemetryRow[],
  healingEvents: readonly AiSelfHealEventRow[],
  diagnosisLogs: readonly AiDiagnosisLogRow[],
) {
  type CellAcc = {
    oemFamily: string;
    androidApi: number;
    executions: number;
    successes: number;
    failures: number;
    healCount: number;
    diagnosisCount: number;
    errorCounts: Map<string, number>;
  };

  const matrixMap = new Map<string, CellAcc>();
  const ensureCell = (oemFamily: string, androidApi: number): CellAcc => {
    const key = `${oemFamily}|${androidApi}`;
    let cell = matrixMap.get(key);
    if (!cell) {
      cell = {
        oemFamily,
        androidApi,
        executions: 0,
        successes: 0,
        failures: 0,
        healCount: 0,
        diagnosisCount: 0,
        errorCounts: new Map(),
      };
      matrixMap.set(key, cell);
    }
    return cell;
  };

  for (const row of playbooks) {
    const cell = ensureCell(row.oemFamily, row.androidApi);
    cell.executions += row.successes + row.failures;
    cell.successes += row.successes;
    cell.failures += row.failures;
    if (row.errorSignature && row.errorSignature !== "NONE" && row.failures > 0) {
      cell.errorCounts.set(row.errorSignature, (cell.errorCounts.get(row.errorSignature) ?? 0) + row.failures);
    }
  }

  for (const ev of healingEvents) {
    const cell = ensureCell(ev.oemFamily, ev.androidApi);
    cell.healCount += 1;
    if (!ev.recovered) {
      cell.failures += 1;
      cell.executions += 1;
    }
    if (ev.errorSignature && ev.errorSignature !== "NONE") {
      cell.errorCounts.set(ev.errorSignature, (cell.errorCounts.get(ev.errorSignature) ?? 0) + 1);
    }
  }

  for (const log of diagnosisLogs) {
    const cell = ensureCell(log.oemFamily, log.androidApi);
    cell.diagnosisCount += 1;
    if (log.errorSignature && log.errorSignature !== "NONE") {
      cell.errorCounts.set(log.errorSignature, (cell.errorCounts.get(log.errorSignature) ?? 0) + 1);
    }
  }

  const oemMatrix = Array.from(matrixMap.values())
    .map((cell) => {
      const reliabilityPercent =
        cell.executions > 0 ? Math.round((cell.successes / cell.executions) * 100) : cell.diagnosisCount > 0 ? 75 : 100;
      let topErrorSignature = "NONE";
      let topErrorCount = 0;
      for (const [sig, cnt] of cell.errorCounts.entries()) {
        if (cnt > topErrorCount) {
          topErrorSignature = sig;
          topErrorCount = cnt;
        }
      }
      const status: "HEALTHY" | "WATCH" | "ACTION_NEEDED" =
        reliabilityPercent < 85 || cell.failures >= 5 ? "ACTION_NEEDED" : reliabilityPercent < 95 || cell.diagnosisCount >= 3 ? "WATCH" : "HEALTHY";

      return {
        oemFamily: cell.oemFamily,
        androidApi: cell.androidApi,
        androidLabel: androidLabelForApi(cell.androidApi),
        executions: cell.executions,
        successes: cell.successes,
        failures: cell.failures,
        reliabilityPercent,
        healCount: cell.healCount,
        diagnosisCount: cell.diagnosisCount,
        topErrorSignature,
        status,
      };
    })
    .sort((a, b) => a.reliabilityPercent - b.reliabilityPercent || b.failures + b.diagnosisCount - (a.failures + a.diagnosisCount));

  type BacklogAcc = {
    key: string;
    oemFamily: string;
    androidApi: number;
    taskType: string;
    errorSignature: string;
    occurrences: number;
    unrecoveredCount: number;
    diagnosisCount: number;
    suggestedAction: string;
  };
  const backlogMap = new Map<string, BacklogAcc>();
  const touchBacklog = (
    oemFamily: string,
    androidApi: number,
    taskType: string,
    errorSignature: string,
    suggestedAction: string,
  ): BacklogAcc => {
    const sig = (errorSignature || "UNSPECIFIED").slice(0, 120);
    const key = `${oemFamily}|${androidApi}|${taskType}|${sig}`;
    let entry = backlogMap.get(key);
    if (!entry) {
      entry = {
        key,
        oemFamily,
        androidApi,
        taskType,
        errorSignature: sig,
        occurrences: 0,
        unrecoveredCount: 0,
        diagnosisCount: 0,
        suggestedAction,
      };
      backlogMap.set(key, entry);
    }
    return entry;
  };

  for (const ev of healingEvents) {
    if (!ev.recovered || (ev.errorSignature && ev.errorSignature !== "NONE")) {
      const item = touchBacklog(
        ev.oemFamily,
        ev.androidApi,
        ev.taskType,
        ev.errorSignature,
        ev.recovered
          ? `Review primary strategy stability for ${ev.oemFamily} (${androidLabelForApi(ev.androidApi)}) on ${ev.taskType}; auto-fallback succeeded.`
          : `All signed strategies failed for ${ev.oemFamily} (${androidLabelForApi(ev.androidApi)}) on ${ev.taskType}. Add new signed strategy in SignedPlaybookCatalog.`,
      );
      item.occurrences += 1;
      if (!ev.recovered) item.unrecoveredCount += 1;
    }
  }

  for (const pb of playbooks) {
    const total = pb.successes + pb.failures;
    const failureRate = total > 0 ? pb.failures / total : 0;
    if (pb.failures > 0 && (failureRate >= 0.15 || pb.failures >= 3)) {
      const item = touchBacklog(
        pb.oemFamily,
        pb.androidApi,
        pb.taskType,
        pb.errorSignature === "NONE" ? `${pb.strategyId}_FAILURE` : pb.errorSignature,
        `Strategy ${pb.strategyId} recorded ${pb.failures} failure(s) (${Math.round(failureRate * 100)}%). Evaluate Quarantine or replacement strategy.`,
      );
      item.occurrences += pb.failures;
    }
  }

  for (const log of diagnosisLogs) {
    const item = touchBacklog(
      log.oemFamily,
      log.androidApi,
      "ASK_CYVRA_AI",
      log.errorSignature,
      `Operators queried Ask CYVRA AI (${log.oemSkinName} ${log.oemSkinVersion}). Consider folding guidance into Step 2 Setup Guide / Pre-Check automation.`,
    );
    item.diagnosisCount += 1;
    item.occurrences += 1;
  }

  const rdBacklog = Array.from(backlogMap.values())
    .map((item) => {
      const priority: "HIGH" | "MEDIUM" | "LOW" =
        item.unrecoveredCount > 0 || item.occurrences >= 5 ? "HIGH" : item.occurrences >= 2 ? "MEDIUM" : "LOW";
      return {
        ...item,
        androidLabel: androidLabelForApi(item.androidApi),
        priority,
      };
    })
    .sort(
      (a, b) =>
        b.unrecoveredCount - a.unrecoveredCount ||
        b.occurrences - a.occurrences ||
        b.diagnosisCount - a.diagnosisCount,
    )
    .slice(0, 40);

  return {
    oemFamilies: Array.from(ALLOWED_OEM_FAMILIES),
    seedCount: FLEET_SEED_ENTRIES.length,
    oemMatrix,
    rdBacklog,
  };
}

export async function loadIntelligenceData(db: Database) {
  const playbooksRes = await safeSelect<OemPlaybookTelemetryRow>(() =>
    db.select().from(oemPlaybookTelemetry).orderBy(desc(oemPlaybookTelemetry.updatedAt)).limit(250),
  );
  const healRes = await safeSelect<AiSelfHealEventRow>(() =>
    db.select().from(aiSelfHealEvents).orderBy(desc(aiSelfHealEvents.createdAt)).limit(100),
  );
  const diagRes = await safeSelect<AiDiagnosisLogRow>(() =>
    db.select().from(aiDiagnosisLogs).orderBy(desc(aiDiagnosisLogs.createdAt)).limit(100),
  );

  const playbooks = playbooksRes.rows.map((row) => {
    const total = row.successes + row.failures;
    const gov = (row as { governanceStatus?: string }).governanceStatus ?? "ACTIVE";
    return {
      id: row.id,
      oemFamily: row.oemFamily,
      manufacturer: row.manufacturer,
      modelFamily: row.modelFamily,
      androidApi: row.androidApi,
      androidLabel: androidLabelForApi(row.androidApi),
      oemSkinMajor: row.oemSkinMajor,
      taskType: row.taskType,
      strategyId: row.strategyId,
      errorSignature: row.errorSignature,
      successes: row.successes,
      failures: row.failures,
      successRatePercent: total > 0 ? Math.round((row.successes / total) * 100) : 100,
      avgLatencyMs: row.avgLatencyMs,
      governanceStatus: gov as PlaybookGovernanceStatus,
      governanceNote: (row as { governanceNote?: string | null }).governanceNote ?? null,
      governedBy: (row as { governedBy?: string | null }).governedBy ?? null,
      governedAt: isoOrNull((row as { governedAt?: Date | null }).governedAt),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  const totalSuccesses = playbooks.reduce((s, r) => s + r.successes, 0);
  const totalFailures = playbooks.reduce((s, r) => s + r.failures, 0);
  const totalExecutions = totalSuccesses + totalFailures;
  const firstTrySuccessRate = totalExecutions > 0 ? Math.round((totalSuccesses / totalExecutions) * 100) : 100;

  const selfHealCount = healRes.rows.filter((e) => e.recovered).length;
  const unmitigatedCount = healRes.rows.filter((e) => !e.recovered).length;
  const diagnosisCount = diagRes.rows.length;
  const cloudGeminiCount = diagRes.rows.filter((d) => d.source === "CLOUD_GEMINI_COPILOT").length;
  const offlineEngineCount = diagnosisCount - cloudGeminiCount;
  const avgDiagnosisLatencyMs =
    diagnosisCount > 0 ? Math.round(diagRes.rows.reduce((s, d) => s + d.latencyMs, 0) / diagnosisCount) : 0;

  const { oemFamilies, seedCount, oemMatrix, rdBacklog } = buildOemMatrixAndBacklog(
    playbooksRes.rows,
    healRes.rows,
    diagRes.rows,
  );

  return {
    migrationPending: playbooksRes.missing || healRes.missing || diagRes.missing,
    kpis: {
      totalExecutions,
      totalSuccesses,
      totalFailures,
      firstTrySuccessRate,
      selfHealCount,
      unmitigatedCount,
      diagnosisCount,
      cloudGeminiCount,
      offlineEngineCount,
      cloudGeminiPercent: diagnosisCount > 0 ? Math.round((cloudGeminiCount / diagnosisCount) * 100) : 0,
      avgDiagnosisLatencyMs,
      activePlaybooksCount: playbooks.filter((p) => p.governanceStatus === "ACTIVE").length,
      pinnedPlaybooksCount: playbooks.filter((p) => p.governanceStatus === "PINNED").length,
      quarantinedPlaybooksCount: playbooks.filter((p) => p.governanceStatus === "QUARANTINED").length,
      seedPlaybooksCount: seedCount,
    },
    oemFamilies,
    playbooks,
    healingFeed: healRes.rows.slice(0, 60).map((e) => ({
      id: e.id,
      oemFamily: e.oemFamily,
      manufacturer: e.manufacturer,
      modelFamily: e.modelFamily,
      androidApi: e.androidApi,
      androidLabel: androidLabelForApi(e.androidApi),
      oemSkinMajor: e.oemSkinMajor,
      taskType: e.taskType,
      failedStrategyId: e.failedStrategyId,
      winningStrategyId: e.winningStrategyId,
      recovered: e.recovered,
      errorSignature: e.errorSignature,
      summary: e.summary,
      latencyMs: e.latencyMs,
      appVersion: e.appVersion,
      createdAt: e.createdAt.toISOString(),
    })),
    diagnosisFeed: diagRes.rows.slice(0, 60).map((d) => ({
      id: d.id,
      oemFamily: d.oemFamily,
      oemSkinName: d.oemSkinName,
      oemSkinVersion: d.oemSkinVersion,
      androidApi: d.androidApi,
      androidLabel: androidLabelForApi(d.androidApi),
      errorSignature: d.errorSignature,
      operatorQuestion: d.operatorQuestion,
      headline: d.headline,
      source: d.source,
      modelUsed: d.modelUsed,
      confidencePercent: d.confidencePercent,
      latencyMs: d.latencyMs,
      safeActions: Array.isArray(d.safeActions) ? d.safeActions : [],
      createdAt: d.createdAt.toISOString(),
    })),
    oemMatrix,
    rdBacklog,
  };
}

export async function loadManagementBiData(db: Database, from: Date, to: Date) {
  const serialsRes = await safeSelect(() =>
    db
      .select()
      .from(mobileSerials)
      .where(and(gte(mobileSerials.createdAt, from), lte(mobileSerials.createdAt, to)))
      .orderBy(desc(mobileSerials.createdAt)),
  );
  const paymentsRes = await safeSelect(() => db.select().from(payments));
  const payByLicence = new Map<string, (typeof paymentsRes.rows)[number]>();
  for (const p of paymentsRes.rows) {
    payByLicence.set(p.licenceId, p);
  }

  const serialRows = serialsRes.rows;
  let paymentPending = 0;
  let paid = 0;
  let issued = 0;
  let activeBound = 0;
  let suspendedOrRevoked = 0;
  let emailDeliveryFailures = 0;

  const slabMap = new Map<string, { planCode: string; requests: number; issued: number; bound: number }>();
  const methodMap = new Map<string, number>();
  const stateMap = new Map<string, number>();

  for (const row of serialRows) {
    const pay = payByLicence.get(row.id);
    if (pay?.status === "PAID") paid += 1;
    else paymentPending += 1;

    if (row.status === "ISSUED" || row.status === "ACTIVE") issued += 1;
    if (row.hostBindingStatus === "BOUND") activeBound += 1;
    if (row.status === "SUSPENDED" || row.status === "REVOKED") suspendedOrRevoked += 1;
    if (row.emailError) emailDeliveryFailures += 1;

    const slab = slabMap.get(row.planCode) ?? { planCode: row.planCode, requests: 0, issued: 0, bound: 0 };
    slab.requests += 1;
    if (row.status === "ISSUED" || row.status === "ACTIVE") slab.issued += 1;
    if (row.hostBindingStatus === "BOUND") slab.bound += 1;
    slabMap.set(row.planCode, slab);

    const method = pay?.paymentMethod ?? (pay?.status === "PAID" ? "UNSPECIFIED" : "UNPAID");
    methodMap.set(method, (methodMap.get(method) ?? 0) + 1);

    const st = (row.state ?? "").trim() || "Unspecified";
    stateMap.set(st, (stateMap.get(st) ?? 0) + 1);
  }

  const totalRequests = serialRows.length;
  const conversionRatePercent = totalRequests > 0 ? Math.round((issued / totalRequests) * 100) : 0;

  const intel = await loadIntelligenceData(db);
  const now = new Date();
  const shiftsRes = await safeSelect(() =>
    db
      .select()
      .from(operatorShiftApprovals)
      .where(and(gte(operatorShiftApprovals.approvedAt, from), lte(operatorShiftApprovals.approvedAt, to)))
      .orderBy(desc(operatorShiftApprovals.approvedAt)),
  );
  const companiesRes = await safeSelect(() => db.select().from(companyProfiles));
  const otpRes = await safeSelect(() =>
    db
      .select()
      .from(operatorOtpChallenges)
      .where(and(gte(operatorOtpChallenges.createdAt, from), lte(operatorOtpChallenges.createdAt, to))),
  );

  let activeShiftsNow = 0;
  let revokedShiftsInRange = 0;
  const byCompanyMap = new Map<
    string,
    { companyName: string; facilityLocation: string; registeredEmail: string; shifts: number; activeNow: number; technicians: Set<string> }
  >();
  for (const s of shiftsRes.rows) {
    const isRevoked = Boolean(s.revokedAt);
    const isActive = !isRevoked && s.expiresAt.getTime() > now.getTime();
    if (isActive) activeShiftsNow += 1;
    if (isRevoked) revokedShiftsInRange += 1;
    const key = `${s.companyName}|${s.registeredEmail}`;
    let entry = byCompanyMap.get(key);
    if (!entry) {
      entry = {
        companyName: s.companyName,
        facilityLocation: s.facilityLocation,
        registeredEmail: s.registeredEmail,
        shifts: 0,
        activeNow: 0,
        technicians: new Set(),
      };
      byCompanyMap.set(key, entry);
    }
    entry.shifts += 1;
    if (isActive) entry.activeNow += 1;
    entry.technicians.add(s.employeeId || s.technicianName);
  }

  const failedOtpAttemptsInRange = otpRes.rows.reduce((sum, r) => sum + (r.attempts ?? 0), 0);
  const estimatedBenchHoursSaved =
    Math.round(((intel.kpis.selfHealCount * 12 + intel.kpis.diagnosisCount * 15) / 60) * 10) / 10;

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    commercial: {
      totalRequests,
      paymentPending,
      paid,
      issued,
      activeBound,
      suspendedOrRevoked,
      emailDeliveryFailures,
      conversionRatePercent,
      bySlab: Array.from(slabMap.values()).sort((a, b) => b.requests - a.requests),
      byPaymentMethod: Array.from(methodMap.entries()).map(([method, count]) => ({ method, count })),
      byState: Array.from(stateMap.entries())
        .map(([state, count]) => ({ state, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 12),
    },
    aiRoi: {
      totalExecutions: intel.kpis.totalExecutions,
      overallSuccessRatePercent: intel.kpis.firstTrySuccessRate,
      selfHealRecoveries: intel.kpis.selfHealCount,
      unmitigatedFailures: intel.kpis.unmitigatedCount,
      diagnosisQueries: intel.kpis.diagnosisCount,
      cloudGeminiPercent: intel.kpis.cloudGeminiPercent,
      avgDiagnosisLatencyMs: intel.kpis.avgDiagnosisLatencyMs,
      estimatedBenchHoursSaved,
      topHealedQuirks: intel.healingFeed.slice(0, 10),
    },
    oemUpgrade: {
      oemMatrix: intel.oemMatrix,
      rdBacklog: intel.rdBacklog,
    },
    shiftGovernance: {
      onboardedCompanies: companiesRes.rows.length,
      totalShiftsInRange: shiftsRes.rows.length,
      activeShiftsNow,
      revokedShiftsInRange,
      failedOtpAttemptsInRange,
      byCompany: Array.from(byCompanyMap.values())
        .map((c) => ({
          companyName: c.companyName,
          facilityLocation: c.facilityLocation,
          registeredEmail: c.registeredEmail,
          shifts: c.shifts,
          activeNow: c.activeNow,
          uniqueTechnicians: c.technicians.size,
        }))
        .sort((a, b) => b.shifts - a.shifts),
    },
    migrationPending: intel.migrationPending || shiftsRes.missing || companiesRes.missing,
  };
}

export function managementPackCsv(
  pack: string,
  bi: Awaited<ReturnType<typeof loadManagementBiData>>,
): { csv: string; filename: string } {
  const day = istDay();
  switch (pack) {
    case "commercial":
      return {
        filename: `CYVRA-Management-commercial-${day}.csv`,
        csv: buildCsv(
          ["Metric", "Value", "Window From (IST)", "Window To (IST)"],
          [
            ["Total Licence Requests", bi.commercial.totalRequests, new Date(bi.from), new Date(bi.to)],
            ["Payment Pending", bi.commercial.paymentPending, new Date(bi.from), new Date(bi.to)],
            ["Paid Orders", bi.commercial.paid, new Date(bi.from), new Date(bi.to)],
            ["Issued Licences", bi.commercial.issued, new Date(bi.from), new Date(bi.to)],
            ["Bound Workstations", bi.commercial.activeBound, new Date(bi.from), new Date(bi.to)],
            ["Suspended / Revoked", bi.commercial.suspendedOrRevoked, new Date(bi.from), new Date(bi.to)],
            ["Email Delivery Failures", bi.commercial.emailDeliveryFailures, new Date(bi.from), new Date(bi.to)],
            ["Conversion Rate (%)", bi.commercial.conversionRatePercent, new Date(bi.from), new Date(bi.to)],
            ...bi.commercial.bySlab.map((s) => [`Slab ${s.planCode} (Issued/Bound)`, `${s.requests} req / ${s.issued} iss / ${s.bound} bound`, new Date(bi.from), new Date(bi.to)]),
          ],
        ),
      };
    case "ai_roi":
      return {
        filename: `CYVRA-Management-ai-roi-${day}.csv`,
        csv: buildCsv(
          ["Metric / OEM", "Detail", "Value", "Status"],
          [
            ["Total AI Strategy Executions", "Fleet-wide signed playbooks", bi.aiRoi.totalExecutions, "RECORDED"],
            ["First-Try Pass Rate (%)", "Successful on attempt #1", `${bi.aiRoi.overallSuccessRatePercent}%`, "ACTIVE"],
            ["Autonomous Self-Heal Recoveries", "Silent fallback switches", bi.aiRoi.selfHealRecoveries, "RECOVERED"],
            ["Unmitigated New-OS Failures", "Requires engineering sprint", bi.aiRoi.unmitigatedFailures, "R&D_QUEUE"],
            ["Ask CYVRA AI Queries", `${bi.aiRoi.cloudGeminiPercent}% Cloud Gemini`, bi.aiRoi.diagnosisQueries, "ZERO_PII"],
            ["Estimated Customer Bench Hours Saved", "12m auto-heal / 15m AI assist", bi.aiRoi.estimatedBenchHoursSaved, "ROI"],
            ...bi.aiRoi.topHealedQuirks.map((h) => [
              `${h.oemFamily} (${h.androidLabel})`,
              `${h.failedStrategyId ?? "PRIMARY"} -> ${h.winningStrategyId ?? "NONE"}`,
              h.errorSignature,
              h.recovered ? "RECOVERED" : "UNMITIGATED",
            ]),
          ],
        ),
      };
    case "oem_upgrade":
      return {
        filename: `CYVRA-Management-oem-upgrade-${day}.csv`,
        csv: buildCsv(
          ["Priority", "OEM Family", "OS / API", "Task Type", "Error Signature", "Occurrences", "Unmitigated", "Recommended Action"],
          bi.oemUpgrade.rdBacklog.map((r) => [
            r.priority,
            r.oemFamily,
            `${r.androidLabel} (API ${r.androidApi})`,
            r.taskType,
            r.errorSignature,
            r.occurrences,
            r.unmitigatedCount,
            r.suggestedAction,
          ]),
        ),
      };
    case "shifts":
      return {
        filename: `CYVRA-Management-shifts-${day}.csv`,
        csv: buildCsv(
          ["Company Name", "Facility Location", "Registered Email", "Total 12h Shifts", "Active Now", "Unique Technicians"],
          bi.shiftGovernance.byCompany.map((c) => [
            c.companyName,
            c.facilityLocation,
            c.registeredEmail,
            c.shifts,
            c.activeNow,
            c.uniqueTechnicians,
          ]),
        ),
      };
    default:
      return {
        filename: `CYVRA-Management-executive-summary-${day}.csv`,
        csv: buildCsv(
          ["Section", "KPI", "Value"],
          [
            ["Commercial Funnel", "Total Licence Requests", bi.commercial.totalRequests],
            ["Commercial Funnel", "Paid Licences", bi.commercial.paid],
            ["Commercial Funnel", "Issued Licences", bi.commercial.issued],
            ["Commercial Funnel", "Bound Workstations", bi.commercial.activeBound],
            ["Commercial Funnel", "Conversion Rate (%)", `${bi.commercial.conversionRatePercent}%`],
            ["Customer Shifts", "Onboarded Customer Sites", bi.shiftGovernance.onboardedCompanies],
            ["Customer Shifts", "12h Shifts in Range", bi.shiftGovernance.totalShiftsInRange],
            ["Customer Shifts", "Active 12h Shifts Right Now", bi.shiftGovernance.activeShiftsNow],
            ["Customer Shifts", "Failed OTP Attempts", bi.shiftGovernance.failedOtpAttemptsInRange],
            ["AI & Self-Healing", "Fleet Playbook Executions", bi.aiRoi.totalExecutions],
            ["AI & Self-Healing", "First-Try Success Rate", `${bi.aiRoi.overallSuccessRatePercent}%`],
            ["AI & Self-Healing", "Self-Heal Recoveries", bi.aiRoi.selfHealRecoveries],
            ["AI & Self-Healing", "Ask CYVRA AI Queries", bi.aiRoi.diagnosisQueries],
            ["AI & Self-Healing", "Est. Bench Hours Saved", bi.aiRoi.estimatedBenchHoursSaved],
            ["R&D Backlog", "Priority Upgrade Items", bi.oemUpgrade.rdBacklog.length],
          ],
        ),
      };
  }
}

export function normalizePlaybookStatus(raw: unknown): PlaybookGovernanceStatus | null {
  const s = String(raw ?? "").trim().toUpperCase();
  if (s === "ACTIVE" || s === "PINNED" || s === "QUARANTINED") return s;
  return null;
}

export { and, desc, eq, isNull, or };
