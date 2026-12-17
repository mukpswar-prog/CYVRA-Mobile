import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";
import { ActivationScreen, type ActivationFields } from "./activation/ActivationScreen";
import { useActivation } from "./activation/ActivationGate";
import {
  OperatorAttestationScreen,
  type AttestationSlotItem,
  type ChecklistCheck,
} from "./attestation/OperatorAttestationScreen";
import {
  SanitizationOemScreen,
  type AssistedResetData,
  type ClosureReportData,
  type PostRebootWatchData,
  type SanitizationSlotItem,
  type SanitizationSlotSummary,
  type SanitizePrereqData,
} from "./sanitization/SanitizationOemScreen";
import {
  SetupGuideScreen,
  type AiDiagnosisResponse,
  type OemIntelligenceStatus,
} from "./guide/SetupGuideScreen";
import { OemVerificationScreen } from "./oem/OemVerificationScreen";
import {
  OperatorAuthScreen,
  type OperatorOtpChallenge,
  type OperatorOtpRequestPayload,
  type OperatorSessionState,
  type OperatorShift,
} from "./operator/OperatorAuthScreen";
import { HelpTip } from "./ui/HelpTip";
import cyvoriqLogo from "./assets/cyvoriq-solutions.png";
import { LedgerScreen } from "./ledger/LedgerScreen";
import type { LedgerReadResult } from "./ledger/parseLedger";
import { nextScanBinding } from "./scanBinding";

/**
 * Commit this bundle was built from, injected by `vite.config.ts`.
 *
 * CI sets `GITHUB_SHA`, so a shipped installer names a real commit; a local
 * build says `development` rather than pretending to be a revision.
 */
declare const __CYVRA_BUILD_COMMIT__: string;

const BUILD_COMMIT: string = __CYVRA_BUILD_COMMIT__;

/**
 * Number of fixed slots on the Connected Devices dashboard.
 *
 * A slot is a position on the board, not a phone: on a workstation with one
 * handset attached, 49 slots are empty and that is the normal case. This
 * number bounds what the dashboard can display. It is not a claim that 50
 * phones are present, and it is not the scan allowance - the Host reports
 * that separately as `scansRemaining`.
 */
const DEVICE_SLOT_CAPACITY = 50;

/** CYVRA.01 .. CYVRA.50 - a dashboard slot number, never a serial or a report ID. */
const slotLabelFor = (slotNumber: number): string =>
  `CYVRA.${slotNumber.toString().padStart(2, "0")}`;

type HostInfoResult = {
  connected: boolean;
  protocolVersion: string;
  requestId: string;
  hostVersion: string;
};

type ActivationDecision = {
  state: "enter" | "needsActivation" | "refused" | "localFault";
  offline: boolean;
  message: string | null;
  termsVersion: string;
};

type ActivationStatusInfo = {
  activated: boolean;
  customerEmail: string | null;
  storedAt: string | null;
  serverTime: string | null;
};

type HostError = {
  code: string;
  message: string;
};

/**
 * One line of exactly what the Kotlin Host writes on stdout.
 *
 * `status` and `error` are carried through untouched so a refusal
 * (`LICENSE_REQUIRED`, `SANITIZE_PHRASE_MISMATCH`) and the decision D-1
 * blocked outcome are rendered as the Host reported them rather than being
 * flattened into a generic failure. `payload` is typed `unknown` on purpose:
 * nothing is read from it until `payloadOf` has narrowed it to an object
 * coming off an `OK` envelope.
 */
type HostEnvelope = {
  protocolVersion: string;
  requestId: string;
  status: "OK" | "ERROR";
  hostVersion: string;
  payload: unknown;
  error: HostError | null;
};

type DeviceDescriptor = {
  serial: string;
  state: string;
  product?: string | null;
  model?: string | null;
  device?: string | null;
};

/** Result of the existing `get_device_state` command (unchanged P1 surface). */
type DeviceStateResult = {
  connectionState: string;
  usbState: string;
  adbState: string;
  adbAvailable: boolean;
  readyToScan: boolean;
  statusMessage: string;
  operatorActionRequired: string | null;
  device: DeviceDescriptor | null;
};

/**
 * One row of the Host's read-only `GET_CONNECTED_DEVICES` answer.
 *
 * Every field is optional on purpose. The Host only emits a value it actually
 * read: an unknown model or make is simply absent and the table renders the
 * literal "Not reported", never a guess. `imeiReason` replaces `imei` for
 * every row this build can answer, because an IMEI is not readable over the
 * phone connection and the workstation does not invent one.
 */
type ConnectedDevice = {
  transport?: string;
  serial: string;
  state: "detected" | "unauthorized" | "authorized" | "disconnected";
  model?: string;
  make?: string;
  imei?: string;
  imeiReason?: string;
  portOrLocation?: string;
  agentInstalled?: boolean;
  agentStatus?: string;
  agentVersion?: string;
  scanCapability?: string;
  sanitizationCapability?: string;
  qualifiedMethod?: string;
  opaqueReference?: string;
  deviceLifecycleId?: string;
};

/** The payload shape the Host returns for `GET_CONNECTED_DEVICES`. */
type ConnectedDevicesPayload = {
  adbAvailable?: boolean;
  devices?: ConnectedDevice[];
};

/** Lifecycle of one phone's row in the device table. Presentation only. */
type DeviceRowPhase = "idle" | "scanning" | "reporting" | "sanitize" | "exported";

type DeviceRowStatus = "Not started" | "In progress" | "Ok" | "Failed";

type DeviceRowState = {
  phase: DeviceRowPhase;
  status: DeviceRowStatus;
  reason: string;
  /** True only after `EXPORT_REPORT` returned OK for this serial. */
  exportedOk: boolean;
  /**
   * This phone's own six-stage bar.
   *
   * Written only where an operation already patches this row, so every entry
   * traces to a Host response that named this serial - never to a global
   * envelope belonging to whichever phone happened to be scanned last.
   * Optional so a row that has done nothing simply has no entries, which the
   * bar renders as `pending`.
   */
  stages?: Partial<Record<StageKey, StageRecord>>;
};

/**
 * The six stages of the workflow bar, in display order.
 *
 * These are presentation labels for the same six operations the wizard runs;
 * `StageKey` maps onto `StepKey` below by name, so no second set of stage
 * definitions is introduced.
 */
type StageKey = "connect" | "scan" | "applications" | "sanitize" | "verify" | "download";

/**
 * How one stage of one phone's workflow is doing.
 *
 *   PENDING       nothing has been attempted for this phone
 *   IN PROGRESS   an operation for this phone has genuinely started
 *   COMPLETED     the operation reported full success
 *   PARTIAL       the operation answered, but its own result says the outcome
 *                 was incomplete - never rendered as full success
 *   BLOCKED       the Host answered and governance refused it - never a success
 *   FAILED        the operation refused or the bridge failed
 */
type StageTone =
  | "pending"
  | "in-progress"
  | "completed"
  | "partial"
  | "blocked"
  | "failed";

type StageRecord = {
  tone: StageTone;
  /** Short operator-facing sentence. Carries the reason for anything not OK. */
  note: string;
  /** Local wall-clock time the operation reported, "HH:MM". */
  at?: string;
};

type SanitizeStage = "start" | "authorize" | "confirm" | "execute";

const EMPTY_SANITIZE: Record<SanitizeStage, HostEnvelope | null> = {
  start: null,
  authorize: null,
  confirm: null,
  execute: null,
};

type DeviceSessionEnvelopes = {
  scan: HostEnvelope | null;
  inventory: HostEnvelope | null;
  checklistRecorded: HostEnvelope | null;
  checklistAnswers: Record<string, string>;
  sanitize: Record<SanitizeStage, HostEnvelope | null>;
  exported: HostEnvelope | null;
  finalised: HostEnvelope | null;
};

const EMPTY_DEVICE_ENVELOPES: DeviceSessionEnvelopes = {
  scan: null,
  inventory: null,
  checklistRecorded: null,
  checklistAnswers: {},
  sanitize: EMPTY_SANITIZE,
  exported: null,
  finalised: null,
};

type UpdateCheckResult = {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  status: string;
  message: string;
  downloadUrl: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  releasedAt: string | null;
  notes: string | null;
  manifestSource: string | null;
};

type UpdateInstallResult = {
  launched: boolean;
  version: string;
  sha256Verified: boolean;
  installerPath: string;
  message: string;
};

type SanitizePrereqState = SanitizePrereqData;
type AssistedResetResult = AssistedResetData;

type StepKey = "connect" | "scan" | "inventory" | "sanitize" | "checklist" | "export";

/**
 * One entry per stage of the operator wizard.
 *
 * Everything here is static interface text: it names the stage, tells the
 * operator what to do, and labels the stage's single primary action. It never
 * describes a result - every value shown *inside* a stage still comes from a
 * Host response. No protocol command name appears in any of these strings;
 * the interface never shows one at all.
 */
type StepMeta = {
  key: StepKey;
  index: number;
  label: string;
  heading: string;
  /** The single orange primary action for this stage. */
  primary: string;
  purpose: string;
  now: string;
  next: string;
};

const STEPS: StepMeta[] = [
  {
    key: "connect",
    index: 1,
    label: "Connect",
    heading: "Workstation and phone connection",
    primary: "Check connection",
    purpose:
      "Confirm this laptop is ready, and that the phone is plugged in and allowed to talk to it.",
    now: "Plug the phone into any USB port with a data cable, then unlock it and allow this computer when the phone asks.",
    next: "When the phone says it is ready you can scan it in the next step.",
  },
  {
    key: "scan",
    index: 2,
    label: "Scan",
    heading: "Scan the connected phone",
    primary: "Scan phone",
    purpose:
      "Read the phone's identity and the list of applications installed on it, without copying any personal content.",
    now: "Check which phone is shown below, add your operator ID if your site uses one, then start the scan.",
    next: "The scan produces the report that every later step reads from.",
  },
  {
    key: "inventory",
    index: 3,
    label: "Applications",
    heading: "Applications found on the phone",
    primary: "Load applications",
    purpose:
      "Show which applications are installed on the phone, and how trustworthy that list is.",
    now: "Load the list and read the completeness figures - a filtered list is not the same as a complete one.",
    next: "Once you are happy with the list you can download the report.",
  },
  {
    key: "sanitize",
    index: 4,
    label: "Sanitize",
    heading: "Device sanitization & universal reset",
    primary: "Start sanitize guide",
    purpose:
      "Prepare and execute verified NIST SP 800-88 sanitization across Samsung, OPPO/OnePlus/Realme, Xiaomi, Vivo, Pixel, and Motorola.",
    now:
      "Review device readiness below. Silent cryptographic/Device Owner wipe runs once 0 accounts and Device Owner are enrolled; Universal Assisted Reset works immediately on every brand.",
    next:
      "After erasure completes, reconnect the wiped phone at Setup Wizard (OOBE) to seal the verification certificate.",
  },
  {
    key: "checklist",
    index: 5,
    label: "Verify",
    heading: "Operator physical attestation",
    primary: "Open Operator Attestation",
    purpose:
      "Record physical hardware checks performed by a technician (casing, screen, battery safety, ports, cameras, and tamper seals).",
    now:
      "Use the dedicated 50-slot Operator Attestation workspace so every handset's physical checks are bound to its slot and active technician.",
    next:
      "Recorded technician observations are sealed alongside software telemetry in the final controlled report.",
  },
  {
    key: "export",
    index: 6,
    label: "Download",
    heading: "Download the verified report",
    primary: "Download reports",
    purpose: "Save the finished report and its checksum file onto this laptop so you can hand them over.",
    now: "Download the reports and note the file locations the workstation gives you.",
    next: "The files stay with the scan on this laptop; nothing is uploaded anywhere.",
  },
];

/**
 * The six workflow segments, in display order.
 *
 * `key` is the same stage key the wizard uses, so a segment and the operation
 * that drives it can never drift apart. `hue` is presentation only - it gives
 * a segment its colour identity and never decides a state: the state comes
 * from the phone's own `stages` record and is always printed in words beside
 * the symbol, so colour is never the sole signal.
 *
 * `head` is the column header text only, and it is never the accessible name -
 * that stays `label` via `aria-label`, so the full unbroken word is always
 * available to a screen reader.
 *
 * A 52px column cannot hold "Applications" or "Download" on one line. Soft
 * hyphens (U+00AD) were tried first and are NOT honoured here: Chromium /
 * WebView2 declined to use them because the syllable before the break did not
 * fit the content box either, and it fell back to a character-boundary break
 * with no hyphen printed - "Applicatio/ns", which reads as a rendering fault.
 * `hyphens: auto` is also a no-op: that engine ships no hyphenation
 * dictionary, so the property does nothing regardless of the document
 * language.
 *
 * So the break is stated outright: a real hyphen followed by a newline, with
 * `white-space: pre-line` on the header. The hyphen is an ordinary character
 * and is always drawn, so the header reads as typeset ("Applica-" / "tions")
 * instead of accidentally split.
 */
const STAGE_SEGMENTS: { key: StageKey; label: string; hue: string; head: string }[] = [
  { key: "scan", label: "Hardware Scan", hue: "orange", head: "Hardware" },
  { key: "applications", label: "Application Scan", hue: "purple", head: "Applications" },
  { key: "sanitize", label: "Sanitization", hue: "teal", head: "Sanitization" },
  { key: "verify", label: "Verification", hue: "indigo", head: "Verification" },
];

/** Plain-language state word shown inside a segment. */
const STAGE_TONE_TEXT: Record<StageTone, string> = {
  pending: "Pending",
  "in-progress": "In progress",
  completed: "Completed",
  partial: "Partial",
  blocked: "Blocked",
  failed: "Failed",
};

/** Symbol shown inside a segment. Paired with the word, never a replacement. */
const STAGE_TONE_GLYPH: Record<StageTone, string> = {
  pending: "○",
  "in-progress": "◔",
  completed: "✓",
  partial: "◑",
  blocked: "⊘",
  failed: "✕",
};

/** Class-name slug for a stage tone. */
const stageToneSlug: Record<StageTone, string> = {
  pending: "pending",
  "in-progress": "in-progress",
  completed: "completed",
  partial: "partial",
  blocked: "blocked",
  failed: "failed",
};

/** Class-name slug for a derived row status ("In progress" -> "in-progress"). */
const slugify = (value: string): string => value.toLowerCase().replace(/\s+/g, "-");

/**
 * Row state for a slot no phone has ever claimed.
 *
 * One shared object rather than a fresh literal per slot: 50 empty slots would
 * otherwise allocate 50 identical records on every render. Safe to share
 * because every write path replaces the row object instead of mutating it, and
 * `stages` is left absent so an empty slot reads as "nothing has happened here"
 * rather than borrowing any phone's result.
 */
const EMPTY_ROW_STATE: DeviceRowState = Object.freeze({
  phase: "idle",
  status: "Not started",
  reason: "",
  exportedOk: false,
} as const);

/**
 * Execution statuses that mean NO wipe took place.
 *
 * Every status the Host can answer when the purge did not run: the device has
 * no enrolled agent, its eligibility could not be read, or the trigger never
 * reached it. A stage carrying one of these is BLOCKED and is never rendered
 * as completed.
 *
 * `TRIGGERED_AGENT_BASED_REBOOT_PENDING` is deliberately NOT in this list: it
 * means a wipe was requested, and whether it completed is established only
 * later, by post-reset verification.
 *
 * Module scope because `runSanitize` records the sanitize stage against the
 * phone it was sent for, and that function is declared above the point where
 * the list used to live.
 */
const BLOCKED_EXECUTION_STATUSES = [
  "BLOCKED_NOT_ELIGIBLE",
  "BLOCKED_ELIGIBILITY_NOT_ESTABLISHED",
  "FAILED_TRIGGER_NOT_ISSUED",
  // Not a success and not a failure: the command went out and the device stopped
  // answering, which is what a wipe does as it starts. It must be shown as
  // unsettled, never as done and never as failed.
  "TRIGGER_OUTCOME_INDETERMINATE",
];

/**
 * Row label a phone is carried under in the monitoring dashboard.
 *
 * Precedence is chosen so that a row can never read as better than it is:
 *
 *   Disconnected  the phone is gone - stated first, before any colour is read
 *   Scanning      the scan itself is running right now
 *   In progress   some other stage is running right now
 *   Failed        a stage reported failure
 *   Blocked       a stage was refused (governance, or ALLOW not tapped)
 *   Partial       a stage answered with less than full coverage
 *   Completed     every one of the six stages genuinely completed
 *   Pending       otherwise - work remains
 *
 * The property that matters: `Completed` is reached ONLY when all six stages
 * read completed, so an overall status can never launder a blocked Sanitize or
 * a partial Applications answer into a green row. On a build where the purge is
 * held by decision D-1, Sanitize never reaches `completed`, which means no row
 * reports `Completed` - that is the truthful output, not a defect, and it is
 * reported as such rather than papered over.
 */
function overallFor(
  stages: { key: StageKey; tone: StageTone }[],
  disconnected: boolean,
  isClosed = false,
): string {
  // Once a phone has been wiped and sealed with a Device Closure Report PDF,
  // stock Android turns USB Debugging off at Setup Wizard — never downgrade
  // a closed device back to Disconnected!
  if (isClosed) {
    return "Completed";
  }

  if (disconnected) {
    return "Disconnected";
  }

  const toneOf = (key: StageKey): StageTone =>
    stages.find((stage) => stage.key === key)?.tone ?? "pending";

  if (toneOf("scan") === "in-progress") {
    return "Scanning";
  }

  // Operator Physical Attestation (`verify`) is strictly OPTIONAL — pending verification
  // must NEVER prevent a sanitized & closure-verified device from reaching `Completed`.
  const evaluatedStages = stages.filter(
    (stage) => stage.key !== "verify" || stage.tone !== "pending",
  );

  if (evaluatedStages.some((stage) => stage.tone === "in-progress")) {
    return "In progress";
  }

  if (evaluatedStages.some((stage) => stage.tone === "failed")) {
    return "Failed";
  }

  if (evaluatedStages.some((stage) => stage.tone === "blocked")) {
    return "Blocked";
  }

  // When sanitization & post-reset closure are fully completed, Android non-root S1
  // FILTERED inventory provenance must not hold a closed device back from `Completed`.
  const sanitizeDone = toneOf("sanitize") === "completed";
  const downloadDone = toneOf("download") === "completed";
  const scanDoneOrPartial = toneOf("scan") === "completed" || toneOf("scan") === "partial";
  const appsDoneOrPartial =
    toneOf("applications") === "completed" || toneOf("applications") === "partial";
  const connectDone = toneOf("connect") === "completed";
  if (connectDone && scanDoneOrPartial && appsDoneOrPartial && sanitizeDone && downloadDone) {
    return "Completed";
  }

  if (evaluatedStages.some((stage) => stage.tone === "partial")) {
    return "Partial";
  }

  if (evaluatedStages.every((stage) => stage.tone === "completed")) {
    return "Completed";
  }

  return "Pending";
}

/**
 * Stepper tone for a stage. Six words, each derived from a predicate the
 * buttons already use - a stage never invents a result of its own.
 *
 *   IN PROGRESS  a Host command for this stage is in flight
 *   FAILED       the stage's response was `status: "ERROR"`, the bridge failed
 *                while running it, or the workstation check did not pass
 *   COMPLETED    the stage's response was `status: "OK"` with a payload
 *   BLOCKED      the stage answered and decision D-1 blocked it - never a success
 *   NOT STARTED  the stage is locked; its gate reason is printed on the node
 *   READY        the stage is unlocked and has not been run
 */
type NodeState = "IN PROGRESS" | "FAILED" | "COMPLETED" | "BLOCKED" | "NOT STARTED" | "READY";

/** Class-name slug for each stepper state. */
const stateSlug: Record<NodeState, string> = {
  "IN PROGRESS": "progress",
  FAILED: "failed",
  COMPLETED: "completed",
  BLOCKED: "blocked",
  "NOT STARTED": "not-started",
  READY: "ready",
};

/** Commands whose flight or failure belongs to each stage. */
const STAGE_COMMANDS: Record<StepKey, string[]> = {
  connect: ["GET_PREFLIGHT", "get_host_info", "get_device_state"],
  scan: ["RUN_SCAN"],
  inventory: ["GET_APPLICATION_INVENTORY"],
  sanitize: [
    "SANITIZE_START",
    "SANITIZE_AUTHORIZE",
    "SANITIZE_CONFIRM",
    "SANITIZE_EXECUTE",
  ],
  checklist: ["GET_CHECKLIST", "RECORD_CHECKLIST"],
  export: ["EXPORT_REPORT"],
};

/**
 * Maps the command token a bridge failure was reported against back to the
 * stage that owns it, so only the stage that actually failed turns red.
 */
const BRIDGE_FAILURE_STAGE: Record<string, StepKey> = {
  get_host_info: "connect",
  get_device_state: "connect",
  GET_PREFLIGHT: "connect",
  GET_LICENSE_STATE: "connect",
  RUN_SCAN: "scan",
  GET_APPLICATION_INVENTORY: "inventory",
  SANITIZE_START: "sanitize",
  SANITIZE_AUTHORIZE: "sanitize",
  SANITIZE_CONFIRM: "sanitize",
  SANITIZE_EXECUTE: "sanitize",
  GET_CHECKLIST: "checklist",
  RECORD_CHECKLIST: "checklist",
  EXPORT_REPORT: "export",
};

/** Plain-language reason a button is disabled. Mirrors each `disabled` exactly. */
const WAITING_REASON = "Waiting for the workstation to finish what it is doing.";

/**
 * Returns the payload only for an `OK` envelope.
 *
 * Every field this UI renders is read through here, which is what keeps the
 * screen honest: a refused or failed request has no payload to display, so
 * there is nowhere for a stale or invented value to come from.
 */
function payloadOf(envelope: HostEnvelope | null): Record<string, unknown> | null {
  if (!envelope || envelope.status !== "OK") {
    return null;
  }

  const { payload } = envelope;

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }

  return payload as Record<string, unknown>;
}

function readString(source: Record<string, unknown> | null, key: string): string | null {
  const value = source?.[key];
  return typeof value === "string" ? value : null;
}

function readBoolean(source: Record<string, unknown> | null, key: string): boolean | null {
  const value = source?.[key];
  return typeof value === "boolean" ? value : null;
}

function readCount(source: Record<string, unknown> | null, key: string): number | null {
  const value = source?.[key];
  return typeof value === "number" ? value : null;
}

function readList(source: Record<string, unknown> | null, key: string): string[] {
  const value = source?.[key];

  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * Reads an array of JSON objects, e.g. the Host's `checks` catalogue.
 *
 * Returns nothing at all rather than a partial list: a malformed entry would drop a
 * check, and a checklist that silently loses rows is indistinguishable from one that
 * was never issued. Whatever is not an object is discarded whole.
 */
function readObjectList(
  source: Record<string, unknown> | null,
  key: string,
): Record<string, unknown>[] {
  const value = source?.[key];

  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry),
  );
}

/** Reads a nested JSON object, e.g. the Host's `progress` block. */
function readObject(
  source: Record<string, unknown> | null,
  key: string,
): Record<string, unknown> | null {
  const value = source?.[key];

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

/**
 * One plain sentence describing an answer, for the device table's Status cell.
 *
 * A refusal keeps the Host's own message - that is the only honest account of
 * what happened - and a bridge failure says so, because "the engine did not
 * answer" is a different fact from "the engine refused".
 */
function envelopeReason(envelope: HostEnvelope | null, okFallback: string): string {
  if (envelope === null) {
    return "The workstation engine did not answer. Nothing was changed on the phone.";
  }

  if (envelope.status === "ERROR") {
    return envelope.error?.message ?? "The workstation refused this step without a reason.";
  }

  return okFallback;
}

/**
 * Describes an application inventory from the payload alone.
 *
 * A-10: this row previously used a fixed optimistic sentence whenever the envelope status
 * was "OK", so a payload whose enumeration was `UNAVAILABLE`, which had timed out, and
 * which carried zero applications still rendered as a successful read. The inventory card
 * below already reported the truth; this row must never contradict it.
 *
 * `limitations` always carries two baseline scope caveats (user scope, application labels),
 * so their mere presence is not a failure signal - `enumerationCompleteness` is.
 */
function inventoryOutcomeText(envelope: HostEnvelope | null): string {
  const payload = payloadOf(envelope);
  const s2Completeness = readString(payload, "s2EnumerationCompleteness");
  const effective =
    readString(payload, "effectiveCompleteness") ??
    (s2Completeness === "COMPLETE" ? "COMPLETE" : readString(payload, "enumerationCompleteness"));
  const total = readCount(payload, "totalApplications");

  if (effective === null || effective === "UNAVAILABLE") {
    const detail = readList(payload, "limitations").find((line) => line.includes("UNAVAILABLE"));
    return detail ? `Application list not read: ${detail}` : "Application list not read.";
  }

  if (total === null) {
    return `The phone did not report a total (enumeration is ${effective}).`;
  }

  const noun = total === 1 ? "application" : "applications";

  return effective === "COMPLETE"
    ? `Application list read for this phone: ${total} ${noun} (full Primary User 0 enumeration; private app data uninspected).`
    : `Application list read for this phone: ${total} ${noun} (enumeration is ${effective}).`;
}

function formatSanitizationMethod(code?: string | null): {
  badge: string;
  badgeTone: string;
  label: string;
  qualified: boolean;
} {
  switch (code) {
    case "PURGE_CRYPTOGRAPHIC_ERASE":
      return {
        badge: "PURGE: CRYPTO",
        badgeTone: "badge-purge",
        label: "Cryptographic Erase (Device Owner + FBE)",
        qualified: true,
      };
    case "PURGE_OEM_SECURE_ERASE":
      return {
        badge: "PURGE: OEM",
        badgeTone: "badge-purge",
        label: "OEM Hardware Secure Erase",
        qualified: true,
      };
    case "CLEAR_DEVICE_OWNER_WIPE":
      return {
        badge: "CLEAR: DO WIPE",
        badgeTone: "badge-do",
        label: "Device Owner Wipe (Silent)",
        qualified: true,
      };
    case "CLEAR_PLATFORM_RESET":
      return {
        badge: "CLEAR: RESET",
        badgeTone: "badge-clear",
        label: "Platform Factory Reset (Guided / Assisted)",
        qualified: true,
      };
    case "UNSUPPORTED_METHOD":
      return {
        badge: "CHECK READY",
        badgeTone: "badge-unsupported",
        label: "Needs Readiness Check (Use Assisted Reset)",
        qualified: false,
      };
    default:
      return {
        badge: "CLEAR: RESET",
        badgeTone: "badge-clear",
        label: "Pending Capability Assessment",
        qualified: false,
      };
  }
}

/** Renders a placeholder when the Host never reported a value for this key. */
function Value({ value, fallback = "-" }: { value: string | null; fallback?: string }) {
  return <>{value === null || value === "" ? fallback : value}</>;
}

function ListBlock({ values, empty }: { values: string[]; empty: string }) {
  if (values.length === 0) {
    return <p className="hint">{empty}</p>;
  }

  return (
    <ul className="list-plain">
      {values.map((entry) => (
        <li key={entry}>{entry}</li>
      ))}
    </ul>
  );
}

/**
 * Renders an exchange according to its real outcome.
 *
 * Three situations, kept distinct on screen: nothing was requested, the Host
 * refused, or the Host answered. A refusal is never styled as a crash;
 * bridge-level failures are reported separately in the page banner because
 * they mean the Host was never reached at all.
 */
/**
 * Renders an exchange according to its real outcome.
 *
 * Three situations, kept distinct on screen: nothing was requested, the Host
 * refused, or the Host answered. A refusal is never styled as a crash;
 * bridge-level failures are reported separately in the page banner because
 * they mean the Host was never reached at all.
 *
 * The refusal code and message stay here because they are the only honest
 * description of what went wrong. The request id, protocol version and Host
 * version are engineer detail: they are never rendered for the operator, and
 * the engine's own stderr is on disk in the support log instead.
 */
function Outcome({ envelope }: { envelope: HostEnvelope | null }) {
  if (!envelope) {
    return <div className="band band-idle">Not requested yet</div>;
  }

  if (envelope.status === "ERROR") {
    return (
      <div className="band band-error">
        <strong>HOST REFUSED | {envelope.error?.code ?? "UNKNOWN_ERROR"}</strong>
        <span>
          {envelope.error?.message ?? "The Host returned ERROR without a structured error."}
        </span>
      </div>
    );
  }

  return (
    <div className="band band-ok">
      <strong>OK</strong>
    </div>
  );
}

/**
 * An operator-facing callout.
 *
 * Two uses: a stage that cannot run yet - its gating reason is printed here
 * instead of being hidden behind a disabled control - and an action the Host
 * explicitly asked the operator to perform on the device. The component only
 * changes presentation; the text is whatever the caller already had.
 */
function Notice({
  tone,
  label,
  children,
}: {
  tone: "gate" | "action";
  label: string;
  children: ReactNode;
}) {
  return (
    <aside className={`notice notice-${tone}`}>
      <span className="notice-label">{label}</span>
      <span className="notice-text">{children}</span>
    </aside>
  );
}

/**
 * Provenance for a serial shown on screen.
 *
 * The three sentences the serial field already used, now shared by the device
 * panel and the scan form so a serial is never presented without saying where
 * it came from. Only the element id differs between the two call sites.
 */
function SerialProvenance({
  id,
  fromHost,
  value,
}: {
  id: string;
  fromHost: boolean;
  value: string;
}) {
  return (
    <small id={id}>
      {fromHost
        ? "Reported by the Host from the connected device"
        : value
          ? "Entered by the operator"
          : "The Host has not reported a device serial - connect and authorize a device, then refresh"}
    </small>
  );
}

/**
 * Which of the workstation's top-level views is on screen.
 *
 * Navigation only, exactly like [StepKey]: it decides what is rendered and
 * nothing else. Neither view is gated on the other - an operator may open the
 * ledger or attestation mid-scan and come back to find the scan exactly where it was.
 */
type ScreenKey =
  | "operator"
  | "guide"
  | "precheck"
  | "workflow"
  | "sanitize"
  | "attestation"
  | "ledger";

/** Steps 3–6 remain strictly locked until Company Email OTP shift approval on Step 1 succeeds. */
const LOCKED_UNTIL_OPERATOR_AUTH: ReadonlySet<ScreenKey> = new Set([
  "precheck",
  "workflow",
  "sanitize",
  "attestation",
]);

function isShiftValidAt(shift: OperatorShift | null | undefined, nowMs: number): shift is OperatorShift {
  if (!shift || !shift.expiresAtUtc) return false;
  const expMs = Date.parse(shift.expiresAtUtc);
  return !Number.isNaN(expMs) && expMs > nowMs;
}

/**
 * The old `deviceView()` sentence-builder lived here and turned the Host's
 * connection enums into one plain sentence for the removed connection panel.
 * It is gone with that panel - nothing on this view renders it any more.
 *
 * The rules it enforced were never cosmetic and are carried forward untouched
 * in the gates themselves: `readyToScan` plus `ADB_READY` plus a real device
 * is still the only combination `preflightReady` accepts, and an unauthorized
 * phone is still never treated as connected.
 */

function App() {
  const { signOut: signOutWorkstation } = useActivation();
  const [host, setHost] = useState<HostInfoResult | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);

  /** Installer version of this build, read from Tauri for the footer line. */
  const [appVersion, setAppVersion] = useState<string | null>(null);

  const [preflight, setPreflight] = useState<HostEnvelope | null>(null);
  /**
   * The Host's device-state reply.
   *
   * The payload itself is no longer stored: it was only ever read by the
   * removed connection panel. What still matters from this query is carried
   * by the other two stores - `deviceStateError` drives the connect-stage
   * failure, and `adoptHostSerial` takes the serial that the whole rest of
   * the workflow is keyed by - so the command still runs exactly as before.
   */
  const [deviceStateError, setDeviceStateError] = useState<string | null>(null);

  const [serial, setSerial] = useState("");
  const activeSerialRef = useRef("");
  activeSerialRef.current = serial;
  const [serialFromHost, setSerialFromHost] = useState(false);
  const [operatorId, setOperatorId] = useState("");

  /** OTP-verified operator shift & customer company profile state (Step 1 gate, 12-hour validity). */
  const [operatorSession, setOperatorSession] = useState<OperatorSessionState | null>(null);
  const [operatorSessionLoading, setOperatorSessionLoading] = useState<boolean>(true);
  const [operatorAuthBusy, setOperatorAuthBusy] = useState<boolean>(false);
  const [operatorAuthError, setOperatorAuthError] = useState<string | null>(null);
  const [operatorAuthNotice, setOperatorAuthNotice] = useState<string | null>(null);
  const [operatorOtpChallenge, setOperatorOtpChallenge] = useState<OperatorOtpChallenge | null>(null);
  const [shiftClockMs, setShiftClockMs] = useState<number>(() => Date.now());
  const lastSyncedShiftKeyRef = useRef<string | null>(null);

  const activeOperatorShift: OperatorShift | null = useMemo(() => {
    const candidate = operatorSession?.activeShift ?? null;
    return isShiftValidAt(candidate, shiftClockMs) ? candidate : null;
  }, [operatorSession, shiftClockMs]);

  const operatorAuthorized = activeOperatorShift !== null;

  /** Verified technician attribution derived from the active OTP-approved 12-hour shift. */
  const [activeOperatorId, setActiveOperatorId] = useState<string>("");
  const [showOperatorModal, setShowOperatorModal] = useState<boolean>(false);
  const [activationInfo, setActivationInfo] = useState<ActivationStatusInfo | null>(null);

  /** Selected slot index on the dedicated 50-slot Operator Attestation screen. */
  const [attestationSlotIndex, setAttestationSlotIndex] = useState<number>(0);

  /** Selected slot index on the dedicated 50-slot Sanitization & Multi-OEM screen. */
  const [sanitizeSlotIndex, setSanitizeSlotIndex] = useState<number>(0);

  /** In-progress checklist answers and technician notes keyed by slot label (e.g. "CYVRA.01"). */
  const [slotChecklistAnswers, setSlotChecklistAnswers] = useState<
    Record<string, Record<string, string>>
  >({});
  const [slotChecklistNotes, setSlotChecklistNotes] = useState<
    Record<string, Record<string, string>>
  >({});
  const [attestationPdfBySerial, setAttestationPdfBySerial] = useState<
    Record<string, { pdfPath: string; fileName: string; sha256: string }>
  >({});
  const [exportingAttestationBySerial, setExportingAttestationBySerial] = useState<
    Record<string, boolean>
  >({});

  // Keep verified technician label synchronized with the active OTP-approved shift
  useEffect(() => {
    if (activeOperatorShift) {
      const verifiedLabel = `${activeOperatorShift.technicianName} (${activeOperatorShift.employeeId})`;
      setActiveOperatorId(verifiedLabel);
      setOperatorId((prev) => (prev.trim() ? prev : verifiedLabel));
    } else {
      setActiveOperatorId("");
    }
  }, [activeOperatorShift]);

  // Enforce 12-hour shift expiry in real time even if workstation stays open overnight
  useEffect(() => {
    const interval = window.setInterval(() => setShiftClockMs(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const [scan, setScan] = useState<HostEnvelope | null>(null);
  const [inventory, setInventory] = useState<HostEnvelope | null>(null);
  /** GET_CHECKLIST: the 14 ratified checks as the Host serves them. */
  const [checklist, setChecklist] = useState<HostEnvelope | null>(null);
  /** RECORD_CHECKLIST: the Host's answer once a technician's findings were recorded. */
  const [checklistRecorded, setChecklistRecorded] = useState<HostEnvelope | null>(null);
  /**
   * The technician's in-progress choices, keyed by check id and held on this
   * screen only. Nothing here reaches the Host until Record is pressed, and an
   * unanswered check is simply absent rather than defaulted to a pass.
   */
  const [checklistAnswers, setChecklistAnswers] = useState<Record<string, string>>({});
  const [sanitize, setSanitize] = useState<Record<SanitizeStage, HostEnvelope | null>>(
    EMPTY_SANITIZE,
  );
  const [exported, setExported] = useState<HostEnvelope | null>(null);
  /** FINALISE_REPORT: the sealed, operator-authorised final controlled report. */
  const [finalised, setFinalised] = useState<HostEnvelope | null>(null);

  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [busyBySerial, setBusyBySerial] = useState<Record<string, string | null>>({});

  /** Serial of the phone the Host last scanned; the export belongs to it. */
  const [lastScanSerial, setLastScanSerial] = useState<string | null>(null);

  /** Per-phone row state for the device table. Never read from the wire. */
  const [deviceRows, setDeviceRows] = useState<Record<string, DeviceRowState>>({});

  /** Read-only device inventory, refreshed on its own cadence. */
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDevice[]>([]);
  const [adbAvailable, setAdbAvailable] = useState<boolean | null>(null);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [devicesError, setDevicesError] = useState<string | null>(null);

  /**
   * Wall-clock label of the last inventory refresh the Host actually answered.
   *
   * Set only when `GET_CONNECTED_DEVICES` returned `OK`, so the timestamp is a
   * real response time rather than a render time - and it stays where it was
   * when a later refresh is refused, because a failed poll must not present
   * itself as a successful one.
   */
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);

  /** Dashboard toolbar. Both filters operate on the real inventory only. */
  const [slotQuery, setSlotQuery] = useState("");
  const [slotStatusFilter, setSlotStatusFilter] = useState<string>("all");

  /**
   * Stable CYVRA slot assignment: serial -> slot number.
   *
   * A serial is given the lowest slot number that is not yet taken, and it
   * keeps that number for the life of this window. That means:
   *  - unplugging and replugging a phone returns it to its own slot, so a
   *    report can never be handed back against the wrong handset;
   *  - two phones are never given the same slot;
   *  - a slot is released only when this component unmounts, never because a
   *    phone dropped off the bus.
   *
   * Deliberately NOT derived from the order devices appear in an enumeration
   * result, and not persisted: persistence across a restart belongs with the
   * per-device report store, not with the dashboard.
   */
  const [slotOfSerial, setSlotOfSerial] = useState<Record<string, number>>({});

  /** Per-device session envelopes keyed by serial so multi-device workflows never overwrite each other. */
  const [deviceEnvelopes, setDeviceEnvelopes] = useState<Record<string, DeviceSessionEnvelopes>>(
    {},
  );
  const deviceEnvelopesRef = useRef<Record<string, DeviceSessionEnvelopes>>({});
  deviceEnvelopesRef.current = deviceEnvelopes;

  /**
   * A scan binding may only outlive the phone it was taken on (owner-approved
   * D7/D2). When the operator switches phones, or the bound phone leaves the
   * detected inventory (disconnect, reconnect, transport re-enumeration), the
   * binding is dropped so a stale target is never presented as current. This
   * is presentation hygiene only: on the wire the Host still enforces the
   * authoritative serial-when-present rule whatever this state says.
   */
  /** Per-serial Multi-OEM readiness, post-reboot watcher, and closure state (zero cross-device bleed). */
  const [prereqBySerial, setPrereqBySerial] = useState<Record<string, SanitizePrereqState>>({});
  const [prereqBusyBySerial, setPrereqBusyBySerial] = useState<Record<string, string>>({});
  const [prereqNoticeBySerial, setPrereqNoticeBySerial] = useState<Record<string, string>>({});
  const [assistedResetBySerial, setAssistedResetBySerial] = useState<
    Record<string, AssistedResetResult>
  >({});
  const [rebootWatchBySerial, setRebootWatchBySerial] = useState<
    Record<string, PostRebootWatchData>
  >({});
  const rebootWatchRef = useRef<Record<string, PostRebootWatchData>>({});
  rebootWatchRef.current = rebootWatchBySerial;
  const [closureBySerial, setClosureBySerial] = useState<Record<string, ClosureReportData>>({});
  const [liveWatcherBySerial, setLiveWatcherBySerial] = useState<Record<string, boolean>>({});
  const [lastBlockReasonsBySerial, setLastBlockReasonsBySerial] = useState<
    Record<string, string[]>
  >({});
  const [lastExecStatusBySerial, setLastExecStatusBySerial] = useState<
    Record<string, string | null>
  >({});
  const pollInFlightRef = useRef(false);

  useEffect(() => {
    const trimmed = serial.trim();
    const activeDevice = connectedDevices.find((device) => device.serial === trimmed);
    const activeWatch = trimmed ? rebootWatchRef.current[trimmed] : undefined;
    const isRebootingForSanitize =
      activeWatch !== undefined && activeWatch.phase !== "idle" && activeWatch.phase !== "verified";
    if (trimmed && (!activeDevice || activeDevice.state === "disconnected")) {
      // Preserve scan/sanitize envelopes while a device is rebooting after wipe!
      if (isRebootingForSanitize) {
        return;
      }
      setLastScanSerial(null);
      setScan(null);
      setInventory(null);
      setSanitize(EMPTY_SANITIZE);
      setChecklistRecorded(null);
      setExported(null);
      setFinalised(null);
      return;
    }
    if (
      trimmed &&
      activeDevice &&
      activeDevice.state !== "disconnected" &&
      deviceEnvelopesRef.current[trimmed]?.scan?.status === "OK"
    ) {
      setLastScanSerial(trimmed);
      return;
    }
    setLastScanSerial((bound) =>
      nextScanBinding(
        bound,
        { kind: "context-changed" },
        {
          activeSerial: serial,
          connectedSerials: connectedDevices.map((device) => device.serial),
        },
      ),
    );
  }, [serial, connectedDevices]);

  useEffect(() => {
    setSlotOfSerial((previous) => {
      const taken = new Set(Object.values(previous));
      const next: Record<string, number> = { ...previous };
      let changed = false;

      for (const device of connectedDevices) {
        if (next[device.serial] !== undefined) continue;
        let slot = 1;
        while (slot <= DEVICE_SLOT_CAPACITY && taken.has(slot)) slot += 1;
        // Capacity exhausted: leave the phone unslotted and say so, rather
        // than inventing an identifier for it.
        if (slot > DEVICE_SLOT_CAPACITY) break;
        next[device.serial] = slot;
        taken.add(slot);
        changed = true;
      }

      return changed ? next : previous;
    });
  }, [connectedDevices]);

  /** `GET_LICENSE_STATE` answer, needed before a row's Scan may arm (D-3). */
  const [licensePresent, setLicensePresent] = useState<boolean | null>(null);
  const [licenseStatus, setLicenseStatus] = useState<string | null>(null);
  const [licenseScansRemaining, setLicenseScansRemaining] = useState<number | null>(null);
  const [showActivationModal, setShowActivationModal] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [activationMessage, setActivationMessage] = useState<string | null>(null);
  const [reportsDirectory, setReportsDirectory] = useState<string>("");
  const [openFolderError, setOpenFolderError] = useState<string | null>(null);

  /** Built-in Manifest Auto-Updater state (SHA-256 verified, non-blocking). */
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  const handleCheckForUpdates = useCallback(async (manual = false) => {
    setUpdateChecking(true);
    if (manual) {
      setUpdateNotice(null);
      setUpdateBannerDismissed(false);
    }
    try {
      const raw = await invoke<UpdateCheckResult>("check_for_updates");
      if (raw && typeof raw === "object" && typeof raw.status === "string") {
        setUpdateInfo(raw);
        if (manual) {
          setUpdateNotice(raw.message);
        }
      } else if (manual) {
        setUpdateNotice("Update check is unavailable in this environment.");
      }
    } catch (error) {
      if (manual) {
        setUpdateNotice(`Could not check for updates: ${String(error)}`);
      }
    } finally {
      setUpdateChecking(false);
    }
  }, []);

  useEffect(() => {
    void handleCheckForUpdates(false);
  }, [handleCheckForUpdates]);

  const hasActiveWork =
    busy !== null || Object.values(busyBySerial).some((cmd) => Boolean(cmd));

  const handleInstallUpdate = useCallback(async () => {
    if (hasActiveWork || updateInstalling) return;
    setUpdateInstalling(true);
    setUpdateNotice("Downloading update package and verifying SHA-256 checksum...");
    try {
      const result = await invoke<UpdateInstallResult>("install_available_update");
      if (result && typeof result === "object" && typeof result.message === "string") {
        setUpdateNotice(result.message);
      } else {
        setUpdateNotice("Update installer launched.");
      }
    } catch (error) {
      setUpdateNotice(`Update failed: ${String(error)}`);
    } finally {
      setUpdateInstalling(false);
    }
  }, [hasActiveWork, updateInstalling]);

  /**
   * Which stage of the wizard is on screen. Navigation only: it gates nothing.
   *
   * Opens on Scan because the connection step is no longer a wizard panel: the
   * 50-slot dashboard above carries every phone's connection state, so a
   * separate "Workstation and phone connection" panel would show the same
   * fact twice. The underlying checks still run - GET_PREFLIGHT and
   * GET_DEVICE_STATE are still issued on mount, and they still feed the stage
   * gates below - only the display is gone.
   */
  const [activeStep, setActiveStep] = useState<StepKey>("scan");

  /** Which top-level view is on screen. Navigation only, like `activeStep`. */
  /** Active top-level screen: defaults to Step 1 (Operator & Company Authorization Gate). */
  const [screen, setScreen] = useState<ScreenKey>("operator");
  const [precheckSlotCode, setPrecheckSlotCode] = useState<string>("CYVRA.01");
  const [verifyAllOemBusy, setVerifyAllOemBusy] = useState<boolean>(false);

  /** Adaptive ML & AI OEM Intelligence Engine state (v3.0.0). */
  const [intelligenceStatus, setIntelligenceStatus] = useState<OemIntelligenceStatus | null>(null);
  const [fleetSyncBusy, setFleetSyncBusy] = useState<boolean>(false);
  const [fleetSyncNotice, setFleetSyncNotice] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [aiDiagnosis, setAiDiagnosis] = useState<AiDiagnosisResponse | null>(null);
  const [remediationNotice, setRemediationNotice] = useState<string | null>(null);

  /** The ledger file as the bridge last read it. */
  const [ledger, setLedger] = useState<LedgerReadResult | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  /**
   * Re-reads `logs/ledger.jsonl`.
   *
   * Deliberately does **not** go through `send`: the ledger is not a Host
   * command and asking the Host about it would both blur the line between the
   * two and fail whenever no Host is attached - a workstation must be able to
   * show its own history with the inspection engine stopped.
   */
  const refreshLedger = useCallback(async () => {
    setLedgerLoading(true);
    setLedgerError(null);

    try {
      setLedger(await invoke<LedgerReadResult>("ledger_read"));
    } catch (error) {
      setLedger(null);
      setLedgerError(String(error));
    } finally {
      setLedgerLoading(false);
    }
  }, []);

  /**
   * Single entry point to the Rust bridge.
   *
   * An `Err` from the Rust command - the bridge being unable to reach the Host
   * at all - is caught here and reported as `bridgeError`, which is a different
   * situation from a Host `status: "ERROR"` and is rendered separately.
   */
  const send = useCallback(
    async (command: string, payload: Record<string, unknown> = {}): Promise<HostEnvelope | null> => {
      const targetSerial =
        typeof payload.serial === "string" && payload.serial.trim().length > 0
          ? payload.serial.trim()
          : null;

      if (targetSerial) {
        setBusyBySerial((current) => ({ ...current, [targetSerial]: command }));
      } else {
        setBusy(command);
      }
      setBridgeError(null);

      try {
        const raw = await invoke<string>("send_host_command", {
          command,
          payload: JSON.stringify(payload),
        });

        return JSON.parse(raw) as HostEnvelope;
      } catch (error) {
        setBridgeError(`${command}: ${String(error)}`);
        return null;
      } finally {
        if (targetSerial) {
          setBusyBySerial((current) => {
            const next = { ...current };
            delete next[targetSerial];
            return next;
          });
        } else {
          setBusy(null);
        }
      }
    },
    [],
  );

  const pushOperatorContextToHost = useCallback(async (shift: OperatorShift | null) => {
    try {
      const payload = shift
        ? {
            companyName: shift.companyName,
            facilityLocation: shift.facilityLocation,
            branchCode: shift.branchCode,
            registrationId: shift.registrationId,
            technicianName: shift.technicianName,
            employeeId: shift.employeeId,
            role: shift.role,
            approvalRef: shift.approvalRef,
            registeredEmailMasked: shift.registeredEmailMasked,
            approvedAtUtc: shift.approvedAtUtc,
            expiresAtUtc: shift.expiresAtUtc,
          }
        : { clear: true };
      await invoke<string>("send_host_command", {
        command: "SET_OPERATOR_CONTEXT",
        payload: JSON.stringify(payload),
      });
    } catch {
      // Host may not be ready yet; effect will re-sync once host.connected becomes true.
    }
  }, []);

  const refreshOperatorSession = useCallback(async () => {
    setOperatorSessionLoading(true);
    try {
      const res = await invoke<OperatorSessionState>("operator_get_session");
      if (res && typeof res === "object" && "activated" in res) {
        setOperatorSession(res);
        setShiftClockMs(Date.now());
      }
    } catch {
      // Offline or unmocked in isolated tests
    } finally {
      setOperatorSessionLoading(false);
    }
  }, []);

  const handleRequestOperatorOtp = useCallback(async (input: OperatorOtpRequestPayload) => {
    setOperatorAuthBusy(true);
    setOperatorAuthError(null);
    setOperatorAuthNotice(null);
    try {
      const challenge = await invoke<OperatorOtpChallenge>("operator_request_otp", { input });
      setOperatorOtpChallenge(challenge);
      setOperatorAuthNotice(
        `Approval OTP sent to ${challenge.registeredEmailMasked}. Enter the 6-digit code below to unlock this workstation for 12 hours.`,
      );
    } catch (err) {
      setOperatorAuthError(String(err));
    } finally {
      setOperatorAuthBusy(false);
    }
  }, []);

  const handleVerifyOperatorOtp = useCallback(
    async (challengeId: string, code: string) => {
      setOperatorAuthBusy(true);
      setOperatorAuthError(null);
      setOperatorAuthNotice(null);
      try {
        const res = await invoke<{ approved: boolean; shift: OperatorShift }>(
          "operator_verify_otp",
          { challengeId, code },
        );
        if (res?.approved && res.shift) {
          const nextShift = res.shift;
          setOperatorSession((prev) => ({
            activated: true,
            registeredEmailMasked:
              nextShift.registeredEmailMasked || prev?.registeredEmailMasked || "",
            shiftValidityHours: prev?.shiftValidityHours ?? 12,
            companyProfile: {
              companyName: nextShift.companyName,
              facilityLocation: nextShift.facilityLocation,
              branchCode: nextShift.branchCode,
              registrationId: nextShift.registrationId,
            },
            activeShift: nextShift,
            offline: false,
          }));
          setShiftClockMs(Date.now());
          setOperatorOtpChallenge(null);
          const verifiedLabel = `${nextShift.technicianName} (${nextShift.employeeId})`;
          setActiveOperatorId(verifiedLabel);
          setOperatorId(verifiedLabel);
          lastSyncedShiftKeyRef.current = nextShift.approvalRef;
          await pushOperatorContextToHost(nextShift);
          setOperatorAuthNotice(
            `Shift authorized (${nextShift.approvalRef}) for ${nextShift.technicianName} · ${nextShift.companyName}. Valid for 12 hours — Steps 3–6 are now unlocked.`,
          );
        }
      } catch (err) {
        setOperatorAuthError(String(err));
      } finally {
        setOperatorAuthBusy(false);
      }
    },
    [pushOperatorContextToHost],
  );

  const handleEndOperatorShift = useCallback(async () => {
    setOperatorAuthBusy(true);
    setOperatorAuthError(null);
    setOperatorAuthNotice(null);
    try {
      await invoke("operator_end_shift");
      setOperatorSession((prev) => (prev ? { ...prev, activeShift: null } : null));
      setOperatorOtpChallenge(null);
      setActiveOperatorId("");
      setOperatorId("");
      lastSyncedShiftKeyRef.current = "CLEARED";
      await pushOperatorContextToHost(null);
      setScreen("operator");
      setOperatorAuthNotice(
        "Shift ended. Steps 3–6 are locked until the next technician completes Company Email OTP authorization.",
      );
    } catch (err) {
      setOperatorAuthError(String(err));
    } finally {
      setOperatorAuthBusy(false);
    }
  }, [pushOperatorContextToHost]);

  // Load persisted/cloud operator shift & saved company profile on mount
  useEffect(() => {
    void refreshOperatorSession();
  }, [refreshOperatorSession]);

  // Push verified company & operator context into Kotlin Host whenever Host is online or shift changes
  useEffect(() => {
    if (!host?.connected) return;
    const syncKey = activeOperatorShift ? activeOperatorShift.approvalRef : "NONE";
    if (lastSyncedShiftKeyRef.current === syncKey) return;
    if (!activeOperatorShift && lastSyncedShiftKeyRef.current === null) {
      lastSyncedShiftKeyRef.current = "NONE";
      return;
    }
    lastSyncedShiftKeyRef.current = syncKey;
    void pushOperatorContextToHost(activeOperatorShift);
  }, [host?.connected, activeOperatorShift, pushOperatorContextToHost]);

  // If a 12-hour shift expires mid-session while on Steps 3–6, return smoothly to Step 1
  useEffect(() => {
    if (!operatorSessionLoading && !operatorAuthorized && LOCKED_UNTIL_OPERATOR_AUTH.has(screen)) {
      setScreen("operator");
      setOperatorAuthNotice(
        "Steps 3–6 require an active 12-hour Company Email OTP shift authorization on Step 1.",
      );
    }
  }, [operatorSessionLoading, operatorAuthorized, screen]);

  /**
   * Switches view, enforcing the Step 1 OTP hard gate for Steps 3–6 and reading the ledger or
   * physical checklist on the way in.
   */
  const openScreen = useCallback(
    (next: ScreenKey) => {
      if (!operatorAuthorized && LOCKED_UNTIL_OPERATOR_AUTH.has(next)) {
        setOperatorAuthNotice(
          "Authorize your shift via Company Email OTP on Step 1 (Operator & Company) before opening bench operations.",
        );
        setScreen("operator");
        return;
      }
      setScreen(next);
      if (next === "ledger") void refreshLedger();
      if (next === "attestation" && checklist === null) {
        const target = (activeSerialRef.current || "").trim();
        void (async () => {
          const env = await send("GET_CHECKLIST", target ? { serial: target } : {});
          setChecklist(env);
        })();
      }
    },
    [operatorAuthorized, refreshLedger, checklist, send],
  );

  /** Adopts a serial the Host reported, so Step 2 never has to invent one. */
  const adoptHostSerial = useCallback((nextSerial: string | null) => {
    if (nextSerial) {
      setSerial(nextSerial);
      setSerialFromHost(true);
    } else {
      // Nothing reported: leave whatever the operator typed alone, but stop
      // presenting it as though the Host had vouched for it.
      setSerialFromHost(false);
    }
  }, []);

  const refreshDeviceState = useCallback(async (): Promise<DeviceStateResult | null> => {
    setDeviceStateError(null);

    try {
      const next = await invoke<DeviceStateResult>("get_device_state");
      adoptHostSerial(next.device?.serial ?? null);
      return next;
    } catch (error) {
      const message = String(error);
      setDeviceStateError(message);
      setBridgeError(`get_device_state: ${message}`);
      return null;
    }
  }, [adoptHostSerial]);

  /**
   * Reads the connected-phone inventory without taking the global `busy` flag.
   *
   * The device table refreshes on its own cadence; if it went through `send`
   * every poll would blink every button on the page to disabled. A refusal is
   * stored in `devicesError`, which the table renders as its own red band with
   * a Retry: a failed listing is never presented as "no phones connected".
   */
  const refreshDevices = useCallback(
    async (showSkeleton = false): Promise<ConnectedDevice[] | null> => {
      if (pollInFlightRef.current && !showSkeleton) {
        return null;
      }
      pollInFlightRef.current = true;
      if (showSkeleton) {
        setDevicesLoading(true);
      }

      try {
        const raw = await invoke<string>("send_host_command", {
          command: "GET_CONNECTED_DEVICES",
          payload: JSON.stringify({ deployAgent: true, probeAgent: true }),
        });

        const envelope = JSON.parse(raw) as HostEnvelope;

        if (envelope.status !== "OK") {
          setDevicesError(
            envelope.error?.message ??
              "The workstation engine could not list the connected phones.",
          );
          return null;
        }

        const payload = (envelope.payload ?? {}) as ConnectedDevicesPayload;
        const rows = Array.isArray(payload.devices) ? payload.devices : [];

        setDevicesError(null);
        setAdbAvailable(payload.adbAvailable === true);
        setConnectedDevices(rows);
        // Recorded only here, on the OK path: a refused listing leaves the
        // previous stamp alone so the screen never shows a fresh-looking time
        // on top of stale data.
        setLastRefreshAt(clockNow());

        return rows;
      } catch (error) {
        setDevicesError(String(error));
        return null;
      } finally {
        pollInFlightRef.current = false;
        setDevicesLoading(false);
      }
    },
    [],
  );

  /**
   * Licence presence, asked once at start-up. `null` means "not known yet" and
   * fails closed: a row's Scan stays locked until the Host has actually said
   * the licence is present.
   */

  useEffect(() => {
    invoke<string>("get_reports_folder_path")
      .then((path) => {
        if (path) setReportsDirectory(path);
      })
      .catch(() => {});
  }, []);

  const handleOpenReportsFolder = useCallback(async () => {
    try {
      setOpenFolderError(null);
      const resolved = await invoke<string>("open_reports_folder", {
        folderPath: reportsDirectory ? reportsDirectory : null,
      });
      if (resolved) {
        setReportsDirectory(resolved);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setOpenFolderError(message);
    }
  }, [reportsDirectory]);

  const loadLicense = useCallback(async () => {
    try {
      const raw = await invoke<string>("send_host_command", {
        command: "GET_LICENSE_STATE",
        payload: "{}",
      });

      const envelope = JSON.parse(raw) as HostEnvelope;
      const payload = payloadOf(envelope);
      const isPresent = envelope.status === "OK" && readBoolean(payload, "present") === true;
      setLicensePresent(isPresent);
      setLicenseStatus(readString(payload, "status"));
      setLicenseScansRemaining(readCount(payload, "scansRemaining"));
      if (envelope.status === "OK" && !isPresent) {
        setShowActivationModal(true);
      }
    } catch {
      setLicensePresent(null);
      setLicenseStatus(null);
      setLicenseScansRemaining(null);
    }

    try {
      const info = await invoke<ActivationStatusInfo>("activation_status");
      setActivationInfo(info);
    } catch {
      // ignore
    }
  }, []);

  const submitWorkstationActivation = useCallback(
    async (fields: ActivationFields) => {
      setActivationBusy(true);
      setActivationMessage(null);
      try {
        const result = await invoke<ActivationDecision>("activation_submit", {
          email: fields.email,
          licenceKey: fields.licenceKey,
        });
        if (result.state === "enter") {
          setShowActivationModal(false);
          setActivationMessage(null);
          void loadLicense();
        } else {
          setActivationMessage(
            result.message ??
              "This workstation declined those details. Check the User ID and Serial Key and try again.",
          );
        }
      } catch (error) {
        setActivationMessage(String(error));
      } finally {
        setActivationBusy(false);
      }
    },
    [loadLicense],
  );

  const handleOpenOperatorModal = useCallback(async () => {
    setShowOperatorModal(true);
    try {
      const info = await invoke<ActivationStatusInfo>("activation_status");
      setActivationInfo(info);
    } catch {
      setActivationInfo(null);
    }
  }, []);

  const handleDeactivateWorkstation = useCallback(async () => {
    const confirmed = window.confirm(
      "Deactivating this workstation will clear the local activation token and entitlement. You will need to re-enter a valid licence key to use the software. Proceed?",
    );
    if (!confirmed) return;
    try {
      await invoke("activation_deactivate");
      setActivationInfo(null);
      setLicensePresent(false);
      setLicenseStatus("UNACTIVATED");
      setLicenseScansRemaining(null);
      setShowOperatorModal(false);
      setShowActivationModal(true);
    } catch (err) {
      alert(`Failed to deactivate: ${String(err)}`);
    }
  }, []);

  const patchDeviceEnvelope = useCallback(
    (rowSerial: string, patch: Partial<DeviceSessionEnvelopes>) => {
      if (!rowSerial) {
        return;
      }
      setDeviceEnvelopes((current) => {
        const existing: DeviceSessionEnvelopes = current[rowSerial] ?? EMPTY_DEVICE_ENVELOPES;
        return {
          ...current,
          [rowSerial]: { ...existing, ...patch },
        };
      });
    },
    [],
  );

  const selectDeviceForStage = useCallback(
    (targetSerial: string, nextStep: StepKey) => {
      const trimmed = targetSerial.trim();
      if (!trimmed) {
        return;
      }
      setSerial(trimmed);
      setSerialFromHost(true);
      setActiveStep(nextStep);
      const saved = deviceEnvelopes[trimmed];
      if (saved) {
        setScan(saved.scan);
        setInventory(saved.inventory);
        setChecklistRecorded(saved.checklistRecorded);
        setChecklistAnswers(saved.checklistAnswers);
        setSanitize(saved.sanitize);
        setExported(saved.exported);
        setFinalised(saved.finalised);
        if (saved.scan?.status === "OK") {
          setLastScanSerial(trimmed);
        }
      }
    },
    [deviceEnvelopes],
  );

  /** Merges a patch into one phone's row, keeping every other field intact. */
  const patchRow = useCallback((rowSerial: string, patch: Partial<DeviceRowState>) => {
    if (!rowSerial) {
      return;
    }

    setDeviceRows((current) => {
      const existing: DeviceRowState = current[rowSerial] ?? {
        phase: "idle",
        status: "Not started",
        reason: "",
        exportedOk: false,
      };

      return { ...current, [rowSerial]: { ...existing, ...patch } };
    });
  }, []);

  /**
   * Records ONE stage result for ONE phone.
   *
   * Deliberately separate from `patchRow`: a stage entry is merged one key at
   * a time, so Applications being recorded can never overwrite Scan's own
   * outcome on the same row. That is what lets a phone show Scan = Completed
   * and Applications = In Progress at the same instant, and what stops one
   * phone's operation from touching another phone's bar - every call names
   * the serial the command was actually sent for.
   */
  const patchStage = useCallback(
    (rowSerial: string, key: StageKey, record: StageRecord) => {
      if (!rowSerial) {
        return;
      }

      setDeviceRows((current) => {
        const existing: DeviceRowState = current[rowSerial] ?? {
          phase: "idle",
          status: "Not started",
          reason: "",
          exportedOk: false,
        };

        return {
          ...current,
          [rowSerial]: {
            ...existing,
            stages: { ...existing.stages, [key]: record },
          },
        };
      });
    },
    [],
  );

  /** Local wall-clock "HH:MM" for the moment a Host response arrived. */
  const clockNow = (): string =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      // Footer provenance: the packaged version of this build.
      try {
        const version = await getVersion();

        if (!cancelled) {
          setAppVersion(version);
        }
      } catch {
        if (!cancelled) {
          setAppVersion(null);
        }
      }

      // Existing P1 command, kept for backward compatibility.
      try {
        const info = await invoke<HostInfoResult>("get_host_info");

        if (!cancelled) {
          setHost(info);
          setHostError(null);
        }
      } catch (error) {
        if (!cancelled) {
          setHost(null);
          setHostError(String(error));
        }
      }

      if (!cancelled) {
        const envelope = await send("GET_PREFLIGHT", {});

        if (!cancelled) {
          setPreflight(envelope);
        }
      }

      if (!cancelled) {
        await refreshDeviceState();
      }

      if (!cancelled) {
        void refreshDevices(true);
      }

      if (!cancelled) {
        void loadLicense();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadLicense, refreshDeviceState, refreshDevices, send]);

  /**
   * The device table is the centerpiece of the workstation, so it keeps itself
   * current: every five seconds, without operator input and without claiming
   * progress. Nothing here synthesises a row - an empty answer means the Host
   * really did report zero phones.
   */
  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshDevices();
    }, 5_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [refreshDevices]);

  /**
   * Runs the scan for one phone.
   *
   * `targetSerial` is how the device table's per-row Scan reaches this
   * function: pressing a row makes that phone the one the rest of the wizard
   * talks about, so no later step can act on a phone the operator did not pick.
   */
  const runScan = async (targetSerial?: string) => {
    const scanSerial = (targetSerial ?? serial).trim();
    const payload: Record<string, unknown> = { serial: scanSerial };

    const effOp = (activeOperatorId.trim() || operatorId.trim());
    if (effOp) {
      payload.operatorId = effOp;
    }

    if (targetSerial) {
      setSerial(scanSerial);
      setSerialFromHost(true);
    }

    patchRow(scanSerial, { phase: "scanning", status: "In progress", reason: "" });
    patchStage(scanSerial, "scan", {
      tone: "in-progress",
      note: "The inspection engine is reading this phone.",
      at: clockNow(),
    });

    const envelope = await send("RUN_SCAN", payload);
    const isCurrentView = activeSerialRef.current.trim() === scanSerial;
    if (isCurrentView) {
      setScan(envelope);
    }
    patchDeviceEnvelope(scanSerial, {
      scan: envelope,
      inventory: null,
      checklistRecorded: null,
      checklistAnswers: {},
      sanitize: EMPTY_SANITIZE,
      exported: null,
      finalised: null,
    });

    if (envelope?.status === "OK") {
      if (isCurrentView) {
        setLastScanSerial(
          nextScanBinding(lastScanSerial, { kind: "scan-succeeded", scannedSerial: scanSerial }),
        );
      }
      patchRow(scanSerial, {
        phase: "idle",
        status: "Ok",
        reason: "Scan finished for this phone. The report is ready to review.",
        exportedOk: false,
      });

      // A fresh scan invalidates this phone's downstream stages, so they go
      // back to pending rather than carrying the previous scan's result.
      const scanPayload = payloadOf(envelope);
      const s2Comp = readString(scanPayload, "s2EnumerationCompleteness");
      const completeness =
        readString(scanPayload, "effectiveCompleteness") ??
        (s2Comp === "COMPLETE" ? "COMPLETE" : readString(scanPayload, "enumerationCompleteness"));
      patchStage(scanSerial, "scan", {
        tone: completeness !== null && completeness !== "COMPLETE" ? "partial" : "completed",
        note:
          completeness === null
            ? "Scan finished. The engine did not report an enumeration completeness value."
            : completeness === "COMPLETE"
              ? "Scan finished. Full Primary User 0 enumeration completed."
              : `Scan finished, but enumeration is ${completeness}.`,
        at: clockNow(),
      });
      patchStage(scanSerial, "applications", {
        tone: "pending",
        note: "Not loaded for this phone yet.",
      });
      patchStage(scanSerial, "sanitize", {
        tone: "pending",
        note: "Not attempted for this phone.",
      });
      patchStage(scanSerial, "verify", {
        tone: "pending",
        note: "No checks recorded for this phone yet.",
      });
      patchStage(scanSerial, "download", {
        tone: "pending",
        note: "This phone's report has not been written yet.",
      });
    } else {
      // The Host clears its own scan state when a scan fails, so no binding
      // may survive here either: a failed scan must not leave the UI
      // presenting a stale target as current (owner-approved D7/D2).
      if (isCurrentView) {
        setLastScanSerial(nextScanBinding(lastScanSerial, { kind: "scan-failed" }));
      }
      patchRow(scanSerial, {
        phase: "idle",
        status: "Failed",
        reason: envelopeReason(envelope, ""),
      });
      patchStage(scanSerial, "scan", {
        tone: "failed",
        note: envelopeReason(envelope, "The engine refused the scan for this phone."),
        at: clockNow(),
      });
    }

    // A fresh scan invalidates every downstream artifact for this phone;
    // only reset global wizard panels if the operator is still viewing this phone.
    if (isCurrentView) {
      setInventory(null);
      setSanitize(EMPTY_SANITIZE);
      setExported(null);
      setFinalised(null);
      setChecklistRecorded(null);
    }
    void refreshDevices();
    void loadLicense();
  };

  const loadInventory = async (targetSerial?: string) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();
    if (targetSerial) {
      setSerial(target);
      setSerialFromHost(true);
    }

    patchRow(target, { phase: "reporting", status: "In progress", reason: "" });
    patchStage(target, "applications", {
      tone: "in-progress",
      note: "Reading this phone's application inventory.",
      at: clockNow(),
    });

    const envelope = await send(
      "GET_APPLICATION_INVENTORY",
      target ? { serial: target } : {},
    );
    if (!target || activeSerialRef.current.trim() === target) {
      setInventory(envelope);
    }
    patchDeviceEnvelope(target, { inventory: envelope });

    patchRow(target, {
      phase: "idle",
      status: envelope?.status === "OK" ? "Ok" : "Failed",
      reason: envelopeReason(envelope, inventoryOutcomeText(envelope)),
    });

    // The engine's own enumeration completeness decides the stage - full ADB
    // Primary User 0 enumeration (`effectiveCompleteness === "COMPLETE"`) marks
    // completed cleanly instead of alarming operators with S1 package-visibility notes.
    const invPayload = payloadOf(envelope);
    const invS2 = readString(invPayload, "s2EnumerationCompleteness");
    const completeness =
      readString(invPayload, "effectiveCompleteness") ??
      (invS2 === "COMPLETE" ? "COMPLETE" : readString(invPayload, "enumerationCompleteness"));
    const failed = envelope?.status !== "OK";

    patchStage(target, "applications", failed
      ? {
          tone: "failed",
          note: envelopeReason(envelope, "The engine refused the application list for this phone."),
          at: clockNow(),
        }
      : {
          tone:
            completeness !== null && completeness !== "COMPLETE" ? "partial" : "completed",
          note: inventoryOutcomeText(envelope),
          at: clockNow(),
        });
  };

  /**
   * Per-device deliberate sanitization approval (`SANITIZE_CONFIRM` button).
   *
   * Requires both H/W SCN and App SCN reports to be completed for [targetSerial]
   * and executes the consolidated `SANITIZE_START` -> `SANITIZE_AUTHORIZE` workflow
   * (including internal post-wipe verification, Sanitization Audit Report PDF in
   * `Downloads/CYVRA/`, and device session disconnect).
   */
  const setSerialPrereqBusy = useCallback((target: string, val: string | null) => {
    setPrereqBusyBySerial((prev) => {
      const next = { ...prev };
      if (val === null) delete next[target];
      else next[target] = val;
      return next;
    });
  }, []);

  const setSerialPrereqNotice = useCallback((target: string, msg: string | null) => {
    setPrereqNoticeBySerial((prev) => {
      const next = { ...prev };
      if (msg === null) delete next[target];
      else next[target] = msg;
      return next;
    });
  }, []);

  const checkSanitizePrerequisites = useCallback(
    async (targetSerial?: string, silent = false): Promise<SanitizePrereqState | null> => {
      const target = (targetSerial ?? lastScanSerial ?? serial).trim();
      if (!target) {
        return null;
      }
      if (!silent) {
        setSerialPrereqBusy(target, "CHECK");
        setSerialPrereqNotice(target, null);
      }
      try {
        const envelope = await send("SANITIZE_CHECK_PREREQUISITES", { serial: target });
        const p = payloadOf(envelope);
        if (envelope?.status === "OK" && p) {
          const parsed: SanitizePrereqState = {
            serial: readString(p, "serial") ?? target,
            manufacturer: readString(p, "manufacturer") ?? "Unknown",
            model: readString(p, "model") ?? "Unknown",
            androidVersion: readString(p, "androidVersion") ?? "Unknown",
            apiLevel: readCount(p, "apiLevel") ?? 0,
            oemSkin: readString(p, "oemSkin") ?? "Android",
            oemFamily: readString(p, "oemFamily"),
            oemFamilyDisplay: readString(p, "oemFamilyDisplay"),
            selinuxMode: readString(p, "selinuxMode"),
            soc: readString(p, "soc"),
            agentInstalled: readBoolean(p, "agentInstalled") ?? false,
            agentVersion: readString(p, "agentVersion"),
            deviceOwnerActive: readBoolean(p, "deviceOwnerActive") ?? false,
            deviceAdminActive: readBoolean(p, "deviceAdminActive") ?? false,
            accountCount: readCount(p, "accountCount") ?? 0,
            accountProviders: readList(p, "accountProviders"),
            frpAccountCount: readCount(p, "frpAccountCount") ?? (readCount(p, "accountCount") ?? 0),
            frpAccountProviders: readList(p, "frpAccountProviders"),
            thirdPartyAccountCount: readCount(p, "thirdPartyAccountCount") ?? 0,
            thirdPartyAccountProviders: readList(p, "thirdPartyAccountProviders"),
            secondaryUserCount: readCount(p, "secondaryUserCount") ?? 0,
            canAutoProvisionDeviceOwner: readBoolean(p, "canAutoProvisionDeviceOwner") ?? false,
            silentWipeReady: readBoolean(p, "silentWipeReady") ?? false,
            assistedResetAvailable: readBoolean(p, "assistedResetAvailable") ?? true,
            blockers: readList(p, "blockers"),
            oemGuidance: readList(p, "oemGuidance"),
            lastDpmError: readString(p, "lastDpmError"),
            accountsMenuPath: readString(p, "accountsMenuPath"),
            devOptionsMenuPath: readString(p, "devOptionsMenuPath"),
            oemToggleInstruction: readString(p, "oemToggleInstruction"),
            mlStrategyId: readString(p, "mlStrategyId"),
            mlStrategyTitle: readString(p, "mlStrategyTitle"),
            mlConfidencePercent: readCount(p, "mlConfidencePercent"),
            mlSource: readString(p, "mlSource"),
            mlRationale: readString(p, "mlRationale"),
            mlWipeStrategyId: readString(p, "mlWipeStrategyId"),
            mlWipeStrategyTitle: readString(p, "mlWipeStrategyTitle"),
            mlWipeConfidencePercent: readCount(p, "mlWipeConfidencePercent"),
          };
          setPrereqBySerial((prev) => ({ ...prev, [target]: parsed }));
          return parsed;
        } else if (!silent) {
          setSerialPrereqNotice(
            target,
            envelopeReason(envelope, "Could not inspect device sanitization readiness."),
          );
        }
        return null;
      } finally {
        if (!silent) {
          setSerialPrereqBusy(target, null);
        }
      }
    },
    [lastScanSerial, serial, send, setSerialPrereqBusy, setSerialPrereqNotice],
  );

  const runLivePostResetVerify = useCallback(
    async (targetSerial: string, operatorOobeConfirmed = false) => {
      const target = targetSerial.trim();
      if (!target) return;
      const effOp = activeOperatorId.trim() || operatorId.trim();

      setRebootWatchBySerial((prev) => ({
        ...prev,
        [target]: {
          phase: "verifying",
          triggeredAtMs: prev[target]?.triggeredAtMs ?? Date.now(),
          mode: prev[target]?.mode ?? "SILENT_WIPE",
          statusMessage: operatorOobeConfirmed
            ? "Recording Operator OOBE Confirmation and generating Device Closure Report..."
            : "Phone reconnected — running live post-reset ADB verification and generating Device Closure Report...",
        },
      }));
      patchStage(target, "sanitize", {
        tone: "in-progress",
        note: operatorOobeConfirmed
          ? "Recording OOBE confirmation and writing Device Closure Report..."
          : "Phone reconnected — running automated post-reset verification...",
        at: clockNow(),
      });

      const envelope = await send("SANITIZE_VERIFY", {
        serial: target,
        liveReprobe: !operatorOobeConfirmed,
        operatorOobeConfirmed,
        ...(effOp ? { operatorId: effOp } : {}),
      });
      const p = payloadOf(envelope);
      if (envelope?.status === "OK" && p) {
        const verificationMethod = readString(p, "verificationMethod") ?? "ADB_LIVE_POST_RESET";
        const status = readString(p, "status") ?? "VERIFIED";
        const closurePdfPath = readString(p, "closurePdfPath") ?? readString(p, "pdfPath");
        const closurePdfFileName = readString(p, "closurePdfFileName") ?? readString(p, "pdfFileName");
        const closurePdfSha256 = readString(p, "closurePdfSha256") ?? readString(p, "pdfSha256");
        const sessionClosed = readBoolean(p, "sessionClosed") === true;

        if (sessionClosed) {
          const closureData: ClosureReportData = {
            status,
            verificationMethod,
            bootReason: readString(p, "bootReason"),
            uptimeSeconds: readCount(p, "uptimeSeconds"),
            postAccountCount: readCount(p, "postAccountCount"),
            deviceOwnerCleared: readBoolean(p, "deviceOwnerCleared"),
            residualTotalPackages: readCount(p, "residualTotalPackages"),
            residualThirdPartyPackages: readCount(p, "residualThirdPartyPackages"),
            residualCyvraPackages: readCount(p, "residualCyvraPackages"),
            notes: readString(p, "notes") ?? "Post-reset verification completed.",
            closurePdfPath,
            closurePdfFileName,
            closurePdfSha256,
            attestationIncluded: readBoolean(p, "attestationIncluded") === true,
          };
          setClosureBySerial((prev) => ({ ...prev, [target]: closureData }));
          setRebootWatchBySerial((prev) => ({
            ...prev,
            [target]: {
              phase: "verified",
              triggeredAtMs: prev[target]?.triggeredAtMs ?? Date.now(),
              mode: prev[target]?.mode ?? "SILENT_WIPE",
              statusMessage: closurePdfFileName
                ? `Device Closure Report saved automatically: ${closurePdfFileName}`
                : "Post-reset verification complete and device closed.",
            },
          }));
          patchStage(target, "sanitize", {
            tone: "completed",
            note:
              verificationMethod === "OPERATOR_OOBE_CONFIRMED"
                ? "Post-reset Setup Wizard (OOBE) confirmed and Device Closure Report saved."
                : `Automated post-reset ADB verification passed (${status}). Device Closure Report saved.`,
            at: clockNow(),
          });
          patchStage(target, "download", {
            tone: "completed",
            note: closurePdfFileName
              ? `Device Closure Report saved (${closurePdfFileName}).`
              : "Device Closure Report saved to Downloads/CYVRA.",
            at: clockNow(),
          });
          patchRow(target, {
            phase: "exported",
            status: "Ok",
            reason: closurePdfFileName
              ? `Device closed — ${closurePdfFileName} saved to Downloads/CYVRA.`
              : "Device post-reset verification completed and closure report saved.",
            exportedOk: true,
          });
        } else {
          setRebootWatchBySerial((prev) => ({
            ...prev,
            [target]: {
              phase: "oobe_prompt",
              triggeredAtMs: prev[target]?.triggeredAtMs ?? Date.now(),
              mode: prev[target]?.mode ?? "SILENT_WIPE",
              statusMessage:
                "Phone is not reachable over ADB yet. Re-enable USB Debugging for automated ADB verification, or confirm Setup Wizard (OOBE) reached.",
            },
          }));
          patchStage(target, "sanitize", {
            tone: "in-progress",
            note: "Awaiting post-reset ADB reconnection or Operator OOBE confirmation.",
            at: clockNow(),
          });
        }
      } else {
        setRebootWatchBySerial((prev) => ({
          ...prev,
          [target]: {
            phase: "oobe_prompt",
            triggeredAtMs: prev[target]?.triggeredAtMs ?? Date.now(),
            mode: prev[target]?.mode ?? "SILENT_WIPE",
            statusMessage: envelopeReason(envelope, "Post-reset verification could not run yet."),
          },
        }));
      }
    },
    [activeOperatorId, operatorId, send, patchStage, patchRow],
  );

  const runConsolidatedSanitizeConfirm = async (targetSerial?: string) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();
    if (!target) {
      return;
    }

    patchRow(target, { phase: "sanitize", status: "In progress", reason: "" });
    patchStage(target, "sanitize", {
      tone: "in-progress",
      note: "Authorizing and executing zero-touch sanitization for this phone.",
      at: clockNow(),
    });
    setLastBlockReasonsBySerial((prev) => ({ ...prev, [target]: [] }));
    setLastExecStatusBySerial((prev) => ({ ...prev, [target]: null }));

    const currentSanitize = deviceEnvelopesRef.current[target]?.sanitize ?? EMPTY_SANITIZE;
    const effOp = activeOperatorId.trim() || operatorId.trim();
    let startEnv = currentSanitize.start;
    if (!startEnv || startEnv.status !== "OK") {
      startEnv = await send("SANITIZE_START", {
        serial: target,
        ...(effOp ? { operatorId: effOp } : {}),
      });
    }

    const startPhrase = readString(payloadOf(startEnv), "step2PhraseRequired");
    if (!startEnv || startEnv.status !== "OK" || !startPhrase) {
      const nextSanitize = { ...currentSanitize, start: startEnv };
      if (activeSerialRef.current.trim() === target) {
        setSanitize(nextSanitize);
      }
      patchDeviceEnvelope(target, { sanitize: nextSanitize });
      patchRow(target, {
        phase: "idle",
        status: "Failed",
        reason: envelopeReason(startEnv, "Sanitization eligibility gate refused."),
      });
      patchStage(target, "sanitize", {
        tone: "failed",
        note: envelopeReason(startEnv, "Sanitization eligibility gate refused for this phone."),
        at: clockNow(),
      });
      return;
    }

    const authorizeEnv = await send("SANITIZE_AUTHORIZE", {
      serial: target,
      acknowledged: true,
      confirmationPhrase: startPhrase,
      consolidated: true,
      ...(effOp ? { operatorId: effOp } : {}),
    });

    const nextSanitize: Record<SanitizeStage, HostEnvelope | null> = {
      start: startEnv,
      authorize: authorizeEnv,
      confirm: authorizeEnv,
      execute: authorizeEnv,
    };
    if (activeSerialRef.current.trim() === target) {
      setSanitize(nextSanitize);
    }
    patchDeviceEnvelope(target, { sanitize: nextSanitize });

    const accepted = authorizeEnv?.status === "OK";
    const p = payloadOf(authorizeEnv);
    const outcomeStatus = readString(p, "executionStatus");
    const pdfPath = readString(p, "pdfPath");
    const awaitingReboot = readBoolean(p, "awaitingPostRebootVerification") === true;
    const blockReasons = readList(p, "blockReasons");
    const wipeTriggeredIndeterminate = outcomeStatus === "TRIGGER_OUTCOME_INDETERMINATE";
    const governanceBlocked =
      outcomeStatus !== null &&
      BLOCKED_EXECUTION_STATUSES.includes(outcomeStatus) &&
      !wipeTriggeredIndeterminate;

    setLastExecStatusBySerial((prev) => ({ ...prev, [target]: outcomeStatus }));
    setLastBlockReasonsBySerial((prev) => ({ ...prev, [target]: blockReasons }));

    patchRow(target, {
      phase: accepted ? "sanitize" : "idle",
      status: accepted ? "Ok" : "Failed",
      reason: pdfPath
        ? `Sanitization audit report written to ${pdfPath}`
        : envelopeReason(authorizeEnv, "Zero-touch sanitization processed."),
      exportedOk: Boolean(pdfPath),
    });

    if (!accepted) {
      patchStage(target, "sanitize", {
        tone: "failed",
        note: envelopeReason(authorizeEnv, "Consolidated sanitization was refused for this phone."),
        at: clockNow(),
      });
    } else if (governanceBlocked) {
      patchStage(target, "sanitize", {
        tone: "blocked",
        note: "Action required (FRP account / OEM prerequisite). Open Sanitization & OEM tab — session preserved for retry.",
        at: clockNow(),
      });
      void checkSanitizePrerequisites(target);
    } else if (awaitingReboot || wipeTriggeredIndeterminate || outcomeStatus === "TRIGGERED_AGENT_BASED_REBOOT_PENDING") {
      setRebootWatchBySerial((prev) => ({
        ...prev,
        [target]: {
          phase: "awaiting_disconnect",
          triggeredAtMs: Date.now(),
          mode: "SILENT_WIPE",
          statusMessage:
            "Zero-touch wipe command delivered! Watching for phone reboot and automatic post-reset verification...",
        },
      }));
      patchStage(target, "sanitize", {
        tone: "in-progress",
        note: "Zero-touch wipe triggered — waiting for reboot & automatic Device Closure Report.",
        at: clockNow(),
      });
    } else {
      patchStage(target, "sanitize", {
        tone: "completed",
        note: "Consolidated sanitization and post-wipe verification completed.",
        at: clockNow(),
      });
    }
    void loadLicense();
  };

  const handleOpenDeviceSettings = async (
    targetScreen: "ACCOUNTS" | "USERS" | "DEVELOPER" | "FACTORY_RESET",
    targetSerial?: string,
  ) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();
    if (!target) return;
    setSerialPrereqBusy(target, `SETTINGS_${targetScreen}`);
    setSerialPrereqNotice(target, null);
    try {
      const envelope = await send("SANITIZE_OPEN_DEVICE_SETTINGS", {
        serial: target,
        target: targetScreen,
      });
      const p = payloadOf(envelope);
      if (envelope?.status === "OK" && p) {
        setSerialPrereqNotice(target, readString(p, "message") ?? `Opened ${targetScreen} on device.`);
        if (targetScreen === "ACCOUNTS") {
          setLiveWatcherBySerial((prev) => ({ ...prev, [target]: true }));
        }
      } else {
        setSerialPrereqNotice(
          target,
          envelopeReason(envelope, `Could not open ${targetScreen} on device.`),
        );
      }
    } finally {
      setSerialPrereqBusy(target, null);
    }
  };

  const handleProvisionDeviceOwner = useCallback(
    async (targetSerial?: string) => {
      const target = (targetSerial ?? lastScanSerial ?? serial).trim();
      if (!target) return;
      setSerialPrereqBusy(target, "PROVISION_DO");
      setSerialPrereqNotice(target, null);
      try {
        const envelope = await send("SANITIZE_PROVISION_DEVICE_OWNER", {
          serial: target,
          clearThirdPartyAccounts: true,
        });
        const p = payloadOf(envelope);
        if (envelope?.status === "OK" && p) {
          setSerialPrereqNotice(
            target,
            readString(p, "message") ?? "Device Owner provisioning attempted.",
          );
          await checkSanitizePrerequisites(target);
        } else {
          setSerialPrereqNotice(
            target,
            envelopeReason(envelope, "Device Owner provisioning failed."),
          );
        }
      } finally {
        setSerialPrereqBusy(target, null);
      }
    },
    [lastScanSerial, serial, send, setSerialPrereqBusy, setSerialPrereqNotice, checkSanitizePrerequisites],
  );

  const handleAssistedReset = async (
    mode: "SETTINGS_UI" | "RECOVERY_REBOOT",
    targetSerial?: string,
  ) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();
    if (!target) return;
    setSerialPrereqBusy(target, `ASSISTED_${mode}`);
    setSerialPrereqNotice(target, null);
    try {
      const envelope = await send("SANITIZE_ASSISTED_RESET", { serial: target, mode });
      const p = payloadOf(envelope);
      if (envelope?.status === "OK" && p) {
        const res: AssistedResetResult = {
          initiated: readBoolean(p, "initiated") ?? false,
          mode: readString(p, "mode") ?? mode,
          status: readString(p, "status") ?? "ASSISTED_RESET_INITIATED",
          message: readString(p, "message") ?? "Assisted reset initiated on device.",
          nextSteps: readList(p, "nextSteps"),
        };
        setAssistedResetBySerial((prev) => ({ ...prev, [target]: res }));
        setSerialPrereqNotice(target, res.message);
        if (res.initiated) {
          setRebootWatchBySerial((prev) => ({
            ...prev,
            [target]: {
              phase: mode === "RECOVERY_REBOOT" ? "rebooting" : "awaiting_disconnect",
              triggeredAtMs: Date.now(),
              mode: "ASSISTED_RESET",
              statusMessage: res.message,
            },
          }));
        }
        patchStage(target, "sanitize", {
          tone: res.initiated ? "in-progress" : "blocked",
          note: res.message,
          at: clockNow(),
        });
      } else {
        setSerialPrereqNotice(
          target,
          envelopeReason(envelope, "Could not launch assisted platform reset."),
        );
      }
    } finally {
      setSerialPrereqBusy(target, null);
    }
  };

  const handleDownloadClosureReport = async (targetSerial: string) => {
    const target = targetSerial.trim();
    if (!target) return;
    const envelope = await send("EXPORT_REPORT", {
      serial: target,
      reportType: "DEVICE_CLOSURE_REPORT",
    });
    const p = payloadOf(envelope);
    if (envelope?.status === "OK" && p) {
      const path = readString(p, "closurePdfPath") ?? readString(p, "pdfPath");
      const fileName = readString(p, "closurePdfFileName") ?? readString(p, "pdfFileName");
      const sha = readString(p, "closurePdfSha256") ?? readString(p, "pdfSha256");
      setClosureBySerial((prev) => {
        const cur = prev[target];
        if (!cur) return prev;
        return {
          ...prev,
          [target]: {
            ...cur,
            closurePdfPath: path ?? cur.closurePdfPath,
            closurePdfFileName: fileName ?? cur.closurePdfFileName,
            closurePdfSha256: sha ?? cur.closurePdfSha256,
          },
        };
      });
    }
  };

  const handleDownloadAttestationPdf = async (targetSerial: string) => {
    const target = targetSerial.trim();
    if (!target) return;
    const effOp = activeOperatorId.trim() || operatorId.trim();
    setExportingAttestationBySerial((prev) => ({ ...prev, [target]: true }));
    try {
      const envelope = await send("EXPORT_REPORT", {
        serial: target,
        reportType: "OPERATOR_ATTESTATION",
        ...(effOp ? { operatorId: effOp } : {}),
      });
      const p = payloadOf(envelope);
      if (envelope?.status === "OK" && p) {
        const pdfPathVal = readString(p, "attestationPdfPath") ?? readString(p, "pdfPath") ?? "";
        const fileNameVal = readString(p, "attestationPdfFileName") ?? readString(p, "pdfFileName") ?? "";
        const shaVal = readString(p, "attestationPdfSha256") ?? readString(p, "pdfSha256") ?? "";
        if (pdfPathVal) {
          setAttestationPdfBySerial((prev) => ({
            ...prev,
            [target]: { pdfPath: pdfPathVal, fileName: fileNameVal || pdfPathVal, sha256: shaVal },
          }));
        }
      }
    } finally {
      setExportingAttestationBySerial((prev) => ({ ...prev, [target]: false }));
    }
  };

  /**
   * Automatic Post-Reboot Lifecycle Watcher:
   * Tracks every device whose wipe/reset was triggered:
   * - `awaiting_disconnect` -> `rebooting` when the phone leaves ADB to format storage
   * - `rebooting` -> `verifying` -> `verified` (+ automatic Device Closure Report PDF!)
   *   the instant the phone reconnects over ADB as `authorized`.
   */
  useEffect(() => {
    const watches = Object.entries(rebootWatchBySerial);
    if (watches.length === 0) return;

    for (const [watchSerial, watch] of watches) {
      if (watch.phase === "idle" || watch.phase === "verified" || watch.phase === "verifying") {
        continue;
      }
      const liveDev = connectedDevices.find((d) => d.serial === watchSerial);
      const isGoneOrDisconnected = !liveDev || liveDev.state === "disconnected";
      const isAuthorized = liveDev?.state === "authorized";

      if (watch.phase === "awaiting_disconnect" && isGoneOrDisconnected) {
        setRebootWatchBySerial((prev) => ({
          ...prev,
          [watchSerial]: {
            ...watch,
            phase: "rebooting",
            statusMessage:
              "Phone disconnected and is rebooting through factory reset. Waiting for reconnection...",
          },
        }));
        continue;
      }

      if ((watch.phase === "rebooting" || watch.phase === "oobe_prompt") && isAuthorized) {
        void runLivePostResetVerify(watchSerial, false);
      }
    }
  }, [connectedDevices, rebootWatchBySerial, runLivePostResetVerify]);

  /**
   * Non-blocking OOBE prompt timer: after 25s in `rebooting` without ADB returning
   * (normal stock Android behavior since factory reset resets USB Debugging to OFF),
   * transition to `oobe_prompt` so the operator can either re-enable USB Debugging
   * or confirm Setup Wizard (OOBE) reached and download the Device Closure Report.
   */
  useEffect(() => {
    const activeRebooting = Object.entries(rebootWatchBySerial).filter(
      ([, w]) => w.phase === "rebooting",
    );
    if (activeRebooting.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const [s, w] of Object.entries(rebootWatchRef.current)) {
        if (w.phase === "rebooting" && now - w.triggeredAtMs >= 25_000) {
          setRebootWatchBySerial((prev) => {
            const cur = prev[s];
            if (!cur || cur.phase !== "rebooting") return prev;
            return {
              ...prev,
              [s]: {
                ...cur,
                phase: "oobe_prompt",
                statusMessage:
                  "Phone rebooted (stock Android turns USB Debugging off at Setup Wizard). Re-enable USB Debugging for automated ADB verification, or confirm Setup Wizard (OOBE) reached to close & download the Device Closure Report.",
              },
            };
          });
        }
      }
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [rebootWatchBySerial]);

  /**
   * Live FRP Account Readiness Auto-Watcher (2.5s):
   * Watches devices where the operator is signing out Google/OEM FRP accounts.
   * The instant `frpAccountCount === 0 && secondaryUserCount === 0`, CYVRA automatically
   * clears remaining non-FRP 3rd-party accounts and enrolls Device Owner hands-free!
   */
  useEffect(() => {
    const watchedSerials = Object.entries(liveWatcherBySerial)
      .filter(([, enabled]) => enabled)
      .map(([s]) => s);
    if (watchedSerials.length === 0) return;

    const timer = window.setInterval(() => {
      for (const s of watchedSerials) {
        if (busyBySerial[s] || prereqBusyBySerial[s]) continue;
        void (async () => {
          const prereq = await checkSanitizePrerequisites(s, true);
          if (!prereq) return;
          if (prereq.deviceOwnerActive) {
            setLiveWatcherBySerial((prev) => ({ ...prev, [s]: false }));
            setSerialPrereqNotice(s, "Device Owner is active — ready for Zero-Touch Verified Sanitize!");
            return;
          }
          if (prereq.frpAccountCount === 0 && prereq.secondaryUserCount === 0) {
            setLiveWatcherBySerial((prev) => ({ ...prev, [s]: false }));
            setSerialPrereqNotice(
              s,
              "0 FRP accounts detected! Automatically clearing remaining app accounts and enrolling Device Owner...",
            );
            await handleProvisionDeviceOwner(s);
          }
        })();
      }
    }, 2_500);

    return () => window.clearInterval(timer);
  }, [
    liveWatcherBySerial,
    busyBySerial,
    prereqBusyBySerial,
    checkSanitizePrerequisites,
    handleProvisionDeviceOwner,
    setSerialPrereqNotice,
  ]);

  const runExport = async (targetSerial?: string) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();
    if (targetSerial) {
      setSerial(target);
      setSerialFromHost(true);
    }

    patchRow(target, { phase: "reporting", status: "In progress", reason: "" });
    patchStage(target, "download", {
      tone: "in-progress",
      note: "Writing this phone's report to disk.",
      at: clockNow(),
    });

    const envelope = await send("EXPORT_REPORT", target ? { serial: target } : {});
    if (!target || activeSerialRef.current.trim() === target) {
      setExported(envelope);
    }
    patchDeviceEnvelope(target, { exported: envelope });

    if (envelope?.status === "OK") {
      patchRow(target, {
        phase: "exported",
        status: "Ok",
        reason: "Report downloaded for this phone.",
        exportedOk: true,
      });
      patchStage(target, "download", {
        tone: "completed",
        note: "This phone's report was written and is ready to download.",
        at: clockNow(),
      });
    } else {
      patchRow(target, {
        phase: "idle",
        status: "Failed",
        reason: envelopeReason(envelope, ""),
      });
      patchStage(target, "download", {
        tone: "failed",
        note: envelopeReason(envelope, "The workstation could not write this phone's report."),
        at: clockNow(),
      });
    }
  };

  /**
   * GET_CHECKLIST. Works before a scan exists, so this is the one stage that
   * never locks; the catalogue is the Host's to serve and this screen only
   * displays it.
   */
  const loadChecklist = async (targetSerial?: string) => {
    const envelope = await send(
      "GET_CHECKLIST",
      targetSerial ? { serial: targetSerial.trim() } : {},
    );
    setChecklist(envelope);
  };

  /**
   * Runs the ratified V3 §7 finalisation chain - normalise, operator authorisation,
   * seal, final controlled report - entirely on the Host.
   *
   * The operator id is whatever this screen already holds. Finalisation refuses a blank
   * one rather than sealing a report no person signed, so the refusal is shown as-is.
   */
  const runFinalise = async (targetSerial?: string) => {
    const target = (targetSerial ?? lastScanSerial ?? serial).trim();

    patchRow(target, { phase: "reporting", status: "In progress", reason: "" });
    patchStage(target, "download", {
      tone: "in-progress",
      note: "Finalising this phone's report.",
      at: clockNow(),
    });

    const effOp = (activeOperatorId.trim() || operatorId.trim());
    const envelope = await send("FINALISE_REPORT", {
      operatorId: effOp,
      ...(target ? { serial: target } : {}),
    });
    setFinalised(envelope);
    patchDeviceEnvelope(target, { finalised: envelope });

    if (envelope?.status === "OK") {
      patchRow(target, {
        phase: "exported",
        status: "Ok",
        reason: "Report finalised, operator-authorised and sealed.",
        exportedOk: true,
      });
      patchStage(target, "download", {
        tone: "completed",
        note: "This phone's report was finalised, operator-authorised and sealed.",
        at: clockNow(),
      });
    } else {
      patchRow(target, {
        phase: "idle",
        status: "Failed",
        reason: envelopeReason(envelope, ""),
      });
      patchStage(target, "download", {
        tone: "failed",
        note: envelopeReason(envelope, "The workstation did not finalise this phone's report."),
        at: clockNow(),
      });
    }
  };

  const hostConnected = host?.connected === true;
  const scanPayload = payloadOf(scan);
  const scanOk = scan?.status === "OK";

  const preflightPayload = payloadOf(preflight);
  const preflightReady = readBoolean(preflightPayload, "readyToScan");

  const inventoryPayload = payloadOf(inventory);
  const executePayload = payloadOf(sanitize.execute);

  const executeStatus = readString(executePayload, "executionStatus");
  const blocked =
    executeStatus !== null && BLOCKED_EXECUTION_STATUSES.includes(executeStatus);

  const startOk = sanitize.start?.status === "OK";
  const authorizeOk = sanitize.authorize?.status === "OK";
  const confirmOk = sanitize.confirm?.status === "OK";

  const exportPayload = payloadOf(exported);
  const reportJsonPath = readString(exportPayload, "reportJsonPath");
  const reportMarkdownPath = readString(exportPayload, "reportMarkdownPath");
  const manifestPath = readString(exportPayload, "manifestPath");
  const pdfPath = readString(exportPayload, "pdfPath");
  const hwPdfPath = readString(exportPayload, "hwPdfPath");
  const appPdfPath = readString(exportPayload, "appPdfPath");

  const finalPayload = payloadOf(finalised);
  const sealDigest = readString(finalPayload, "sealDigest");
  const finalReportPath = readString(finalPayload, "reportJsonPath");
  const finalZipPath = readString(finalPayload, "zipPath");

  /*
   * Stage state. Every value below is read from the predicates the buttons
   * already use to disable themselves - they are not re-implemented here, so
   * the stepper can never show a stage as further along than the protocol
   * layer actually allows.
   */
  const stepLock: Record<StepKey, string | null> = {
    connect: null,
    scan: hostConnected ? null : "The Host is not connected yet.",
    inventory: scanOk ? null : "Complete a scan first.",
    sanitize: scanOk ? null : "Complete a scan first.",
    // Never locked: GET_CHECKLIST answers before a scan exists, so the catalogue
    // can be read at any point. Recording is what needs a scan, and the Record
    // button carries that gate rather than the whole step being closed.
    checklist: null,
    export: scanOk ? null : "Complete a scan first.",
  };

  const activeDeviceBusy = serial.trim() ? (busyBySerial[serial.trim()] ?? null) : busy;

  /** True while a Host command belonging to this stage is in flight for the selected phone. */
  const stageInFlight = (key: StepKey): boolean => {
    const currentCmd = activeDeviceBusy ?? busy;
    return currentCmd !== null && STAGE_COMMANDS[key].includes(currentCmd);
  };

  /** The furthest exchange this stage has completed. */
  const stageEnvelope: Record<StepKey, HostEnvelope | null> = {
    connect: preflight,
    scan,
    inventory,
    sanitize: sanitize.execute ?? sanitize.confirm ?? sanitize.authorize ?? sanitize.start,
    // The recorded answer is the furthest point this stage reaches: loading the
    // catalogue is preparation, not the stage's own result.
    checklist: checklistRecorded ?? checklist,
    export: finalised ?? exported,
  };

  const stageRefused = (key: StepKey): boolean => stageEnvelope[key]?.status === "ERROR";

  /** The stage's own response answered `status: "OK"` and carried a payload. */
  const stageAnsweredOk = (key: StepKey): boolean => {
    const envelope = stageEnvelope[key];
    return envelope?.status === "OK" && payloadOf(envelope) !== null;
  };

  /**
   * A bridge failure belongs to one stage only - the one whose command the
   * failure was reported against - so a single broken exchange never paints
   * the whole wizard red.
   */
  const bridgeToken: string | null =
    bridgeError === null ? null : bridgeError.split(":")[0];
  const bridgeFromError: StepKey | null =
    bridgeToken !== null && bridgeToken in BRIDGE_FAILURE_STAGE
      ? BRIDGE_FAILURE_STAGE[bridgeToken]
      : null;
  const bridgeFailedStage: StepKey | null =
    bridgeFromError ?? (hostError !== null || deviceStateError !== null ? "connect" : null);

  /**
   * The workstation check passed only when it answered OK *and* reported
   * readyToScan. An OK answer carrying readyToScan=false is a check that did
   * not pass, and must never be painted as complete.
   */
  const connectPassed = preflight?.status === "OK" && preflightReady === true;
  const connectDidNotPass = preflight?.status === "OK" && preflightReady !== true;

  const sanitizeStarted =
    startOk || authorizeOk || confirmOk || sanitize.execute !== null;
  const sanitizeTerminal = sanitize.execute !== null;

  /*
   * Technician checklist. The catalogue is read from GET_CHECKLIST; progress
   * and completion are read from the Host's own `progress` block on the
   * recorded answer. This screen never computes completion itself - if the
   * Host reports fourteen of fourteen, that is what is shown, and if it does
   * not, the count shown is the one the Host gave.
   */
  const checklistProgress = readObject(payloadOf(checklistRecorded), "progress");
  const checklistOutcomes = readList(payloadOf(checklist), "outcomes");
  const activeSlotNum = serial.trim() ? (slotOfSerial[serial.trim()] ?? 1) : 1;
  const activeSlotLabel = slotLabelFor(activeSlotNum);
  const activeSlotLiveAnswers = slotChecklistAnswers[activeSlotLabel] ?? checklistAnswers;
  const liveAnsweredCount = Object.values(activeSlotLiveAnswers).filter(Boolean).length;
  const checklistAnswered =
    readCount(checklistProgress, "answeredCount") ?? liveAnsweredCount;
  const checklistComplete = readBoolean(checklistProgress, "complete") === true;

  const nodeStates: Record<StepKey, NodeState> = {
    connect:
      stageInFlight("connect")
        ? "IN PROGRESS"
        : bridgeFailedStage === "connect" || stageRefused("connect") || connectDidNotPass
          ? "FAILED"
          : connectPassed
            ? "COMPLETED"
            : "READY",
    scan: stageInFlight("scan")
      ? "IN PROGRESS"
      : bridgeFailedStage === "scan" || stageRefused("scan")
        ? "FAILED"
        : stageAnsweredOk("scan")
          ? "COMPLETED"
          : stepLock.scan !== null
            ? "NOT STARTED"
            : "READY",
    inventory: stageInFlight("inventory")
      ? "IN PROGRESS"
      : bridgeFailedStage === "inventory" || stageRefused("inventory")
        ? "FAILED"
        : stageAnsweredOk("inventory")
          ? "COMPLETED"
          : stepLock.inventory !== null
            ? "NOT STARTED"
            : "READY",
    sanitize: stageInFlight("sanitize")
      ? "IN PROGRESS"
      : bridgeFailedStage === "sanitize" || stageRefused("sanitize")
        ? "FAILED"
        : blocked
          ? "BLOCKED"
          : sanitizeTerminal && stageAnsweredOk("sanitize")
            ? "COMPLETED"
            : sanitizeStarted
              ? "IN PROGRESS"
              : stepLock.sanitize !== null
                ? "NOT STARTED"
                : "READY",
    // The catalogue loading is not the stage's own result, so this stage does
    // not use stageAnsweredOk - that would paint it complete the moment the
    // list was read. It completes only when the Host reports every check
    // answered.
    checklist: stageInFlight("checklist")
      ? "IN PROGRESS"
      : bridgeFailedStage === "checklist" || stageRefused("checklist")
        ? "FAILED"
        : checklistComplete
          ? "COMPLETED"
          : checklistAnswered > 0
            ? "IN PROGRESS"
            : "READY",
    export: stageInFlight("export")
      ? "IN PROGRESS"
      : bridgeFailedStage === "export" || stageRefused("export")
        ? "FAILED"
        : stageAnsweredOk("export")
          ? "COMPLETED"
          : stepLock.export !== null
            ? "NOT STARTED"
            : "READY",
  };

  /**
   * Plain-language reason each button is disabled. Written to mirror the
   * button's own `disabled` expression exactly, so the tooltip can never
   * claim a button is locked for a different reason than it is.
   */
  const lockWhenBusy = activeDeviceBusy !== null ? WAITING_REASON : null;
  const lockScan =
    lockWhenBusy ??
    (!hostConnected
      ? "The workstation engine is not connected yet - start at step 1."
      : !serial.trim()
        ? "No phone is reported yet - connect the phone, then check the connection."
        : null);
  const lockLoad =
    lockWhenBusy ??
    (!scanOk ? "Scan the phone first - the applications are collected by the scan." : null);
  const lockDownload =
    lockWhenBusy ??
    (!scanOk ? "Scan the phone first - the report is produced by the scan." : null);

  /**
   * The workstation check (`preflight`) is NOT turned into operator copy
   * here any more. It was only ever rendered by the removed connection panel;
   * the envelope itself is still consumed below by `connectPassed`,
   * `stepLock` and `stageEnvelope`, so the gate is intact and unchanged.
   */

  const activeMeta = STEPS.find((step) => step.key === activeStep) ?? STEPS[0];
  const activeLock = stepLock[activeStep];

  /**
   * Header pill 1 - the inspection engine that runs on this PC. The three
   * states are exhaustive: answered and connected, not answered yet, or an
   * answer that never arrived.
   */
  const engineState: "online" | "starting" | "offline" = hostConnected
    ? "online"
    : host === null && hostError !== null
      ? "offline"
      : "starting";

  const engineLabel =
    engineState === "online"
      ? "ENGINE ONLINE"
      : engineState === "starting"
        ? "ENGINE STARTING"
        : "ENGINE OFFLINE";

  /**
   * Header pill 2 - phones, and only phones.
   *
   * Counted from the Host's device inventory alone: a phone whose ADB session
   * dropped (`disconnected`) is not counted as connected, and the number is
   * never merged with the engine state, because the engine being up says
   * nothing about whether a phone is plugged in.
   */
  const connectedPhoneCount = connectedDevices.filter(
    (device) => device.state !== "disconnected",
  ).length;

  const phonePill =
    connectedPhoneCount > 0 ? `PHONE: ${connectedPhoneCount} CONNECTED` : "PHONE: NONE";

  /**
   * Rows of the device table: Host inventory plus this view's own per-phone
   * session state.
   *
   * Order, serial, model, make and IMEI come from the Host. The Action, Status
   * and Report cells are tracked locally, and only from responses this window
   * actually received - no cell is ever optimistic. The row's Scan is armed by
   * rule D-3: authorized AND licence present AND no other phone's session
   * unfinished; when it is not armed the reason is printed on the button
   * instead of the button silently doing nothing.
   */
  const deviceRowsView = connectedDevices.slice(0, 50).map((device, index) => {
    const rowState: DeviceRowState = deviceRows[device.serial] ?? {
      phase: "idle",
      status: "Not started",
      reason: "",
      exportedOk: false,
    };

    const activeReason =
      device.state === "authorized"
        ? null
        : device.state === "disconnected"
          ? "Connection dropped - check the data cable."
          : device.state === "unauthorized"
            ? "Not allowed yet - tap ALLOW on the phone."
            : "Still being identified by the workstation.";

    const deviceBusy = busyBySerial[device.serial] ?? null;
    const activeConcurrentScans = Object.values(busyBySerial).filter(
      (cmd) => cmd === "RUN_SCAN",
    ).length;
    const maxConcurrentAllowed = Math.min(50, licenseScansRemaining ?? 50);
    const concurrencyReached =
      activeConcurrentScans >= maxConcurrentAllowed && deviceBusy !== "RUN_SCAN";

    const scansExhausted =
      licensePresent === true && licenseScansRemaining !== null && licenseScansRemaining <= 0;

    const scanLock =
      device.state === "disconnected"
        ? "This phone's connection dropped. Unplug the data cable and plug it back in."
        : device.state === "unauthorized"
          ? "This phone has not allowed this workstation to inspect it. On the phone, tap ALLOW when it asks to trust this computer."
          : device.state === "detected"
            ? "This phone is still being identified. Wait a moment, then try again."
            : licensePresent !== true
              ? "No licence is installed on this workstation, so a scan cannot start."
              : scansExhausted
                ? "0 scan credits remaining on this licence. Click LICENCE in the header to top up or activate a new key."
                : deviceBusy !== null
                  ? `This phone is busy (${deviceBusy}). Wait for it to finish.`
                  : concurrencyReached
                    ? `Licence concurrency limit reached (${maxConcurrentAllowed} concurrent scan(s) active).`
                    : null;

    const recorded = rowState.stages ?? {};
    const scanCompleted =
      recorded.scan?.tone === "completed" ||
      recorded.scan?.tone === "partial" ||
      deviceEnvelopes[device.serial]?.scan?.status === "OK";

    const appScanCompleted =
      recorded.applications?.tone === "completed" ||
      recorded.applications?.tone === "partial" ||
      deviceEnvelopes[device.serial]?.inventory?.status === "OK";

    const sanitizeReady = scanCompleted && appScanCompleted;

    const reportReady =
      scanCompleted ||
      (rowState.exportedOk && rowState.status === "Ok");

    const slotNumber = slotOfSerial[device.serial];

    return {
      device,
      number: index + 1,
      rowState,
      activeReason,
      scanLock,
      scanCompleted,
      appScanCompleted,
      sanitizeReady,
      deviceBusy,
      reportReady,
      slotLabel: slotNumber === undefined ? null : slotLabelFor(slotNumber),
    };
  });

  /**
   * The Connected Devices dashboard: always exactly 50 slots, always drawn.
   *
   * A slot is `occupied` when the Host currently reports a phone at that
   * slot number, `disconnected` when the slot's phone dropped off the bus,
   * and `empty` when nothing has ever claimed it. No slot is ever drawn as
   * occupied on the strength of a guess, a count, or a previous session: the
   * only input is the Host's own device inventory.
   */
  /**
   * The 50-slot view: one row per CYVRA slot, in slot order.
   *
   * Empty slots are included deliberately rather than filtered out - the
   * operator must see the whole rack, including the holes in it, and a slot
   * only ever shows a phone the Host actually reported at that number.
   */
  const deviceSlotsView = Array.from({ length: DEVICE_SLOT_CAPACITY }, (_, index) => {
    const slotNumber = index + 1;
    const label = slotLabelFor(slotNumber);

    const serial = Object.keys(slotOfSerial).find(
      (candidate) => slotOfSerial[candidate] === slotNumber,
    );

    // ---- Empty slot: no phone has ever claimed this number. ---------------
    // Every stage is pending and the row says Empty. Nothing here is invented.
    if (serial === undefined) {
      const emptyStages = STAGE_SEGMENTS.map((segment) => ({
        key: segment.key,
        tone: "pending" as StageTone,
        note: "No phone is in this slot.",
      }));

      return {
        slotNumber,
        label,
        serial: null,
        tone: "empty" as const,
        device: null,
        modelMake: "",
        stages: emptyStages,
        downloadTone: "pending" as StageTone,
        downloadNote: "No phone is in this slot.",
        scanCompleted: false,
        reportExported: false,
        overall: "Empty" as const,
        overallNote: "This slot holds no device.",
        rowState: EMPTY_ROW_STATE,
      };
    }

    const device = connectedDevices.find((candidate) => candidate.serial === serial) ?? null;
    const rowState: DeviceRowState = deviceRows[serial] ?? EMPTY_ROW_STATE;
    const recorded = rowState.stages ?? {};
    const disconnected = device === null || device.state === "disconnected";

    // ---- Connect is read live from this phone's own inventory entry. -------
    // Deliberately carries no timestamp: this window never receives when the
    // connection was confirmed, so none is shown rather than a guessed one.
    const connectStage: StageRecord = disconnected
      ? { tone: "failed", note: "Connection dropped - check the data cable." }
      : device.state === "authorized"
        ? { tone: "completed", note: "The engine has confirmed this phone." }
        : device.state === "detected"
          ? { tone: "in-progress", note: "The engine is identifying this phone." }
          : {
              tone: "blocked",
              note: "This phone has not allowed the workstation. Tap ALLOW on the phone.",
            };

    const stages = STAGE_SEGMENTS.map((segment) =>
      segment.key === "connect"
        ? { key: segment.key, ...connectStage }
        : {
            key: segment.key,
            tone: (recorded[segment.key]?.tone ?? "pending") as StageTone,
            note: recorded[segment.key]?.note ?? "Not started for this phone.",
            ...(recorded[segment.key]?.at ? { at: recorded[segment.key]?.at } : {}),
          },
    );

    const downloadTone = (recorded.download?.tone ?? "pending") as StageTone;
    const downloadNote =
      recorded.download?.note ?? "This phone's report has not been downloaded yet.";
    const scanCompleted =
      recorded.scan?.tone === "completed" ||
      recorded.scan?.tone === "partial" ||
      deviceEnvelopes[serial]?.scan?.status === "OK";
    const reportExported = rowState.exportedOk || downloadTone === "completed";

    const allStagesForOverall: { key: StageKey; tone: StageTone }[] = [
      { key: "connect", tone: connectStage.tone },
      ...stages,
      { key: "download", tone: downloadTone },
    ];

    const model = device?.model?.trim();
    const make = device?.make?.trim();

    const isClosed = Boolean(closureBySerial[serial]);
    return {
      slotNumber,
      label,
      serial,
      tone: isClosed
        ? ("connected" as const)
        : disconnected
          ? ("disconnected" as const)
          : ("connected" as const),
      device,
      modelMake: [model, make].filter(Boolean).join(" / "),
      stages,
      downloadTone,
      downloadNote,
      scanCompleted,
      reportExported,
      overall: overallFor(allStagesForOverall, disconnected, isClosed),
      overallNote: "",
      rowState,
    };
  });

  const connectedSlotCount = deviceSlotsView.filter((slot) => slot.tone === "connected").length;
  const disconnectedSlotCount = deviceSlotsView.filter(
    (slot) => slot.tone === "disconnected",
  ).length;
  const emptySlotCount = deviceSlotsView.filter((slot) => slot.tone === "empty").length;

  /** Devices whose scan is running right now. Read from their own stage record. */
  const scanningSlotCount = deviceSlotsView.filter(
    (slot) => slot.overall === "Scanning" || slot.overall === "In progress",
  ).length;

  /** Devices whose six stages have all genuinely completed. Never inferred. */
  const completedSlotCount = deviceSlotsView.filter(
    (slot) => slot.overall === "Completed",
  ).length;

  /** Devices with refused work. Governance blocks and untapped ALLOW both count. */
  const blockedSlotCount = deviceSlotsView.filter((slot) => slot.overall === "Blocked").length;

  /** Devices where work remains - anything not settled and not disconnected. */
  const pendingSlotCount = deviceSlotsView.filter(
    (slot) => slot.overall === "Pending" || slot.overall === "Partial",
  ).length;

  /**
   * Toolbar filter, applied to the real inventory only.
   *
   * An empty query shows all 50 slots - filtering narrows the view, it never
   * decides which slots exist. Match is on the stable CYVRA ID or the model /
   * make the Host actually reported, never on a serial or any other value the
   * privacy rules keep off the screen.
   */
  const queryLower = slotQuery.trim().toLowerCase();
  const filteredSlots = deviceSlotsView.filter((slot) => {
    if (slotStatusFilter !== "all" && slot.overall !== slotStatusFilter) {
      return false;
    }
    if (queryLower === "") {
      return true;
    }
    return (
      slot.label.toLowerCase().includes(queryLower) ||
      slot.modelMake.toLowerCase().includes(queryLower)
    );
  });

  /**
   * Serial -> the live controls that phone's row may offer (its scan lock and
   * whether its report is genuinely ready to download). Read from the same
   * per-device view the old table used, so a menu button can never offer an
   * action the row itself would have refused.
   */
  const controlsBySerial = new Map(deviceRowsView.map((row) => [row.device.serial, row]));

  /** Multi-slot expand so operators can inspect/operate multiple phones side-by-side in parallel. */
  const [expandedSlots, setExpandedSlots] = useState<number[]>([]);
  const toggleExpandedSlot = (slotNumber: number) => {
    setExpandedSlots((prev) =>
      prev.includes(slotNumber) ? prev.filter((n) => n !== slotNumber) : [...prev, slotNumber],
    );
  };

  const openSanitizeForSerial = useCallback(
    (targetSerial: string) => {
      const slotNum = slotOfSerial[targetSerial] ?? 1;
      setSanitizeSlotIndex(slotNum - 1);
      setSerial(targetSerial);
      setSerialFromHost(true);
      setScreen("sanitize");
      if (!busyBySerial[targetSerial] && !prereqBusyBySerial[targetSerial]) {
        void checkSanitizePrerequisites(targetSerial);
      }
    },
    [slotOfSerial, busyBySerial, prereqBusyBySerial, checkSanitizePrerequisites],
  );

  const handleSlotStageAction = (
    targetSerial: string,
    stageKey: StageKey,
    scanLock: string | null,
    scanCompleted: boolean,
  ) => {
    const isDeviceBusy = Boolean(busyBySerial[targetSerial]);
    if (stageKey === "scan") {
      selectDeviceForStage(targetSerial, "scan");
      if (scanLock === null && !isDeviceBusy) {
        void runScan(targetSerial);
      }
      return;
    }
    if (stageKey === "applications") {
      selectDeviceForStage(targetSerial, "inventory");
      if (scanCompleted && !isDeviceBusy) {
        void loadInventory(targetSerial);
      }
      return;
    }
    if (stageKey === "sanitize") {
      openSanitizeForSerial(targetSerial);
      return;
    }
    if (stageKey === "verify") {
      selectDeviceForStage(targetSerial, "checklist");
      const slotNum = slotOfSerial[targetSerial] ?? 1;
      setAttestationSlotIndex(slotNum - 1);
      openScreen("attestation");
      if (!isDeviceBusy) {
        void loadChecklist(targetSerial);
      }
      return;
    }
  };

  // ---- Parallel Rack Batch Actions (Core USP: True Multi-Device Concurrency) ----
  const parallelEligibleForScan = deviceRowsView.filter(
    (row) => row.scanLock === null && !row.scanCompleted && !row.deviceBusy,
  );
  const parallelEligibleForApps = deviceRowsView.filter(
    (row) => row.scanCompleted && !row.appScanCompleted && !row.deviceBusy && row.device.state === "authorized",
  );
  const parallelEligibleForSanitize = deviceRowsView.filter(
    (row) =>
      row.sanitizeReady &&
      !row.deviceBusy &&
      row.device.state === "authorized" &&
      !closureBySerial[row.device.serial]?.closurePdfPath,
  );
  const parallelEligibleForDownload = deviceRowsView.filter(
    (row) => row.reportReady && !row.deviceBusy,
  );

  const runParallelScanAll = () => {
    const cap = Math.min(50, licenseScansRemaining ?? 50);
    const targets = parallelEligibleForScan.slice(0, Math.max(0, cap));
    void Promise.allSettled(targets.map((row) => runScan(row.device.serial)));
  };

  const runParallelAppsAll = () => {
    void Promise.allSettled(parallelEligibleForApps.map((row) => loadInventory(row.device.serial)));
  };

  const runParallelSanitizeAll = () => {
    void Promise.allSettled(
      parallelEligibleForSanitize.map((row) => runConsolidatedSanitizeConfirm(row.device.serial)),
    );
  };

  const runParallelDownloadAll = () => {
    void Promise.allSettled(parallelEligibleForDownload.map((row) => runExport(row.device.serial)));
  };

  const DEFAULT_OUTCOMES = ["PASS", "DEFECT_OBSERVED", "NOT_APPLICABLE", "NOT_PERFORMED"];

  const attestationCatalogue: ChecklistCheck[] = useMemo(() => {
    const payload = payloadOf(checklist);
    const checks = readObjectList(payload, "checks");
    if (checks.length > 0) {
      return checks.map((c) => ({
        id: readString(c, "id") ?? "",
        title: readString(c, "item") ?? readString(c, "title") ?? "",
        priority: readString(c, "priority") ?? undefined,
        category: readString(c, "domain") ?? readString(c, "category") ?? "",
        description:
          readString(c, "whyNotAutomatable") ?? readString(c, "description") ?? undefined,
      }));
    }
    return [
      {
        id: "PHY-001",
        priority: "P1",
        category: "Physical Casing",
        title: "Enclosure and Chassis Integrity",
        description: "Enclosure free of cracks, structural bends, punctures, or unauthorized opening.",
      },
      {
        id: "PHY-002",
        priority: "P1",
        category: "Display & Glass",
        title: "Screen Surface and Touch Assembly",
        description: "Front glass free of spider cracks, delamination, deep scoring, or lifting.",
      },
      {
        id: "PHY-003",
        priority: "P1",
        category: "Battery Safety",
        title: "Battery Enclosure and Swelling Check",
        description: "No swelling, bulging, heat discoloration, sweet odor, or frame separation.",
      },
      {
        id: "PHY-004",
        priority: "P1",
        category: "Port & Connector",
        title: "USB Connector & Charging Pins",
        description: "USB port pins intact, free of debris, corrosion, burn marks, or mechanical looseness.",
      },
      {
        id: "PHY-005",
        priority: "P1",
        category: "Camera & Optics",
        title: "Lens Integrity & Optical Covers",
        description: "Front and rear camera glass free of cracks, clouding, condensation, or obstruction.",
      },
      {
        id: "PHY-006",
        priority: "P1",
        category: "Tamper Evidence",
        title: "Hardware Tamper-Evident Seals",
        description: "Factory warranty stickers, screws, and internal liquid ingress indicators (LDI) uncompromised.",
      },
    ];
  }, [checklist]);

  const attestationSlots: AttestationSlotItem[] = useMemo(() => {
    return Array.from({ length: DEVICE_SLOT_CAPACITY }, (_, i) => {
      const slotNum = i + 1;
      const label = slotLabelFor(slotNum);
      const entry = Object.entries(slotOfSerial).find(([, num]) => num === slotNum);
      const devSerial = entry ? entry[0] : null;
      const dev = devSerial ? connectedDevices.find((d) => d.serial === devSerial) : null;
      const sessionEnv = devSerial ? deviceEnvelopes[devSerial] : null;
      const checklistRec =
        sessionEnv?.checklistRecorded ??
        (devSerial === (lastScanSerial ?? serial) ? checklistRecorded : null);
      const checklistRecPayload = payloadOf(checklistRec);
      const checklistRecProgress = readObject(checklistRecPayload, "progress");
      const isComplete =
        checklistRec?.status === "OK" &&
        (readBoolean(checklistRecProgress, "complete") === true ||
          readBoolean(checklistRecPayload, "complete") === true ||
          readBoolean(checklistRecPayload, "checklistComplete") === true);

      const slotAns =
        slotChecklistAnswers[label] ??
        (devSerial === (lastScanSerial ?? serial) ? checklistAnswers : {});
      const answeredCount = Object.keys(slotAns).filter(
        (k) => Boolean(slotAns[k]),
      ).length;

      const attPdf = devSerial ? attestationPdfBySerial[devSerial] : undefined;
      return {
        slotNumber: slotNum,
        label,
        serial: devSerial,
        make: dev?.make ?? null,
        model: dev?.model ?? null,
        checklistComplete: isComplete,
        checklistAnswered: answeredCount,
        checklistExpected: attestationCatalogue.length,
        checklistRecordedAt:
          checklistRec?.status === "OK" ? readString(payloadOf(checklistRec), "recordedAt") : null,
        attestationPdfPath: attPdf?.pdfPath ?? null,
        attestationPdfFileName: attPdf?.fileName ?? null,
        attestationPdfSha256: attPdf?.sha256 ?? null,
      };
    });
  }, [
    connectedDevices,
    slotOfSerial,
    deviceEnvelopes,
    checklistRecorded,
    lastScanSerial,
    serial,
    slotChecklistAnswers,
    checklistAnswers,
    attestationCatalogue.length,
    attestationPdfBySerial,
  ]);

  const sanitizationSlots: SanitizationSlotItem[] = useMemo(() => {
    return Array.from({ length: DEVICE_SLOT_CAPACITY }, (_, i) => {
      const slotNum = i + 1;
      const label = slotLabelFor(slotNum);
      const entry = Object.entries(slotOfSerial).find(([, num]) => num === slotNum);
      const devSerial = entry ? entry[0] : null;
      const dev = devSerial ? connectedDevices.find((d) => d.serial === devSerial) ?? null : null;
      const rowState = devSerial ? deviceRows[devSerial] : undefined;
      const recorded = rowState?.stages ?? {};
      const scanDone =
        recorded.scan?.tone === "completed" ||
        recorded.scan?.tone === "partial" ||
        (devSerial ? deviceEnvelopes[devSerial]?.scan?.status === "OK" : false);
      const appDone =
        recorded.applications?.tone === "completed" ||
        recorded.applications?.tone === "partial" ||
        (devSerial ? deviceEnvelopes[devSerial]?.inventory?.status === "OK" : false);
      const prereq = devSerial ? prereqBySerial[devSerial] : undefined;
      const rebootPhase = (devSerial ? rebootWatchBySerial[devSerial]?.phase : undefined) ?? "idle";
      const hasClosure = Boolean(devSerial && closureBySerial[devSerial]?.closurePdfPath);
      const actionReq =
        Boolean(devSerial) &&
        !hasClosure &&
        ((prereq !== undefined &&
          !prereq.deviceOwnerActive &&
          (prereq.frpAccountCount > 0 || prereq.secondaryUserCount > 0 || Boolean(prereq.lastDpmError))) ||
          recorded.sanitize?.tone === "blocked" ||
          rebootPhase === "oobe_prompt");
      const attEnv = devSerial ? deviceEnvelopes[devSerial]?.checklistRecorded ?? null : null;
      const attPayload = payloadOf(attEnv);
      const attProgress = readObject(attPayload, "progress");
      const attComplete =
        recorded.verify?.tone === "completed" ||
        (attEnv?.status === "OK" &&
          (readBoolean(attProgress, "complete") === true ||
            readBoolean(attPayload, "complete") === true));

      return {
        slotNumber: slotNum,
        label,
        serial: devSerial,
        make: dev?.make ?? null,
        model: dev?.model ?? null,
        connectionState: dev?.state ?? null,
        opaqueReference: dev?.opaqueReference ?? null,
        agentInstalled: dev?.agentInstalled === true,
        agentVersion: dev?.agentVersion ?? null,
        sanitizationCapability: dev?.sanitizationCapability ?? null,
        scanCompleted: scanDone,
        appScanCompleted: appDone,
        sanitizeTone: recorded.sanitize?.tone ?? "pending",
        sanitizeNote: recorded.sanitize?.note ?? "Not started for this phone.",
        attestationComplete: attComplete,
        rebootPhase,
        hasClosureReport: hasClosure,
        actionRequired: actionReq,
      };
    });
  }, [
    slotOfSerial,
    connectedDevices,
    deviceRows,
    deviceEnvelopes,
    prereqBySerial,
    rebootWatchBySerial,
    closureBySerial,
  ]);

  const sanitizeBadgeCount = useMemo(
    () =>
      sanitizationSlots.filter(
        (s) =>
          s.serial !== null &&
          (s.actionRequired ||
            s.rebootPhase === "awaiting_disconnect" ||
            s.rebootPhase === "rebooting" ||
            s.rebootPhase === "verifying" ||
            s.rebootPhase === "oobe_prompt"),
      ).length,
    [sanitizationSlots],
  );

  const preCheckSlots: SanitizationSlotSummary[] = useMemo(
    () =>
      sanitizationSlots.map((slot) => {
        const s = slot.serial;
        const p = s ? (prereqBySerial[s] ?? null) : null;
        return {
          slotCode: slot.label,
          serial: s,
          connected: Boolean(s && slot.connectionState === "authorized"),
          makeModel: [slot.make, slot.model].filter(Boolean).join(" ") || (s ? "Android Device" : "Empty"),
          opaqueRef: slot.opaqueReference ?? (s ? `DEV-${s.slice(-6).toUpperCase()}` : "—"),
          prereq: p,
          prereqBusy: Boolean(s && prereqBusyBySerial[s]),
          prereqNotice: s ? (prereqNoticeBySerial[s] ?? null) : null,
          watcherActive: Boolean(s && liveWatcherBySerial[s]),
        };
      }),
    [sanitizationSlots, prereqBySerial, prereqBusyBySerial, prereqNoticeBySerial, liveWatcherBySerial],
  );

  const preCheckBadgeCount = useMemo(
    () =>
      preCheckSlots.filter((s) => {
        if (!s.connected) return false;
        if (!s.prereq) return true;
        return !s.prereq.silentWipeReady;
      }).length,
    [preCheckSlots],
  );

  const refreshIntelligenceStatus = useCallback(
    async (targetSerial?: string) => {
      const env = await send(
        "GET_OEM_INTELLIGENCE_STATUS",
        targetSerial ? { serial: targetSerial } : {},
      );
      const p = payloadOf(env);
      if (env?.status === "OK" && p) {
        const rawPreds = Array.isArray(p.predictions) ? p.predictions : [];
        const rawEvents = Array.isArray(p.recentHealingEvents) ? p.recentHealingEvents : [];
        setIntelligenceStatus({
          engineVersion: readString(p, "engineVersion") ?? "3.0.0",
          catalogVersion: readString(p, "catalogVersion") ?? "3.0.0-seed.1",
          signedStrategyCount: readCount(p, "signedStrategyCount") ?? 16,
          learnedRuleCount: readCount(p, "learnedRuleCount") ?? 0,
          totalVerifiedRuns: readCount(p, "totalVerifiedRuns") ?? 0,
          totalSelfHealedCount: readCount(p, "totalSelfHealedCount") ?? 0,
          fleetPlaybookVersion: readString(p, "fleetPlaybookVersion") ?? "seed-v3.0.0",
          lastFleetSyncUtc: readString(p, "lastFleetSyncUtc"),
          zeroPiiEnforced: readBoolean(p, "zeroPiiEnforced") ?? true,
          offlineReady: readBoolean(p, "offlineReady") ?? true,
          predictions: rawPreds
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
            .map((item) => ({
              taskType: readString(item, "taskType") ?? "DO_ENROLLMENT",
              strategyId: readString(item, "strategyId") ?? "",
              title: readString(item, "title") ?? "",
              confidencePercent: readCount(item, "confidencePercent") ?? 90,
              source: readString(item, "source") ?? "CATALOG_PRIOR",
              rationale: readString(item, "rationale") ?? "",
            })),
          recentHealingEvents: rawEvents
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
            .map((item) => ({
              timestampUtc: readString(item, "timestampUtc") ?? "",
              oemLabel: readString(item, "oemLabel") ?? "",
              taskType: readString(item, "taskType") ?? "",
              failedStrategyId: readString(item, "failedStrategyId"),
              winningStrategyId: readString(item, "winningStrategyId") ?? "",
              summary: readString(item, "summary") ?? "",
            })),
        });
      }
    },
    [send],
  );

  const handleSyncFleetPlaybooks = useCallback(async () => {
    setFleetSyncBusy(true);
    setFleetSyncNotice(null);
    try {
      const env = await send("SYNC_FLEET_PLAYBOOKS", {});
      const p = payloadOf(env);
      if (env?.status === "OK" && p) {
        setFleetSyncNotice(
          readString(p, "message") ?? "Fleet playbook sync completed (Zero-PII enforced).",
        );
        await refreshIntelligenceStatus();
      } else {
        setFleetSyncNotice(envelopeReason(env, "Fleet sync unavailable — local ML engine stays active offline."));
      }
    } finally {
      setFleetSyncBusy(false);
    }
  }, [send, refreshIntelligenceStatus]);

  const handleAskCyvraAi = useCallback(
    async (targetSerial: string | null, question: string, errorSignature?: string) => {
      setAiBusy(true);
      setRemediationNotice(null);
      try {
        const env = await send("AI_TROUBLESHOOT_DEVICE", {
          ...(targetSerial ? { serial: targetSerial } : {}),
          question,
          ...(errorSignature ? { errorSignature } : {}),
          allowCloud: true,
        });
        const p = payloadOf(env);
        if (env?.status === "OK" && p) {
          const rawActions = Array.isArray(p.safeActions) ? p.safeActions : [];
          setAiDiagnosis({
            serial: readString(p, "serial") ?? targetSerial,
            headline: readString(p, "headline") ?? "CYVRA AI Diagnosis",
            plainEnglishRootCause: readString(p, "plainEnglishRootCause") ?? "",
            oemMenuPath: readString(p, "oemMenuPath") ?? "Settings",
            stepByStepFix: readList(p, "stepByStepFix"),
            confidencePercent: readCount(p, "confidencePercent") ?? 92,
            source: readString(p, "source") ?? "LOCAL_EXPERT_ENGINE",
            learnedRuleMatch: readString(p, "learnedRuleMatch"),
            safeActions: rawActions
              .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
              .map((a) => ({
                actionId: readString(a, "actionId") ?? "",
                label: readString(a, "label") ?? "",
                tooltip: readString(a, "tooltip") ?? "",
              }))
              .filter((a) => a.actionId.length > 0),
          });
        }
      } finally {
        setAiBusy(false);
      }
    },
    [send],
  );

  const handleExecuteSafeRemediation = useCallback(
    async (targetSerial: string, actionId: string) => {
      setRemediationNotice("Running audited safe action on device…");
      const env = await send("EXECUTE_SAFE_REMEDIATION", {
        serial: targetSerial,
        actionId,
      });
      const p = payloadOf(env);
      if (env?.status === "OK" && p) {
        setRemediationNotice(
          readString(p, "message") ?? `Executed safe remediation (${actionId}) cleanly.`,
        );
        if (actionId === "RECHECK_READINESS" || actionId === "AUTO_ENROLL_DO" || actionId === "RECOVER_ADB_SESSION") {
          await checkSanitizePrerequisites(targetSerial, true);
        }
        await refreshIntelligenceStatus(targetSerial);
      } else {
        setRemediationNotice(envelopeReason(env, `Safe action ${actionId} could not complete.`));
      }
    },
    [send, checkSanitizePrerequisites, refreshIntelligenceStatus],
  );

  const handleVerifyAllConnectedOem = useCallback(async () => {
    const targets = connectedDevices
      .filter((d) => d.state === "authorized")
      .map((d) => d.serial);
    if (targets.length === 0) return;
    setVerifyAllOemBusy(true);
    try {
      await Promise.all(targets.map((s) => checkSanitizePrerequisites(s, false)));
      await refreshIntelligenceStatus(targets[0]);
    } finally {
      setVerifyAllOemBusy(false);
    }
  }, [connectedDevices, checkSanitizePrerequisites, refreshIntelligenceStatus]);

  const handleUpdateSlotNote = useCallback(
    (slotLabel: string, checkId: string, note: string) => {
      setSlotChecklistNotes((prev) => ({
        ...prev,
        [slotLabel]: {
          ...(prev[slotLabel] ?? {}),
          [checkId]: note,
        },
      }));
    },
    [],
  );

  const handleUpdateSlotAnswer = useCallback(
    (slotLabel: string, checkId: string, outcome: string) => {
      setSlotChecklistAnswers((prev) => ({
        ...prev,
        [slotLabel]: {
          ...(prev[slotLabel] ?? {}),
          [checkId]: outcome,
        },
      }));
      const slotNum = parseInt(slotLabel.replace("CYVRA.", ""), 10);
      const entry = Object.entries(slotOfSerial).find(([, num]) => num === slotNum);
      const devSerial = entry ? entry[0] : null;
      if (devSerial && devSerial === (lastScanSerial ?? serial)) {
        setChecklistAnswers((prev) => ({ ...prev, [checkId]: outcome }));
      }
    },
    [slotOfSerial, lastScanSerial, serial],
  );

  const handleRecordAttestationFromScreen = useCallback(
    async (
      targetSerial: string,
      answers: Record<string, string>,
      notes?: Record<string, string>,
    ) => {
      setChecklistAnswers(answers);
      const payload = payloadOf(checklist);
      const checks = readObjectList(payload, "checks");
      const catalogueChecks = checks.length > 0 ? checks : [];
      const results = (
        catalogueChecks.length > 0
          ? catalogueChecks.map((c) => {
              const id = readString(c, "id");
              const outcome = id ? answers[id] : undefined;
              const note = id && notes?.[id]?.trim() ? notes[id].trim() : undefined;
              return id && outcome ? { id, outcome, ...(note ? { note } : {}) } : null;
            })
          : Object.entries(answers).map(([id, outcome]) => {
              const note = notes?.[id]?.trim() ? notes[id].trim() : undefined;
              return { id, outcome, ...(note ? { note } : {}) };
            })
      ).filter((row): row is { id: string; outcome: string; note?: string } => row !== null);

      patchStage(targetSerial, "verify", {
        tone: "in-progress",
        note: "Recording physical checks and issuing stamped PDF...",
        at: clockNow(),
      });

      const effOp = activeOperatorId.trim() || operatorId.trim();
      const envelope = await send("RECORD_CHECKLIST", {
        serial: targetSerial,
        results,
        ...(effOp ? { operatorId: effOp } : {}),
      });

      setChecklistRecorded(envelope);
      patchDeviceEnvelope(targetSerial, {
        checklistRecorded: envelope,
        checklistAnswers: answers,
      });

      if (envelope?.status === "OK") {
        const recPayload = payloadOf(envelope);
        const attPath = readString(recPayload, "attestationPdfPath");
        const attFile = readString(recPayload, "attestationPdfFileName");
        const attSha = readString(recPayload, "attestationPdfSha256");
        if (attPath) {
          setAttestationPdfBySerial((prev) => ({
            ...prev,
            [targetSerial]: {
              pdfPath: attPath,
              fileName: attFile ?? attPath,
              sha256: attSha ?? "",
            },
          }));
        }
        setChecklist(await send("GET_CHECKLIST", { serial: targetSerial }));
        patchStage(targetSerial, "verify", {
          tone: "completed",
          note: `Attested & stamped PDF issued by ${effOp || "technician"}.`,
          at: clockNow(),
        });
      } else {
        patchStage(targetSerial, "verify", {
          tone: "failed",
          note: envelopeReason(envelope, "The workstation did not record this phone's checks."),
          at: clockNow(),
        });
      }
    },
    [activeOperatorId, operatorId, checklist, send, patchStage, patchDeviceEnvelope],
  );

  /**
   * One monitoring table: 25 compact rows, four operational stage controls + separate Report column per row.
   *
   * Rendering is a plain function rather than a component so it cannot acquire
   * its own state - the two tables are views over the single 50-slot list, and
   * a shared render guarantees their columns stay identical.
   */
  const renderSlotTable = (slots: typeof filteredSlots, heading: string) => (
    <table className="monitor-grid">
      <caption className="visually-hidden">{heading}</caption>
      <thead>
        <tr>
          <th scope="col" className="col-slot">
            #
          </th>
          <th scope="col" className="col-pop">
            <span className="visually-hidden">Slot populated</span>
          </th>
          <th scope="col" className="col-id">
            CYVRA ID
          </th>
          {STAGE_SEGMENTS.map((segment) => (
            <th
              key={segment.key}
              scope="col"
              className={`col-stage hue-${segment.hue}`}
              aria-label={segment.label}
            >
              {segment.head}
            </th>
          ))}
          <th scope="col" className="col-report">
            Report
          </th>
          <th scope="col" className="col-overall">
            Status
          </th>
          <th scope="col" className="col-actions">
            <span className="visually-hidden">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {slots.map((slot) => {
          const controls = slot.serial === null ? undefined : controlsBySerial.get(slot.serial);
          const isExpanded = expandedSlots.includes(slot.slotNumber);
          const scanLock = controls?.scanLock ?? null;
          const reportReady = controls?.reportReady ?? false;
          const activeReason = controls?.activeReason ?? null;
          const slotWatch = slot.serial ? rebootWatchBySerial[slot.serial] : undefined;
          const slotClosure = slot.serial ? closureBySerial[slot.serial] : undefined;

          return (
            <Fragment key={slot.label}>
              <tr
                className={`monitor-row is-${slot.tone}${isExpanded ? " is-open" : ""}`}
                aria-expanded={isExpanded}
                onClick={() => toggleExpandedSlot(slot.slotNumber)}
              >
                <td className="col-slot">{String(slot.slotNumber).padStart(2, "0")}</td>
                <td className="col-pop">
                  <span
                    className={`pop-dot is-${slot.tone}`}
                    aria-label={
                      slot.tone === "connected"
                        ? "Slot populated"
                        : slot.tone === "disconnected"
                          ? "Device disconnected"
                          : "Slot empty"
                    }
                    role="img"
                  />
                </td>
                <td className="col-id">
                  <strong>{slot.label}</strong>
                  {slot.device?.model && (
                    <span className="slot-dev-model" title={`${slot.device.make ?? ""} ${slot.device.model}`}>
                      {slot.device.model}
                    </span>
                  )}
                  {slot.device?.sanitizationCapability && (() => {
                    const methodMeta = formatSanitizationMethod(slot.device.sanitizationCapability);
                    return (
                      <span
                        className={`slot-method-badge ${methodMeta.badgeTone}`}
                        title={`${methodMeta.label} (${slot.device.sanitizationCapability})`}
                      >
                        {methodMeta.badge}
                      </span>
                    );
                  })()}
                </td>

                {STAGE_SEGMENTS.map((segment) => {
                  const stage = slot.stages.find((entry) => entry.key === segment.key);
                  const tone = stage?.tone ?? "pending";
                  const text = STAGE_TONE_TEXT[tone];
                  const note = stage?.note ?? "Not started for this phone.";
                  const label = `${slot.label} ${segment.label}: ${text}. ${note}`;
                  const spinning = tone === "in-progress";

                  return (
                    <td key={segment.key} className={`col-stage hue-${segment.hue}`}>
                      {slot.serial !== null ? (
                        <button
                          type="button"
                          className={`stage-seg stage-btn is-${stageToneSlug[tone]}`}
                          title={label}
                          aria-label={label}
                          disabled={Boolean(slot.serial && busyBySerial[slot.serial])}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleSlotStageAction(
                              slot.serial,
                              segment.key,
                              scanLock,
                              slot.scanCompleted,
                            );
                          }}
                        >
                          <span
                            className={`stage-glyph${spinning ? " is-spinning" : ""}`}
                            aria-hidden="true"
                          >
                            {STAGE_TONE_GLYPH[tone]}
                          </span>
                          <span className="stage-word">{text}</span>
                        </button>
                      ) : (
                        <span
                          className={`stage-seg is-${stageToneSlug[tone]}`}
                          title={label}
                          aria-label={label}
                          role="img"
                        >
                          <span
                            className={`stage-glyph${spinning ? " is-spinning" : ""}`}
                            aria-hidden="true"
                          >
                            {STAGE_TONE_GLYPH[tone]}
                          </span>
                          <span className="stage-word">{text}</span>
                        </span>
                      )}
                    </td>
                  );
                })}

                <td className="col-report">
                  {slot.serial !== null ? (
                    <button
                      type="button"
                      className={`btn-report is-${stageToneSlug[slot.downloadTone]}${
                        slot.scanCompleted && !slot.rowState.exportedOk ? " state-orange is-ready" : ""
                      }${slot.rowState.exportedOk ? " state-green is-completed" : ""}`}
                      disabled={!slot.scanCompleted || Boolean(slot.serial && busyBySerial[slot.serial])}
                      title={
                        !slot.scanCompleted
                          ? `Complete H/W SCN for ${slot.label} before downloading its report.`
                          : slot.downloadNote
                      }
                      aria-label={`Download Report for ${slot.label}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        selectDeviceForStage(slot.serial, "export");
                        void runExport(slot.serial);
                      }}
                    >
                      {slot.downloadTone === "in-progress"
                        ? "Preparing…"
                        : slot.reportExported
                          ? "✓ Download Report"
                          : slot.downloadTone === "failed"
                            ? "Retry Download"
                            : slot.scanCompleted
                              ? "Download Report"
                              : "Not available"}
                    </button>
                  ) : (
                    <span className="report-cell-empty" aria-label={`${slot.label} Report: Not available`}>
                      —
                    </span>
                  )}
                </td>

                <td className="col-overall">
                  <span className={`overall-chip is-${slugify(slot.overall)}`}>
                    {slot.overall}
                  </span>
                </td>
                <td className="col-actions">
                  <button
                    type="button"
                    className="row-more"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "Hide" : "Show"} details and actions for ${slot.label}`}
                    title={isExpanded ? "Hide details" : "Show details and actions"}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleExpandedSlot(slot.slotNumber);
                    }}
                  >
                    {isExpanded ? "−" : "⋯"}
                  </button>
                </td>
              </tr>

              {isExpanded && (
                <tr className="monitor-detail">
                  <td colSpan={10}>
                    <div className="detail-inner">
                      <dl className="detail-facts">
                        <div>
                          <dt>Slot / Reference</dt>
                          <dd><strong>{slot.label}</strong> {slot.device?.opaqueReference ? `(${slot.device.opaqueReference})` : ""}</dd>
                        </div>
                        <div>
                          <dt>Connection Status</dt>
                          <dd>
                            {slotClosure
                              ? "Wiped & Closed (Setup Wizard / OOBE)"
                              : slot.device?.state === "authorized"
                                ? "Connected (Authorized)"
                                : (slot.device?.state ?? activeReason ?? "Ready to inspect")}
                          </dd>
                        </div>
                        <div>
                          <dt>Agent Installation</dt>
                          <dd>{slot.device?.agentInstalled ? `Installed (v${slot.device.agentVersion ?? "3.0.0"})` : "Not installed / Standby"}</dd>
                        </div>
                        <div>
                          <dt>Agent Health</dt>
                          <dd>{slot.device?.agentInstalled ? (slot.device.agentStatus ?? "Healthy / Online") : "Standby"}</dd>
                        </div>
                        <div>
                          <dt>Device Assessment</dt>
                          <dd>
                            {slot.scanCompleted
                              ? "Completed (Evidence Sealed)"
                              : slot.device?.scanCapability === "SCAN_CAPABILITY_READY"
                                ? "Ready for Hardware Scan"
                                : (slot.device?.scanCapability ?? "Ready for Scan")}
                          </dd>
                        </div>
                        <div>
                          <dt>Privilege Status</dt>
                          <dd>
                            {slot.device?.sanitizationCapability === "CLEAR_DEVICE_OWNER_WIPE" ||
                            slot.device?.sanitizationCapability === "PURGE_CRYPTOGRAPHIC_ERASE"
                              ? "Device Owner (Privileged)"
                              : "Standard User (ADB)"}
                          </dd>
                        </div>
                        {(() => {
                          const methodMeta = formatSanitizationMethod(slot.device?.sanitizationCapability);
                          return (
                            <>
                                <div>
                                  <dt>Sanitization Method</dt>
                                  <dd
                                    className="detail-highlight-method"
                                    title={slot.device?.sanitizationCapability ?? undefined}
                                  >
                                    {slotClosure ? "Verified Zero-Touch Wipe (Closed)" : methodMeta.label}
                                  </dd>
                                </div>
                                <div>
                                  <dt>Qualification Status</dt>
                                  <dd>
                                    <span
                                      className={
                                        slotClosure || methodMeta.qualified ? "badge-qualified" : "badge-unqualified"
                                      }
                                    >
                                      {slotClosure ? "CLOSED ✓" : methodMeta.qualified ? "QUALIFIED" : "CHECK READINESS"}
                                    </span>
                                  </dd>
                                </div>
                            </>
                          );
                        })()}
                        <div>
                          <dt>Execution Progress</dt>
                          <dd>{STAGE_TONE_TEXT[slot.stages.find((s) => s.key === "sanitize")?.tone ?? "pending"]}</dd>
                        </div>
                        <div>
                          <dt>Verification Status</dt>
                          <dd>
                            {slot.stages.find((s) => s.key === "verify")?.tone === "pending"
                              ? "Optional (Not Performed)"
                              : STAGE_TONE_TEXT[slot.stages.find((s) => s.key === "verify")?.tone ?? "pending"]}
                          </dd>
                        </div>
                        <div>
                          <dt>Final Result</dt>
                          <dd>{slot.rowState.reason || slot.rowState.status || "Ready"}</dd>
                        </div>
                      </dl>

                      <ul className="detail-stages">
                        {slot.stages.map((stage) => (
                          <li key={stage.key} className={`is-${stageToneSlug[stage.tone]}`}>
                            <span className="detail-glyph" aria-hidden="true">
                              {STAGE_TONE_GLYPH[stage.tone]}
                            </span>
                            <strong>
                              {
                                STAGE_SEGMENTS.find((segment) => segment.key === stage.key)
                                  ?.label
                              }
                            </strong>
                            <span>{STAGE_TONE_TEXT[stage.tone]}</span>
                            <span className="detail-note">{stage.note}</span>
                          </li>
                        ))}
                      </ul>

                      {slot.serial !== null && (
                        <>
                          {slotWatch && (slotWatch.phase === "oobe_prompt" || slotWatch.phase === "rebooting") && (
                            <div className="detail-inline-banner is-reboot">
                              <span>
                                <strong>{slot.label} Post-Reboot:</strong>{" "}
                                {slotWatch.phase === "oobe_prompt"
                                  ? "USB Debugging turns off after factory reset. Reconnect USB Debugging for ADB verification, or confirm Setup Wizard (OOBE) reached."
                                  : "Phone is rebooting — waiting for reconnection to auto-verify & download Device Closure Report."}
                              </span>
                              <div className="detail-inline-actions">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-compact"
                                  disabled={Boolean(controls?.deviceBusy)}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void runLivePostResetVerify(slot.serial!, true);
                                  }}
                                >
                                  Confirm OOBE &amp; Download Closure Report
                                </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-compact"
                                    title="Open Erase & Verify (Step 4) to complete post-reboot verification and download the Device Closure Report."
                                    data-tip="Opens Step 4 (Erase & Verify) for this exact slot."
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openSanitizeForSerial(slot.serial!);
                                    }}
                                  >
                                    Open Erase &amp; Verify &rarr;
                                  </button>
                                </div>
                              </div>
                            )}

                            {slot.stages.find((s) => s.key === "sanitize")?.tone === "blocked" && (
                              <div className="detail-inline-banner is-action">
                                <span>
                                  <strong>{slot.label} Prerequisite Required:</strong> Open Pre-Check (OEM) or Erase &amp; Verify to view FRP accounts / OEM steps and run zero-touch wipe (session preserved — no credit lost).
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-compact"
                                  title="Jump directly to Erase & Verify for this phone so you can clear FRP accounts and retry with zero credit loss."
                                  data-tip="Opens Step 4 (Erase & Verify) with this phone selected — no credit was lost."
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openSanitizeForSerial(slot.serial!);
                                  }}
                                >
                                  Resolve in Erase &amp; Verify &rarr;
                                </button>
                              </div>
                            )}

                          {slotClosure?.closurePdfPath && (
                            <div className="detail-inline-banner is-closed">
                              <span>
                                <strong>{slot.label} Device Closure Report Ready:</strong>{" "}
                                <code>{slotClosure.closurePdfFileName ?? slotClosure.closurePdfPath}</code>
                              </span>
                              <button
                                type="button"
                                className="btn btn-secondary btn-compact"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleOpenReportsFolder();
                                }}
                              >
                                Open Downloads/CYVRA
                              </button>
                            </div>
                          )}

                          <div className="detail-actions">
                            <button
                              type="button"
                              className="btn btn-action-hw"
                              disabled={scanLock !== null}
                              title={scanLock ?? `Run Hardware Scan for ${slot.label}`}
                              aria-label={`Hardware Scan for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                selectDeviceForStage(slot.serial, "scan");
                                void runScan(slot.serial);
                              }}
                            >
                              Hardware Scan
                            </button>
                            <button
                              type="button"
                              className="btn btn-action-app"
                              disabled={!slot.scanCompleted || Boolean(controls?.deviceBusy)}
                              title={`Run Application Inventory for ${slot.label}`}
                              aria-label={`Application Inventory for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                selectDeviceForStage(slot.serial, "inventory");
                                void loadInventory(slot.serial);
                              }}
                            >
                              Application Inventory
                            </button>
                            <button
                              type="button"
                              className="btn btn-action-sanitize"
                              disabled={!controls?.sanitizeReady || Boolean(controls?.deviceBusy)}
                              title={
                                controls?.sanitizeReady
                                  ? `Execute zero-touch sanitization for ${slot.label}`
                                  : `Complete both Hardware Scan and Application Inventory for ${slot.label} before Sanitization.`
                              }
                              aria-label={`Sanitize Device for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                void runConsolidatedSanitizeConfirm(slot.serial);
                              }}
                            >
                              Sanitize Device
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-compact"
                              title={`Open dedicated Sanitization & Multi-OEM page for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openSanitizeForSerial(slot.serial!);
                              }}
                            >
                              OEM &amp; Closure &rarr;
                            </button>
                            <button
                              type="button"
                              className="btn btn-action-verify"
                              disabled={Boolean(controls?.deviceBusy)}
                              title={`Optional: Open Operator Physical Attestation for ${slot.label}`}
                              aria-label={`Verification for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                handleSlotStageAction(slot.serial, "verify", scanLock, slot.scanCompleted);
                              }}
                            >
                              Verification (Optional)
                            </button>
                            <button
                              type="button"
                              className="btn btn-action-download"
                              disabled={!reportReady}
                              title={
                                reportReady
                                  ? `Download reports for ${slot.label}`
                                  : `Reports are downloadable for ${slot.label} only after scan completes successfully.`
                              }
                              aria-label={`Download reports for ${slot.label}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                selectDeviceForStage(slot.serial, "export");
                                void runExport(slot.serial);
                              }}
                            >
                              Download Reports
                            </button>
                            <span className={`detail-activity is-${slugify(slot.rowState.status)}`}>
                              {slot.rowState.status}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <main className="cyvra-app">
      <header className="brand-header">
        <div className="brand-lockup">
          <img className="brand-logo" src={cyvoriqLogo} alt="CYVORIQ Solutions" />
          <div className="brand-titles">
            <span className="brand-product">CYVRA MOBILE</span>
            <span className="brand-vendor">by CYVORIQ Solutions</span>
          </div>
        </div>

        <div className="header-pills">
          <button
            type="button"
            className={`status-pill is-interactive ${
              licensePresent !== true
                ? "is-idle"
                : licenseScansRemaining !== null && licenseScansRemaining <= 0
                  ? "is-warning"
                  : "is-online"
            }`}
            aria-label="Open Workstation Licence and Operator dialog"
            title={
              licensePresent === true
                ? licenseScansRemaining !== null && licenseScansRemaining <= 0
                  ? "0 scan credits remaining on this licence. Click to enter a new licence key or top up."
                  : `Active licence (${licenseStatus ?? "VALID"}). Click to view workstation licence & technician attribution.`
                : "Enter Registered User ID and Serial Key to activate this workstation."
            }
            onClick={() => void handleOpenOperatorModal()}
          >
            <span className="status-dot" aria-hidden="true" />
            {licensePresent === true
              ? `LICENCE: ACTIVE${
                  licenseScansRemaining !== null
                    ? licenseScansRemaining <= 0
                      ? " (0 · TOP UP)"
                      : ` (${licenseScansRemaining})`
                    : ""
                }`
              : "USER ID / LICENCE KEY"}
          </button>

          <button
            type="button"
            className={`status-pill is-interactive ${
              activeOperatorShift ? "is-online" : "is-warning"
            }`}
            aria-label="Open Step 1 Operator and Company Authorization"
            title={
              activeOperatorShift
                ? `OTP-Verified Shift (${activeOperatorShift.approvalRef}): ${activeOperatorShift.technicianName} (${activeOperatorShift.employeeId}) · ${activeOperatorShift.companyName}. Click to view shift or End Shift.`
                : "Company Email OTP authorization required before Steps 3–6 unlock. Click to open Step 1."
            }
            data-tip={
              activeOperatorShift
                ? `Verified 12h shift (${activeOperatorShift.approvalRef}). Click to manage or End Shift on Step 1.`
                : "Click to authorize your 12-hour technician shift via Company Email OTP (Step 1)."
            }
            data-tip-pos="bottom"
            onClick={() => setScreen("operator")}
          >
            <span className="status-dot" aria-hidden="true" />
            {activeOperatorShift
              ? `✓ ${activeOperatorShift.technicianName} (${activeOperatorShift.employeeId}) · ${activeOperatorShift.companyName}`
              : "🔒 OPERATOR: APPROVAL REQUIRED"}
          </button>

          <span
            className={`status-pill is-${engineState}`}
            title="The inspection engine is running on this PC. Phone connection is shown in the device table."
          >
            <span className="status-dot" aria-hidden="true" />
            {engineLabel}
          </span>

          <span
            className={`status-pill ${connectedPhoneCount > 0 ? "is-online" : "is-idle"}`}
            aria-live="polite"
            title="How many phones this workstation currently sees over USB/ADB."
          >
            <span className="status-dot" aria-hidden="true" />
            {phonePill}
          </span>

          <button
            type="button"
            className={`status-pill is-interactive ${updateInfo?.updateAvailable ? "is-update-ready" : "is-idle"}`}
            disabled={updateChecking}
            aria-label="Check for CYVRA Mobile software updates"
            title={
              updateInfo?.updateAvailable
                ? `Update v${updateInfo.latestVersion} available (SHA-256 verified)`
                : `Current build v${appVersion ?? "3.0.0"} — click to check for updates`
            }
            data-tip="Checks CYVORIQ's signed release channel for verified workstation updates."
            data-tip-pos="bottom"
            onClick={() => void handleCheckForUpdates(true)}
          >
            <span className="status-dot" aria-hidden="true" />
            {updateChecking
              ? "CHECKING..."
              : updateInfo?.updateAvailable && updateInfo.latestVersion
                ? `UPDATE v${updateInfo.latestVersion}`
                : `v${appVersion ?? "3.0.0"} · UPDATES`}
          </button>

          <button
            type="button"
            className="status-pill is-interactive is-signout"
            aria-label="Sign out or switch workstation licence"
            title="Sign out of this workstation and switch licence key"
            onClick={() => void signOutWorkstation()}
          >
            Sign Out
          </button>
        </div>
      </header>

      {!updateBannerDismissed && (updateInfo?.updateAvailable || updateNotice) && (
        <div
          className={`update-banner ${updateInfo?.updateAvailable ? "is-available" : "is-info"}`}
          role="status"
          aria-live="polite"
        >
          <div className="update-banner-text">
            <strong>
              {updateInfo?.updateAvailable && updateInfo.latestVersion
                ? `UPDATE AVAILABLE: CYVRA MOBILE v${updateInfo.latestVersion}`
                : "SOFTWARE UPDATE STATUS"}
            </strong>
            <span>{updateNotice ?? updateInfo?.message}</span>
            {updateInfo?.updateAvailable && updateInfo.sha256 && (
              <small className="update-banner-meta">
                SHA-256 Verified Manifest · {updateInfo.sha256.slice(0, 16)}…
                {hasActiveWork ? " · Finish active scan/sanitization before installing." : ""}
              </small>
            )}
          </div>
          <div className="update-banner-actions">
            {updateInfo?.updateAvailable && (
              <button
                type="button"
                className="btn btn-primary btn-compact"
                disabled={hasActiveWork || updateInstalling}
                title={
                  hasActiveWork
                    ? "Cannot install update while a scan or sanitization operation is active."
                    : "Download, verify SHA-256, and launch the CYVRA Mobile upgrade installer"
                }
                onClick={() => void handleInstallUpdate()}
              >
                {updateInstalling ? "Verifying & Downloading..." : "Download & Install Update"}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => {
                setUpdateBannerDismissed(true);
                setUpdateNotice(null);
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showActivationModal && (
        <div
          className="activation-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Workstation User ID and Licence Key activation"
        >
          <div className="activation-modal-card">
            <div className="activation-modal-bar">
              <span>Workstation User ID &amp; Serial Key</span>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-label="Close activation dialog"
                onClick={() => setShowActivationModal(false)}
              >
                Close
              </button>
            </div>
            <ActivationScreen
              termsVersion="2026-04-12"
              busy={activationBusy}
              message={activationMessage}
              onSubmit={(fields) => void submitWorkstationActivation(fields)}
            />
          </div>
        </div>
      )}

      {showOperatorModal && (
        <div
          className="operator-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Workstation Licence and Bench Operator Attribution"
        >
          <div className="operator-modal-card">
            <div className="operator-modal-bar">
              <span className="operator-modal-title">Workstation Licence &amp; Operator Identity</span>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-label="Close workstation modal"
                onClick={() => setShowOperatorModal(false)}
              >
                Close
              </button>
            </div>

            <div className="operator-modal-content">
              {/* Licence / Workstation Account Section */}
              <div className="operator-modal-section">
                <h3 className="section-title">Workstation Licence &amp; Account</h3>
                <div className="operator-licence-card">
                  <div className="operator-licence-row">
                    <span className="licence-label">Registered Account / Customer:</span>
                    <strong className="licence-value">
                      {activationInfo?.customerEmail || (licensePresent ? "Licensed Workstation" : "Unactivated")}
                    </strong>
                  </div>
                  <div className="operator-licence-row">
                    <span className="licence-label">Licence Status:</span>
                    <span className={`status-pill ${licensePresent ? "is-online" : "is-idle"}`}>
                      <span className="status-dot" aria-hidden="true" />
                      {licensePresent ? (licenseStatus ?? "ACTIVATED") : "UNACTIVATED"}
                    </span>
                  </div>
                  <div className="operator-licence-row">
                    <span className="licence-label">Authorized Scans Remaining:</span>
                    <strong className="licence-value">
                      {licenseScansRemaining !== null ? licenseScansRemaining : "N/A"}
                    </strong>
                  </div>
                  {activationInfo?.storedAt && (
                    <div className="operator-licence-row">
                      <span className="licence-label">Workstation Token Issued:</span>
                      <span className="licence-value small-date">{activationInfo.storedAt}</span>
                    </div>
                  )}
                </div>

                <div className="licence-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={() => {
                      setShowOperatorModal(false);
                      setActivationMessage(null);
                      setShowActivationModal(true);
                    }}
                  >
                    Enter New Licence Key / Sign In
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-compact"
                    title="Removes the stored activation token and entitlement from this workstation"
                    onClick={() => void handleDeactivateWorkstation()}
                  >
                    Deactivate / Reset Licence Token
                  </button>
                </div>
              </div>

              {/* OTP-Verified Shift Attribution Summary (Read-Only — Managed on Step 1) */}
              <div className="operator-modal-section">
                <h3 className="section-title">Active OTP-Verified Operator Shift</h3>
                <p className="section-desc">
                  Technician shifts are authorized via a 6-digit OTP sent strictly to your company&apos;s registered
                  licence email on Step 1 (Operator &amp; Company) and remain valid for 12 hours.
                </p>
                <div className="operator-licence-card">
                  <div className="operator-licence-row">
                    <span className="licence-label">Executing Company:</span>
                    <strong className="licence-value">
                      {activeOperatorShift
                        ? `${activeOperatorShift.companyName} (${activeOperatorShift.facilityLocation})`
                        : "Not Authorized Yet"}
                    </strong>
                  </div>
                  <div className="operator-licence-row">
                    <span className="licence-label">Authorized Technician:</span>
                    <strong className="licence-value">
                      {activeOperatorShift
                        ? `${activeOperatorShift.technicianName} (${activeOperatorShift.employeeId})`
                        : "Approval Required"}
                    </strong>
                  </div>
                  {activeOperatorShift && (
                    <div className="operator-licence-row">
                      <span className="licence-label">Approval Reference:</span>
                      <strong className="licence-value">{activeOperatorShift.approvalRef}</strong>
                    </div>
                  )}
                </div>

                <div className="operator-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-compact"
                    onClick={() => {
                      setShowOperatorModal(false);
                      setScreen("operator");
                    }}
                  >
                    Manage Shift on Step 1 (Operator &amp; Company)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* The workstation's 7 sequential top-level views (v3.0.0):
          1. Operator & Company (Mandatory OTP Gate) -> 2. Setup Guide -> 3. Pre-Check (OEM)
          -> 4. Device Scan -> 5. Erase & Verify -> 6. Physical Check (Optional) -> 7. Credit Ledger */}
      <nav className="screen-nav" aria-label="Workstation views">
        <div className="screen-nav-inner">
          <button
            type="button"
            className={`screen-nav-btn${screen === "operator" ? " is-active" : ""}`}
            aria-current={screen === "operator" ? "page" : undefined}
            title="Step 1 (Mandatory): Verify your customer company details and authorize the active bench technician for 12 hours via an OTP emailed strictly to your company's registered licence email."
            data-tip="Step 1: Company details & 12-hour technician shift OTP approval (unlocks Steps 3–6)."
            data-tip-pos="bottom"
            onClick={() => {
              setScreen("operator");
              void refreshOperatorSession();
            }}
          >
            <span className="nav-step-num">1</span>
            Operator &amp; Company
            {operatorAuthorized ? (
              <span className="nav-verified-check" aria-label="Shift authorized">✓</span>
            ) : (
              <span className="nav-required-dot" aria-label="Approval required">Required</span>
            )}
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "guide" ? " is-active" : ""}`}
            aria-current={screen === "guide" ? "page" : undefined}
            title="Step 2: Complete offline prerequisites manual (What/Where/How/Why), brand-by-brand OS playbooks (Android 8–16), and CYVRA Self-Learning AI Assistant."
            data-tip="Step 2: Setup instructions for every Android brand (OPPO, Samsung, Xiaomi, Vivo) + AI Troubleshooter."
            data-tip-pos="bottom"
            onClick={() => {
              setScreen("guide");
              void refreshIntelligenceStatus(activeSerialRef.current.trim() || connectedDevices[0]?.serial);
            }}
          >
            <span className="nav-step-num">2</span>
            Setup Guide
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "precheck" ? " is-active" : ""}${!operatorAuthorized ? " is-locked" : ""}`}
            aria-current={screen === "precheck" ? "page" : undefined}
            disabled={!operatorAuthorized}
            title={
              operatorAuthorized
                ? "Step 3: Verify up to 50 different Android phones & OS versions BEFORE scanning (FRP accounts, OEM toggles, cloned apps, and Device Owner readiness)."
                : "Locked: Authorize your active technician via Company Email OTP on Step 1 (Operator & Company) first."
            }
            data-tip={
              operatorAuthorized
                ? "Step 3: 50-device OEM pre-flight gate — verify FRP accounts & OEM toggles before scanning."
                : "Locked until Step 1 (Operator & Company) Company Email OTP approval is completed."
            }
            data-tip-pos="bottom"
            onClick={() => {
              if (!operatorAuthorized) {
                openScreen("precheck");
                return;
              }
              const target = activeSerialRef.current.trim() || connectedDevices[0]?.serial || "";
              if (target && slotOfSerial[target]) {
                setPrecheckSlotCode(slotLabelFor(slotOfSerial[target]));
                if (!prereqBySerial[target] && !prereqBusyBySerial[target]) {
                  void checkSanitizePrerequisites(target);
                }
              }
              setScreen("precheck");
            }}
          >
            <span className="nav-step-num">3</span>
            {!operatorAuthorized && <span className="nav-lock-icon" aria-hidden="true">🔒</span>}
            Pre-Check (OEM)
            {operatorAuthorized && preCheckBadgeCount > 0 && (
              <span className="nav-badge-count" aria-label={`${preCheckBadgeCount} device(s) need pre-check`}>
                {preCheckBadgeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "workflow" ? " is-active" : ""}${!operatorAuthorized ? " is-locked" : ""}`}
            aria-current={screen === "workflow" ? "page" : undefined}
            disabled={!operatorAuthorized}
            title={
              operatorAuthorized
                ? "Step 4: 50-slot parallel Hardware Diagnostics & Application Inventory workbench with one-click batch actions and PDF reports."
                : "Locked: Authorize your active technician via Company Email OTP on Step 1 (Operator & Company) first."
            }
            data-tip={
              operatorAuthorized
                ? "Step 4: Run parallel Hardware & App Scans across up to 50 phones and download signed PDFs."
                : "Locked until Step 1 (Operator & Company) Company Email OTP approval is completed."
            }
            data-tip-pos="bottom"
            onClick={() => openScreen("workflow")}
          >
            <span className="nav-step-num">4</span>
            {!operatorAuthorized && <span className="nav-lock-icon" aria-hidden="true">🔒</span>}
            Device Scan
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "sanitize" ? " is-active" : ""}${!operatorAuthorized ? " is-locked" : ""}`}
            aria-current={screen === "sanitize" ? "page" : undefined}
            disabled={!operatorAuthorized}
            title={
              operatorAuthorized
                ? "Step 5: Execute 100% zero-touch silent cryptographic erasure, monitor automatic post-reboot verification, and download Device Closure PDFs."
                : "Locked: Authorize your active technician via Company Email OTP on Step 1 (Operator & Company) first."
            }
            data-tip={
              operatorAuthorized
                ? "Step 5: Zero-touch silent wipe, automatic reboot verification, and sealed Device Closure PDF."
                : "Locked until Step 1 (Operator & Company) Company Email OTP approval is completed."
            }
            data-tip-pos="bottom"
            onClick={() => {
              if (!operatorAuthorized) {
                openScreen("sanitize");
                return;
              }
              const target = activeSerialRef.current.trim() || connectedDevices[0]?.serial || "";
              if (target && slotOfSerial[target]) {
                setSanitizeSlotIndex(slotOfSerial[target] - 1);
                if (!prereqBySerial[target] && !prereqBusyBySerial[target]) {
                  void checkSanitizePrerequisites(target);
                }
              }
              setScreen("sanitize");
            }}
          >
            <span className="nav-step-num">5</span>
            {!operatorAuthorized && <span className="nav-lock-icon" aria-hidden="true">🔒</span>}
            Erase &amp; Verify
            {operatorAuthorized && sanitizeBadgeCount > 0 && (
              <span className="nav-badge-count" aria-label={`${sanitizeBadgeCount} device(s) need attention`}>
                {sanitizeBadgeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "attestation" ? " is-active" : ""}${!operatorAuthorized ? " is-locked" : ""}`}
            aria-current={screen === "attestation" ? "page" : undefined}
            disabled={!operatorAuthorized}
            title={
              operatorAuthorized
                ? "Step 6 (Optional): Record 14-point technician physical inspection checks & defect notes, and download a standalone stamped OPERATOR ATTESTED PDF."
                : "Locked: Authorize your active technician via Company Email OTP on Step 1 (Operator & Company) first."
            }
            data-tip={
              operatorAuthorized
                ? "Step 6 (Optional): Physical grading checklist + standalone stamped Attestation PDF."
                : "Locked until Step 1 (Operator & Company) Company Email OTP approval is completed."
            }
            data-tip-pos="bottom"
            onClick={() => openScreen("attestation")}
          >
            <span className="nav-step-num">6</span>
            {!operatorAuthorized && <span className="nav-lock-icon" aria-hidden="true">🔒</span>}
            Physical Check
            <span className="nav-optional-tag">Optional</span>
          </button>

          <button
            type="button"
            className={`screen-nav-btn${screen === "ledger" ? " is-active" : ""}`}
            aria-current={screen === "ledger" ? "page" : undefined}
            title="Step 7: Inspect the tamper-evident hash-chained workstation scan credit & audit ledger."
            data-tip="Step 7: View every scan credit debit and hash-verified workstation audit record."
            data-tip-pos="bottom"
            onClick={() => openScreen("ledger")}
          >
            <span className="nav-step-num">7</span>
            Credit Ledger
          </button>
        </div>
      </nav>

      {screen === "operator" ? (
        <div className="workspace">
          <OperatorAuthScreen
            session={operatorSession}
            loading={operatorSessionLoading}
            busy={operatorAuthBusy}
            error={operatorAuthError}
            notice={operatorAuthNotice}
            challenge={operatorOtpChallenge}
            onRequestOtp={handleRequestOperatorOtp}
            onVerifyOtp={handleVerifyOperatorOtp}
            onEndShift={handleEndOperatorShift}
            onRefreshSession={refreshOperatorSession}
            onProceedToPreCheck={() => openScreen("precheck")}
            onOpenSetupGuide={() => {
              setScreen("guide");
              void refreshIntelligenceStatus(activeSerialRef.current.trim() || connectedDevices[0]?.serial);
            }}
          />
        </div>
      ) : screen === "guide" ? (
        <div className="workspace">
          <SetupGuideScreen
            connectedDevices={connectedDevices
              .filter((d) => d.state === "authorized")
              .map((d) => ({
                slotCode: slotOfSerial[d.serial] ? slotLabelFor(slotOfSerial[d.serial]) : "USB",
                serial: d.serial,
                label: [d.make, d.model].filter(Boolean).join(" ") || "Android Device",
                osLabel: prereqBySerial[d.serial]
                  ? `Android ${prereqBySerial[d.serial].androidVersion} · ${prereqBySerial[d.serial].oemSkin}`
                  : "Authorized ADB",
              }))}
            selectedSerial={activeSerialRef.current.trim() || connectedDevices[0]?.serial || null}
            intelligenceStatus={intelligenceStatus}
            syncBusy={fleetSyncBusy}
            syncNotice={fleetSyncNotice}
            aiBusy={aiBusy}
            aiDiagnosis={aiDiagnosis}
            remediationNotice={remediationNotice}
            operatorAuthorized={operatorAuthorized}
            onRefreshIntelligence={() =>
              void refreshIntelligenceStatus(activeSerialRef.current.trim() || connectedDevices[0]?.serial)
            }
            onSyncFleet={() => void handleSyncFleetPlaybooks()}
            onAskAi={(targetSerial, question, errSig) => void handleAskCyvraAi(targetSerial, question, errSig)}
            onExecuteSafeAction={(targetSerial, actionId) =>
              void handleExecuteSafeRemediation(targetSerial, actionId)
            }
            onGoToPreCheck={() => openScreen(operatorAuthorized ? "precheck" : "operator")}
          />
        </div>
      ) : screen === "precheck" ? (
        <div className="workspace">
          <OemVerificationScreen
            slots={preCheckSlots}
            selectedSlotCode={precheckSlotCode}
            operatorId={activeOperatorId}
            companyName={activeOperatorShift?.companyName}
            approvalRef={activeOperatorShift?.approvalRef}
            onSelectSlot={(slotCode, targetSerial) => {
              setPrecheckSlotCode(slotCode);
              if (targetSerial) {
                setSerial(targetSerial);
                setSerialFromHost(true);
                if (!prereqBySerial[targetSerial] && !prereqBusyBySerial[targetSerial]) {
                  void checkSanitizePrerequisites(targetSerial);
                }
              }
            }}
            verifyAllBusy={verifyAllOemBusy}
            onVerifyAllConnected={() => void handleVerifyAllConnectedOem()}
            onCheckPrerequisites={(targetSerial) => void checkSanitizePrerequisites(targetSerial)}
            onEnrollDeviceOwner={(targetSerial) => void handleProvisionDeviceOwner(targetSerial)}
            onOpenDeviceSettings={(targetSerial, target) =>
              void handleOpenDeviceSettings(target === "DEVELOPER_OPTIONS" ? "DEVELOPER" : "ACCOUNTS", targetSerial)
            }
            onToggleWatcher={(targetSerial) =>
              setLiveWatcherBySerial((prev) => ({ ...prev, [targetSerial]: !prev[targetSerial] }))
            }
            onAskAiForDevice={(targetSerial, errorHint) => {
              setSerial(targetSerial);
              setScreen("guide");
              void refreshIntelligenceStatus(targetSerial);
              void handleAskCyvraAi(
                targetSerial,
                errorHint
                  ? `Help resolve this prerequisite blocker: ${errorHint}`
                  : "Diagnose OEM readiness and explain exact next step for this device",
                errorHint,
              );
            }}
            onProceedToScan={() => openScreen("workflow")}
            onOpenSetupGuide={() => {
              setScreen("guide");
              void refreshIntelligenceStatus(activeSerialRef.current.trim() || connectedDevices[0]?.serial);
            }}
          />
        </div>
      ) : screen === "ledger" ? (
        <LedgerScreen
          loading={ledgerLoading}
          error={ledgerError}
          raw={ledger?.raw ?? null}
          verified={ledger?.verified ?? null}
          decodedCount={ledger?.entries.length ?? 0}
          onRefresh={() => void refreshLedger()}
        />
      ) : screen === "sanitize" ? (
        <SanitizationOemScreen
          slots={sanitizationSlots}
          selectedSlotIndex={sanitizeSlotIndex}
          onSelectSlot={setSanitizeSlotIndex}
          onBackToInspection={() => openScreen("workflow")}
          onOpenAttestation={(idx) => {
            setAttestationSlotIndex(idx);
            openScreen("attestation");
          }}
          onOpenReportsFolder={() => void handleOpenReportsFolder()}
          prereqBySerial={prereqBySerial}
          prereqBusyBySerial={prereqBusyBySerial}
          prereqNoticeBySerial={prereqNoticeBySerial}
          assistedResetBySerial={assistedResetBySerial}
          rebootWatchBySerial={rebootWatchBySerial}
          closureBySerial={closureBySerial}
          busyBySerial={Object.fromEntries(
            Object.entries(busyBySerial).filter((entry): entry is [string, string] => Boolean(entry[1])),
          )}
          liveWatcherBySerial={liveWatcherBySerial}
          lastBlockReasonsBySerial={lastBlockReasonsBySerial}
          lastExecStatusBySerial={lastExecStatusBySerial}
          onToggleLiveWatcher={(targetSerial) =>
            setLiveWatcherBySerial((prev) => ({ ...prev, [targetSerial]: !prev[targetSerial] }))
          }
          onCheckReadiness={async (targetSerial) => {
            await checkSanitizePrerequisites(targetSerial);
          }}
          onOpenSettings={(targetSerial, targetScreen) =>
            handleOpenDeviceSettings(targetScreen, targetSerial)
          }
          onProvisionDeviceOwner={(targetSerial) => handleProvisionDeviceOwner(targetSerial)}
          onExecuteZeroTouchSanitize={(targetSerial) => runConsolidatedSanitizeConfirm(targetSerial)}
          onRunLivePostResetVerify={(targetSerial) => runLivePostResetVerify(targetSerial, false)}
          onConfirmOobeClosure={(targetSerial) => runLivePostResetVerify(targetSerial, true)}
          onDownloadClosureReport={handleDownloadClosureReport}
          onAssistedReset={(targetSerial, mode) => handleAssistedReset(mode, targetSerial)}
        />
      ) : screen === "attestation" ? (
        <OperatorAttestationScreen
          slots={attestationSlots}
          selectedSlotIndex={attestationSlotIndex}
          onSelectSlot={setAttestationSlotIndex}
          activeOperatorId={activeOperatorId}
          companyName={activeOperatorShift?.companyName}
          facilityLocation={activeOperatorShift?.facilityLocation}
          approvalRef={activeOperatorShift?.approvalRef}
          onRecordAttestation={handleRecordAttestationFromScreen}
          onDownloadAttestationPdf={handleDownloadAttestationPdf}
          onOpenReportsFolder={() => void handleOpenReportsFolder()}
          onBackToInspection={() => openScreen("workflow")}
          checklistCatalogue={attestationCatalogue}
          checklistOutcomes={checklistOutcomes.length > 0 ? checklistOutcomes : DEFAULT_OUTCOMES}
          slotAnswers={slotChecklistAnswers}
          slotNotes={slotChecklistNotes}
          onUpdateAnswer={handleUpdateSlotAnswer}
          onUpdateNote={handleUpdateSlotNote}
          busy={
            busy === "RECORD_CHECKLIST" ||
            Object.values(busyBySerial).some((cmd) => cmd === "RECORD_CHECKLIST")
          }
          exportingPdf={Boolean(
            attestationSlots[attestationSlotIndex]?.serial &&
              exportingAttestationBySerial[attestationSlots[attestationSlotIndex].serial!],
          )}
          loadingChecklist={busy === "GET_CHECKLIST"}
          error={
            checklistRecorded?.status === "ERROR"
              ? envelopeReason(checklistRecorded, "Checklist recorded")
              : null
          }
        />
      ) : (
      <div className="workspace">
        <h1 className="page-title">
          Device Scan &amp; Application Inspection
          <HelpTip
            label="About Device Scan"
            heading="50-Slot Parallel Device Scan"
            explanation="Runs hardware diagnostics and full application inventory across up to 50 phones simultaneously, saving signed PDF reports to Downloads/CYVRA without reading personal photos, messages, or files."
          />
        </h1>

        <p className="workflow-note">
          Step 4 of 7 — Inspect up to 50 connected Android phones in parallel, generate tamper-evident hardware and application inventory PDFs, then move to <strong>Erase &amp; Verify</strong> (Step 5) for zero-touch sanitization.
        </p>

        {licensePresent === true && licenseScansRemaining !== null && licenseScansRemaining <= 0 && (
          <div className="band band-quota-empty" role="status">
            <div className="band-quota-copy">
              <strong>SCAN CREDITS EXHAUSTED (0 REMAINING)</strong>
              <span>
                Your workstation licence has 0 scan credits left. Existing reports can still be downloaded, and sanitization/attestation remain accessible, but new device scans require additional credits.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => {
                setActivationMessage(null);
                setShowActivationModal(true);
              }}
            >
              Enter New Licence Key
            </button>
          </div>
        )}

        {bridgeError && (
          <div className="band band-bridge">
            <strong>BRIDGE FAILURE</strong>
            <span>
              The workstation hit a technical problem and could not finish. Nothing was changed
              on the phone. If it keeps happening, send the newest file from the logs folder
              beside this workstation&apos;s reports (see docs/SUPPORT_LOGS.md) to your engineer.
            </span>
          </div>
        )}

        {/* ---- Connected-device table: the workstation's centerpiece ----- */}
        <section className="device-grid" aria-labelledby="device-grid-title">
          <div className="device-grid-head">
            <div className="device-grid-titles">
              <h2 id="device-grid-title" className="section-label">
                Connected phones
              </h2>
              <p className="hint">
                Everything below is what the inspection engine actually reports. A value the
                engine could not read is shown as &quot;Not reported&quot;.
              </p>
            </div>
          </div>

          {/* ---- A. Connected Devices summary: every figure computed ----- */}
          {/* One region, not two. The two phone counters used to sit in the
              header as 64px circles while the eight metrics sat below as
              rectangles, so the row read as a header afterthought rather than
              a summary. They are the same kind of fact - a count of what the
              Host currently reports - so they are now the same shape, on the
              same baseline, in the same centred row, with the same type. */}
          <div className="summary-strip" aria-live="polite">
            <span
              className="summary-tile is-sensed"
              title="How many phones this workstation can see over USB/ADB."
            >
              <strong>{connectedPhoneCount}</strong>
              <span>Sensed</span>
            </span>
            <span
              className="summary-tile is-authorized"
              title="How many of those phones have allowed this workstation to inspect them."
            >
              <strong>
                {connectedDevices.filter((device) => device.state === "authorized").length}
              </strong>
              <span>Authorized</span>
            </span>

            <span className="summary-sep" aria-hidden="true" />

            <span className="summary-tile is-total">
              <strong>{DEVICE_SLOT_CAPACITY}</strong>
              <span>Total Slots</span>
            </span>
            <span className="summary-tile is-connected">
              <strong>{connectedSlotCount}</strong>
              <span>Connected</span>
            </span>
            <span className="summary-tile is-empty">
              <strong>{emptySlotCount}</strong>
              <span>Empty Slots</span>
            </span>
            <span className="summary-tile is-disconnected">
              <strong>{disconnectedSlotCount}</strong>
              <span>Disconnected</span>
            </span>
            <span className="summary-tile is-scanning">
              <strong>{scanningSlotCount}</strong>
              <span>Scanning</span>
            </span>
            <span className="summary-tile is-completed">
              <strong>{completedSlotCount}</strong>
              <span>Completed</span>
            </span>
            <span className="summary-tile is-pending">
              <strong>{pendingSlotCount}</strong>
              <span>Pending</span>
            </span>
            <span className="summary-tile is-blocked">
              <strong>{blockedSlotCount}</strong>
              <span>Blocked</span>
            </span>
          </div>

          {/* ---- C. Dashboard toolbar ---------------------------------- */}
          <div className="dash-toolbar">
            <label className="toolbar-field">
              <span className="toolbar-label">Search</span>
              <input
                type="search"
                className="toolbar-input"
                placeholder="CYVRA ID or model"
                value={slotQuery}
                onChange={(event) => setSlotQuery(event.target.value)}
                aria-label="Search by CYVRA device ID or model"
              />
            </label>

            <label className="toolbar-field">
              <span className="toolbar-label">Status</span>
              <select
                className="toolbar-select"
                value={slotStatusFilter}
                onChange={(event) => setSlotStatusFilter(event.target.value)}
                aria-label="Filter slots by overall status"
              >
                <option value="all">All statuses</option>
                <option value="Completed">Completed</option>
                <option value="Scanning">Scanning</option>
                <option value="In progress">In progress</option>
                <option value="Pending">Pending</option>
                <option value="Partial">Partial</option>
                <option value="Blocked">Blocked</option>
                <option value="Failed">Failed</option>
                <option value="Disconnected">Disconnected</option>
                <option value="Empty">Empty</option>
              </select>
            </label>

            <button
              type="button"
              className="btn btn-secondary btn-compact"
              disabled={devicesLoading}
              aria-label="Refresh connected devices"
              title={
                devicesLoading
                  ? "The workstation is listing phones."
                  : "Ask the inspection engine for the current phone list and re-check the connection."
              }
              onClick={() => {
                // The removed "Check connection" button owned GET_DEVICE_STATE.
                // Its check is preserved here rather than dropped: Refresh now
                // re-issues both queries, so the workstation check and the
                // phone list are re-run from the one control this view keeps.
                void refreshDeviceState();
                void refreshDevices(true);
              }}
            >
              {devicesLoading ? "Refreshing…" : "Refresh"}
            </button>

            {(slotQuery !== "" || slotStatusFilter !== "all") && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-label="Clear search and status filter"
                onClick={() => {
                  setSlotQuery("");
                  setSlotStatusFilter("all");
                }}
              >
                Clear
              </button>
            )}

            <div className="parallel-rack-bar" aria-label="Parallel multi-device batch actions">
              <button
                type="button"
                className="btn btn-action-hw btn-compact"
                disabled={parallelEligibleForScan.length === 0}
                title="Launch Hardware Scan simultaneously across every authorized phone that has not been scanned yet."
                data-tip="Scans hardware, battery, storage, sensors, and security posture on all connected phones in parallel."
                onClick={runParallelScanAll}
              >
                Scan All ({parallelEligibleForScan.length})
              </button>
              <button
                type="button"
                className="btn btn-action-app btn-compact"
                disabled={parallelEligibleForApps.length === 0}
                title="Load full Application Inventory simultaneously across all scanned phones."
                data-tip="Lists all system and user apps across every scanned phone in parallel and saves App Scan PDFs."
                onClick={runParallelAppsAll}
              >
                App Scan All ({parallelEligibleForApps.length})
              </button>
              <button
                type="button"
                className="btn btn-action-sanitize btn-compact"
                disabled={parallelEligibleForSanitize.length === 0}
                title="Execute Zero-Touch Verified Sanitization simultaneously across every device that completed both scans."
                data-tip="Starts zero-touch silent wipe in parallel on all scanned phones (preserves session if FRP lock remains)."
                onClick={runParallelSanitizeAll}
              >
                Sanitize Ready ({parallelEligibleForSanitize.length})
              </button>
              <button
                type="button"
                className="btn btn-action-download btn-compact"
                disabled={parallelEligibleForDownload.length === 0}
                title="Export all signed PDF diagnostic reports simultaneously into Downloads/CYVRA."
                data-tip="Downloads hardware, app, and closure PDF reports for all scanned slots in one click."
                onClick={runParallelDownloadAll}
              >
                Download All ({parallelEligibleForDownload.length})
              </button>
            </div>

            <span className="toolbar-spacer" />

            <span className="toolbar-updated">
              Last updated:{" "}
              <strong>{lastRefreshAt ?? "not yet refreshed"}</strong>
            </span>
          </div>

          <div className="grid-region" aria-live="polite">
            {devicesLoading && connectedDevices.length === 0 ? (
              <div className="monitor-split is-loading">
                {[0, 1].map((placeholder) => (
                  <div key={placeholder} className="monitor-panel">
                    <table className="monitor-grid is-loading">
                      <caption className="visually-hidden">Loading connected phones</caption>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col" className="col-pop">
                            <span className="visually-hidden">Slot populated</span>
                          </th>
                          <th scope="col" className="col-id">
                            CYVRA ID
                          </th>
                          {STAGE_SEGMENTS.map((segment) => (
                            <th
                              key={segment.key}
                              scope="col"
                              className={`col-stage hue-${segment.hue}`}
                              aria-label={segment.label}
                            >
                              {segment.head}
                            </th>
                          ))}
                          <th scope="col" className="col-report">
                            Report
                          </th>
                          <th scope="col" className="col-overall">
                            Status
                          </th>
                          <th scope="col" className="col-actions">
                            <span className="visually-hidden">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {[0, 1, 2].map((placeholder) => (
                          <tr key={placeholder} className="is-skeleton">
                            <td colSpan={10}>
                              <span className="skeleton-bar" aria-hidden="true" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            ) : devicesError !== null ? (
              <div className="band band-error">
                <strong>COULD NOT LIST PHONES</strong>
                <span>{devicesError}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label="Retry listing connected phones"
                  onClick={() => void refreshDevices(true)}
                >
                  Retry
                </button>
              </div>
            ) : adbAvailable === false ? (
              <div className="band band-note">
                <strong>PHONE LIST UNAVAILABLE</strong>
                <span>
                  The inspection engine cannot list phones right now. Check that the workstation
                  is fully installed, then try again.
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label="Retry listing connected phones"
                  onClick={() => void refreshDevices(true)}
                >
                  Retry
                </button>
              </div>
            ) : filteredSlots.length === 0 ? (
              <div className="grid-empty">
                <p>
                  {deviceSlotsView.length === connectedSlotCount && connectedSlotCount === 0
                    ? "No phone is connected to this workstation right now."
                    : "No slot matches the current search or status filter."}
                </p>
                {connectedSlotCount === 0 ? (
                  <ul className="list-plain">
                    <li>Connect the data cable to this laptop.</li>
                    <li>Enable USB debugging on the phone (Developer options).</li>
                    <li>Tap ALLOW on the phone when it asks to trust this computer.</li>
                  </ul>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Clear search and status filter"
                    onClick={() => {
                      setSlotQuery("");
                      setSlotStatusFilter("all");
                    }}
                  >
                    Clear filter
                  </button>
                )}
              </div>
            ) : (
              <div className="monitor-split">
                <div className="monitor-panel">
                  {renderSlotTable(
                    filteredSlots.filter((slot) => slot.slotNumber <= 25),
                    "Device slots 1 to 25",
                  )}
                </div>
                <div className="monitor-panel">
                  {renderSlotTable(
                    filteredSlots.filter((slot) => slot.slotNumber > 25),
                    "Device slots 26 to 50",
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ---- D. Legend: every symbol explained in words -------------- */}
          <footer className="monitor-legend">
            <span className="legend-title">Workflow states</span>
            {(
              [
                ["pending", "Pending"],
                ["in-progress", "In progress"],
                ["completed", "Completed"],
                ["partial", "Partial"],
                ["blocked", "Blocked"],
                ["failed", "Failed"],
              ] as const
            ).map(([tone, word]) => (
              <span key={tone} className={`legend-item is-${tone}`}>
                <span className="stage-glyph" aria-hidden="true">
                  {STAGE_TONE_GLYPH[tone]}
                </span>
                <span>{word}</span>
              </span>
            ))}

            <span className="legend-divider" aria-hidden="true" />

            <span className="legend-item">
              <span className="pop-dot is-connected" aria-hidden="true" />
              <span>Slot populated</span>
            </span>
            <span className="legend-item">
              <span className="pop-dot is-empty" aria-hidden="true" />
              <span>Slot empty</span>
            </span>
            <span className="legend-item">
              <span className="pop-dot is-disconnected" aria-hidden="true" />
              <span>Disconnected</span>
            </span>

            <span className="legend-divider" aria-hidden="true" />

            <span className="legend-stages">
              Connect <span className="hue-swatch hue-blue" aria-hidden="true" /> · Scan{" "}
              <span className="hue-swatch hue-orange" aria-hidden="true" /> · Applications{" "}
              <span className="hue-swatch hue-purple" aria-hidden="true" /> · Sanitize{" "}
              <span className="hue-swatch hue-teal" aria-hidden="true" /> · Verify{" "}
              <span className="hue-swatch hue-indigo" aria-hidden="true" /> · Download{" "}
              <span className="hue-swatch hue-green" aria-hidden="true" />
            </span>

            <span className="toolbar-spacer" />
            <span className="legend-updated">
              Last inventory refresh: <strong>{lastRefreshAt ?? "not yet refreshed"}</strong>
            </span>
          </footer>
        </section>

        {/* Compact diagnostic & report detail tabs for the selected slot.
            Sanitization & Multi-OEM Readiness and Operator Physical Attestation each
            have their own dedicated top-level pages so Inspection stays focused on the
            50-slot parallel rack without single-device clutter. */}
        <nav className="stage-tabs" aria-label="Workflow stages">
          {STEPS.filter(
            (step) =>
              step.key !== "connect" && step.key !== "sanitize" && step.key !== "checklist",
          ).map((step) => {
            const state = nodeStates[step.key];
            const slug = stateSlug[state];
            const reason = stepLock[step.key];
            const isActive = step.key === activeStep;
            const spinning = stageInFlight(step.key);

            return (
              <button
                key={step.key}
                type="button"
                className={`stage-tab is-${slug}${isActive ? " is-active" : ""}`}
                aria-current={isActive ? "step" : undefined}
                aria-label={
                  reason
                    ? `Step ${step.index}: ${step.label}. ${state}. ${reason}`
                    : `Step ${step.index}: ${step.label}. ${state}`
                }
                title={reason ?? `${step.label}: ${state}`}
                onClick={() => setActiveStep(step.key)}
              >
                <span className="stage-tab-index" aria-hidden="true">
                  {spinning ? (
                    <img className="node-spin" src={cyvoriqLogo} alt="" />
                  ) : (
                    step.index
                  )}
                </span>
                <span className="stage-tab-label">{step.label}</span>
                <span className={`stage-tab-state is-${slug}`}>{state}</span>
              </button>
            );
          })}
        </nav>

        <section className="wizard-card">
          <div className="step-head">
            <span className="step-index">{activeMeta.index}</span>
            <div className="step-titles">
              <h2>{activeMeta.heading}</h2>
              <span className="step-kicker">
                Step {activeMeta.index} of {STEPS.length}
                {serial.trim() && (
                  <>
                    {" · "}
                    <strong className="wizard-target-slot">
                      Target: {activeSlotLabel}
                      {(() => {
                        const d = connectedDevices.find((dev) => dev.serial === serial.trim());
                        const name = [d?.make, d?.model].filter(Boolean).join(" ");
                        return name ? ` (${name})` : "";
                      })()}
                    </strong>
                  </>
                )}
              </span>
            </div>
            <span className={`step-state is-${stateSlug[nodeStates[activeStep]]}`}>
              {nodeStates[activeStep]}
            </span>
          </div>

          <div className="step-body">
            {activeLock && (
              <Notice tone="gate" label="Stage locked">
                {activeLock}
              </Notice>
            )}

            {/* Plain-language stage copy: static text, never a result.
                Hidden on the Scan step: that step is a single action and the
                three explanation cards pushed the actual control off-screen. */}
            {activeStep !== "scan" && (
              <div className="step-copy">
                <div className="copy-block">
                  <h3>Purpose</h3>
                  <p>{activeMeta.purpose}</p>
                </div>
                <div className="copy-block">
                  <h3>What to do now</h3>
                  <p>{activeMeta.now}</p>
                </div>
                <div className="copy-block">
                  <h3>What happens next</h3>
                  <p>{activeMeta.next}</p>
                </div>
              </div>
            )}

            {/* Step 1 - the "Workstation and phone connection" panel - is
                deliberately not rendered. Its checks are untouched: GET_PREFLIGHT
                and GET_DEVICE_STATE still run on mount, they still feed
                `connectPassed`, `stepLock` and the stage gates below, and the
                toolbar Refresh still re-issues GET_DEVICE_STATE. What is gone is
                only the second copy of that fact on screen - every phone's
                connection state is already carried per-row by the dashboard. */}

            {/* ---- Step 2 ------------------------------------------------ */}
            {activeStep === "scan" && (
              <>
                <div className="field-row">
                  <label className="field">
                    <span>Phone to scan</span>
                    <input
                      value={serial}
                      onChange={(event) => {
                        setSerial(event.target.value);
                        setSerialFromHost(false);
                      }}
                      placeholder="No phone reported yet"
                      aria-describedby="serial-provenance"
                    />
                    <SerialProvenance
                      id="serial-provenance"
                      fromHost={serialFromHost}
                      value={serial}
                    />
                  </label>

                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!hostConnected || !serial.trim() || activeDeviceBusy !== null}
                  title={lockScan ?? undefined}
                  aria-label={activeDeviceBusy === "RUN_SCAN" ? "Scanning..." : activeMeta.primary}
                  onClick={() => void runScan()}
                >
                  {activeDeviceBusy === "RUN_SCAN" ? "Scanning..." : activeMeta.primary}
                </button>

                {hostConnected && !serial.trim() && (
                  <p className="hint">
                    No phone is reported yet - connect the phone, then check the connection.
                    This screen will not invent a serial.
                  </p>
                )}

                <Outcome envelope={scan} />

                {scanPayload && (
                  <div className="kv-grid">
                    <div className="kv">
                      <span className="card-label">Report ID</span>
                      <strong>
                        <Value value={readString(scanPayload, "reportId")} />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Session</span>
                      <strong>
                        <Value value={readString(scanPayload, "sessionUuid")} />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Scans remaining</span>
                      <strong>
                        <Value value={String(readCount(scanPayload, "scansRemaining") ?? "")} />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Inventory</span>
                      <strong>
                        {readBoolean(scanPayload, "inventoryAvailable")
                          ? "Available"
                          : "Not available"}{" "}
                        | <Value value={readString(scanPayload, "enumerationCompleteness")} />
                      </strong>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* ---- Step 3 ------------------------------------------------ */}
            {activeStep === "inventory" && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!scanOk || activeDeviceBusy !== null}
                  title={lockLoad ?? undefined}
                  aria-label={
                    activeDeviceBusy === "GET_APPLICATION_INVENTORY"
                      ? "Loading..."
                      : activeMeta.primary
                  }
                  onClick={() => void loadInventory()}
                >
                  {activeDeviceBusy === "GET_APPLICATION_INVENTORY" ? "Loading..." : activeMeta.primary}
                </button>

                <Outcome envelope={inventory} />

                {inventoryPayload && (
                  <>
                    <div className="kv-grid">
                      <div className="kv">
                        <span className="card-label">Total applications</span>
                        <strong>
                          <Value
                            value={String(readCount(inventoryPayload, "totalApplications") ?? "")}
                          />
                        </strong>
                      </div>
                      <div className="kv">
                        <span className="card-label">Enumeration completeness</span>
                        <strong>
                          <Value value={readString(inventoryPayload, "enumerationCompleteness")} />
                        </strong>
                      </div>
                      <div className="kv">
                        <span className="card-label">S1 evidence</span>
                        <strong>
                          {readBoolean(inventoryPayload, "s1EvidencePresent")
                            ? "Present"
                            : "Absent"}{" "}
                          |{" "}
                          <Value value={readString(inventoryPayload, "s1EnumerationCompleteness")} />
                        </strong>
                      </div>
                      <div className="kv">
                        <span className="card-label">S2 evidence</span>
                        <strong>
                          {readBoolean(inventoryPayload, "s2EvidencePresent")
                            ? "Present"
                            : "Absent"}{" "}
                          |{" "}
                          <Value value={readString(inventoryPayload, "s2EnumerationCompleteness")} />
                        </strong>
                      </div>
                    </div>

                    <h3 className="subhead">Classification</h3>
                    <div className="count-grid">
                      {(
                        [
                          ["preinstalledSystemCount", "Preinstalled system"],
                          ["updatedSystemCount", "Updated system"],
                          ["userThirdPartyCount", "User third-party"],
                          ["unknownClassificationCount", "Unknown classification"],
                          ["enabledCount", "Enabled"],
                          ["disabledCount", "Disabled"],
                          ["defaultEnabledCount", "Default enabled"],
                          ["unknownEnabledStateCount", "Unknown enabled state"],
                        ] as const
                      ).map(([key, label]) => (
                        <div className="count" key={key}>
                          <span>{label}</span>
                          <strong>{readCount(inventoryPayload, key) ?? 0}</strong>
                        </div>
                      ))}
                    </div>

                    <h3 className="subhead">Provenance &amp; reconciliation</h3>
                    <div className="count-grid">
                      {(
                        [
                          ["s1OnlyCount", "S1 only"],
                          ["s2OnlyCount", "S2 only"],
                          ["bothCount", "In both"],
                          ["s1ProvenanceCount", "S1 provenance"],
                          ["s2ProvenanceCount", "S2 provenance"],
                          ["conflictCount", "Conflicts"],
                        ] as const
                      ).map(([key, label]) => (
                        <div className="count" key={key}>
                          <span>{label}</span>
                          <strong>{readCount(inventoryPayload, key) ?? 0}</strong>
                        </div>
                      ))}
                    </div>

                    <h3 className="subhead">
                      Conflict notes ({readList(inventoryPayload, "conflicts").length})
                    </h3>
                    <ListBlock
                      values={readList(inventoryPayload, "conflicts")}
                      empty="No conflicts reported."
                    />

                    <h3 className="subhead">Limitations</h3>
                    <ListBlock
                      values={readList(inventoryPayload, "limitations")}
                      empty="No limitations reported."
                    />

                    <div className="band band-note">
                      <strong>RAW UID WITHHELD</strong>
                      <span>
                        {readBoolean(inventoryPayload, "rawUidWithheld")
                          ? "The Host withholds raw application UIDs from this report by design. Only platform flags are used for classification."
                          : "The Host did not report rawUidWithheld on this response."}
                      </span>
                    </div>
                  </>
                )}
              </>
            )}

            {/* Step 4 (Sanitization & Multi-OEM) and Step 5 (Operator Attestation) now live
                in dedicated top-level pages with explicit 50-slot binding so Inspection stays clean. */}

            {/* ---- Step 6 ------------------------------------------------ */}
            {activeStep === "export" && (
              <>
                <div className="report-actions-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!scanOk || activeDeviceBusy !== null}
                    title={lockDownload ?? undefined}
                    aria-label={activeDeviceBusy === "EXPORT_REPORT" ? "Writing..." : activeMeta.primary}
                    onClick={() => void runExport()}
                  >
                    {activeDeviceBusy === "EXPORT_REPORT" ? "Writing..." : activeMeta.primary}
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary btn-open-folder"
                    title="Open the reports directory on this computer where PDF reports and data files are saved"
                    aria-label="Open Reports Folder"
                    onClick={() => void handleOpenReportsFolder()}
                  >
                    Open Reports Folder
                  </button>
                </div>

                <div className="reports-folder-path-box">
                  <span className="card-label">Reports Output Directory</span>
                  <code className="path">{reportsDirectory || "%USERPROFILE%\\Downloads\\CYVRA"}</code>
                </div>

                {openFolderError && (
                  <p className="field-error" role="alert">
                    Could not open reports directory: {openFolderError}
                  </p>
                )}

                <Outcome envelope={exported} />

                {exported && (
                  <div className="kv-grid">
                    {(pdfPath || hwPdfPath || appPdfPath) && (
                      <div className="kv">
                        <span className="card-label">PDF Report File</span>
                        <strong className="path">
                          <Value value={pdfPath ?? hwPdfPath ?? appPdfPath} fallback="Not returned" />
                        </strong>
                      </div>
                    )}
                    <div className="kv">
                      <span className="card-label">Structured Evidence (JSON)</span>
                      <strong className="path">
                        <Value value={reportJsonPath} fallback="Not returned" />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Audit Summary (Markdown)</span>
                      <strong className="path">
                        <Value value={reportMarkdownPath} fallback="Not returned" />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Integrity Manifest</span>
                      <strong className="path">
                        <Value value={manifestPath} fallback="Not returned" />
                      </strong>
                    </div>
                  </div>
                )}

                {exported && !reportJsonPath && (
                  <p className="hint">
                    The workstation did not report any file locations on this response - read the
                    message above, then try the download again.
                  </p>
                )}

                {/*
                  Finalisation. The download above writes the scan report; the final
                  controlled report only exists once it has been normalised, authorised
                  by a named operator and sealed - which is this control.
                */}
                <div className="field-row">
                  <label className="field">
                    <span>Operator ID (required to finalise and seal)</span>
                    <input
                      value={operatorId || activeOperatorId}
                      onChange={(event) => setOperatorId(event.target.value)}
                      placeholder="Name or ID of the authorising operator (e.g. TECH-44)"
                    />
                    <small>
                      Required by FINALISE_REPORT before the workstation will normalise, sign and seal the final report.
                      {activeOperatorId && ` Active bench technician: ${activeOperatorId}.`}
                    </small>
                  </label>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!scanOk || activeDeviceBusy !== null || (operatorId.trim() === "" && activeOperatorId.trim() === "")}
                  title={
                    operatorId.trim() === "" && activeOperatorId.trim() === ""
                      ? "Name the operator authorising this report before it can be sealed."
                      : lockDownload ?? undefined
                  }
                  aria-label={
                    activeDeviceBusy === "FINALISE_REPORT" ? "Sealing..." : "Finalise and seal the report"
                  }
                  onClick={() => void runFinalise()}
                >
                  {activeDeviceBusy === "FINALISE_REPORT" ? "Sealing..." : "Finalise and seal the report"}
                </button>

                <Outcome envelope={finalised} />

                {finalised?.status === "OK" && (
                  <div className="kv-grid">
                    <div className="kv">
                      <span className="card-label">SHA-256 Seal Digest</span>
                      <strong className="path">
                        <Value value={sealDigest} fallback="Not returned" />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Final Controlled Report</span>
                      <strong className="path">
                        <Value value={finalReportPath} fallback="Not returned" />
                      </strong>
                    </div>
                    <div className="kv">
                      <span className="card-label">Evidence Archive (ZIP)</span>
                      <strong className="path">
                        <Value value={finalZipPath} fallback="Not returned" />
                      </strong>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        <section className="help-card" aria-label="Help">
          <div className="help-head">
            <h2>Help</h2>
          </div>

          <div className="help-body">
            <ul className="help-list">
              <li>
                The workflow has six stages: Step 1 (Connect) is tracked live per slot in the
                Connected Phones table above; Step 2 (Scan) requires a connected Host and phone
                serial; Steps 3 (Applications), 4 (Sanitize) and 6 (Download) unlock once a scan
                succeeds; and Step 5 (Verify) is always open to review the 14 checks (recording
                requires a completed scan).
              </li>
              <li>Only the connected phone is inspected. This laptop is never scanned and never wiped.</li>
              <li>
                Nothing personal is copied off the phone - the workstation reads the device details
                and the list of installed applications, and nothing else.
              </li>
              <li>
                Silent cryptographic/Device Owner sanitization requires 0 active user accounts and Device Owner enrollment; Universal Assisted Platform Reset works immediately across all Android OEMs, followed by Setup Wizard (OOBE) verification.
              </li>
              <li>
                If a button will not run, hover it to see why. The reason on the button is the same
                rule the workstation is enforcing.
              </li>
            </ul>
          </div>
        </section>
      </div>
      )}

      {/* One line, one purpose: which build is this workstation running. */}
      <footer className="app-footer">
        <span>
          v{appVersion ?? "unknown"} - build {BUILD_COMMIT} - protocol v
          {host?.protocolVersion ?? "1"} - (C) CYVORIQ Solutions
        </span>
      </footer>
    </main>
  );
}

export default App;
