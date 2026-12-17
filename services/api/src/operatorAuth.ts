import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import {
  companyProfiles,
  mobileSerials,
  operatorOtpChallenges,
  operatorShiftApprovals,
} from "@cyvra/database/schema";
import { generateOtpCode, sha256Hex, timingSafeEqualHex } from "./crypto";
import type { Database } from "./db";
import { sendOperatorApprovalOtpEmail } from "./email";
import type { Env } from "./env";

type Variables = { db: Database };

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTP_ATTEMPTS = 5;
export const SHIFT_VALIDITY_HOURS = 12;
const SHIFT_TTL_MS = SHIFT_VALIDITY_HOURS * 60 * 60 * 1000;

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 1) return "***@***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function resolveBoundSerial(
  db: Database,
  deviceToken: string | undefined,
): Promise<{ ok: true; serial: typeof mobileSerials.$inferSelect } | { ok: false; status: 401 | 403; error: string }> {
  const token = (deviceToken ?? "").trim();
  if (!token) {
    return { ok: false, status: 401, error: "Workstation activation token is required." };
  }
  const tokenHash = await sha256Hex(token);
  const [serial] = await db
    .select()
    .from(mobileSerials)
    .where(eq(mobileSerials.deviceTokenHash, tokenHash))
    .limit(1);

  if (!serial) {
    return { ok: false, status: 401, error: "Unrecognized workstation licence token. Re-activate CYVRA Mobile." };
  }
  if (serial.status !== "ACTIVE" && serial.status !== "ISSUED") {
    return { ok: false, status: 403, error: `Company licence is ${serial.status} and cannot authorize operator shifts.` };
  }
  return { ok: true, serial };
}

function buildDefaultLocation(serial: typeof mobileSerials.$inferSelect): string {
  return [serial.addressLine1, serial.addressLine2, serial.state, serial.pincode]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

export const operatorAuthRoutes = new Hono<{ Bindings: Env; Variables: Variables }>();

/**
 * POST /v1/operator/profile
 * Loads the customer company's saved profile (auto-seeded from `mobile_serials`),
 * masked registered company email, and any currently valid 12-hour shift approval.
 */
operatorAuthRoutes.post("/operator/profile", async (c) => {
  const db = c.get("db");
  const body = (await c.req.json().catch(() => ({}))) as { deviceToken?: string };
  const token = c.req.header("X-CYVRA-Device-Token") ?? body.deviceToken;
  const resolved = await resolveBoundSerial(db, token);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const serial = resolved.serial;
  const [profile] = await db
    .select()
    .from(companyProfiles)
    .where(eq(companyProfiles.serialId, serial.id))
    .limit(1);

  const [latestShift] = await db
    .select()
    .from(operatorShiftApprovals)
    .where(
      and(
        eq(operatorShiftApprovals.serialId, serial.id),
        isNull(operatorShiftApprovals.revokedAt),
      ),
    )
    .orderBy(desc(operatorShiftApprovals.approvedAt))
    .limit(1);

  const nowMs = Date.now();
  const activeShift =
    latestShift && latestShift.expiresAt.getTime() > nowMs
      ? {
          approvalRef: latestShift.approvalRef,
          companyName: latestShift.companyName,
          facilityLocation: latestShift.facilityLocation,
          branchCode: latestShift.branchCode ?? "",
          registrationId: latestShift.registrationId ?? "",
          technicianName: latestShift.technicianName,
          employeeId: latestShift.employeeId,
          role: latestShift.role,
          shiftBatchRef: latestShift.shiftBatchRef ?? "",
          registeredEmailMasked: maskEmailAddress(latestShift.registeredEmail),
          approvedAtUtc: latestShift.approvedAt.toISOString(),
          expiresAtUtc: latestShift.expiresAt.toISOString(),
        }
      : null;

  return c.json({
    registeredEmailMasked: maskEmailAddress(serial.customerEmail),
    shiftValidityHours: SHIFT_VALIDITY_HOURS,
    companyProfile: {
      companyName: profile?.companyName ?? serial.companyName ?? "",
      facilityLocation: profile?.facilityLocation ?? buildDefaultLocation(serial),
      branchCode: profile?.branchCode ?? "",
      registrationId: profile?.registrationId ?? "",
    },
    activeShift,
  });
});

/**
 * POST /v1/operator/request-otp
 * Generates a 6-digit approval OTP and sends it STRICTLY to the customer company's
 * registered licence email (`mobile_serials.customer_email`) via Resend.
 * Never allows client-supplied email overrides.
 */
operatorAuthRoutes.post("/operator/request-otp", async (c) => {
  const db = c.get("db");
  const body = (await c.req.json().catch(() => ({}))) as {
    deviceToken?: string;
    companyName?: string;
    facilityLocation?: string;
    branchCode?: string;
    registrationId?: string;
    technicianName?: string;
    employeeId?: string;
    role?: string;
    shiftBatchRef?: string;
  };
  const token = c.req.header("X-CYVRA-Device-Token") ?? body.deviceToken;
  const resolved = await resolveBoundSerial(db, token);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const serial = resolved.serial;
  const companyName = (body.companyName ?? "").trim();
  const facilityLocation = (body.facilityLocation ?? "").trim();
  const branchCode = (body.branchCode ?? "").trim() || null;
  const registrationId = (body.registrationId ?? "").trim() || null;
  const technicianName = (body.technicianName ?? "").trim();
  const employeeId = (body.employeeId ?? "").trim();
  const role = (body.role ?? "").trim() || "Mobile QA & Sanitization Technician";
  const shiftBatchRef = (body.shiftBatchRef ?? "").trim() || null;

  if (!companyName || companyName.length < 2) {
    return c.json({ error: "Company legal name is required for report attribution." }, 400);
  }
  if (!facilityLocation || facilityLocation.length < 2) {
    return c.json({ error: "Facility / site location is required for audit attribution." }, 400);
  }
  if (!technicianName || technicianName.length < 2) {
    return c.json({ error: "Technician full name is required." }, 400);
  }
  if (!employeeId || employeeId.length < 2) {
    return c.json({ error: "Employee / Operator ID is required." }, 400);
  }

  // Authoritative destination: customer company's registered licence email from Neon DB
  const customerEmail = serial.customerEmail.trim();
  const code = generateOtpCode();
  const codeHash = await sha256Hex(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  const [challenge] = await db
    .insert(operatorOtpChallenges)
    .values({
      serialId: serial.id,
      registeredEmail: customerEmail,
      companyName: companyName.slice(0, 120),
      facilityLocation: facilityLocation.slice(0, 160),
      branchCode: branchCode?.slice(0, 48) ?? null,
      registrationId: registrationId?.slice(0, 64) ?? null,
      technicianName: technicianName.slice(0, 80),
      employeeId: employeeId.slice(0, 48),
      role: role.slice(0, 80),
      shiftBatchRef: shiftBatchRef?.slice(0, 64) ?? null,
      codeHash,
      expiresAt,
    })
    .returning({ id: operatorOtpChallenges.id });

  const mailResult = await sendOperatorApprovalOtpEmail(c.env, {
    customerEmail,
    code,
    challengeId: challenge.id,
    companyName,
    facilityLocation,
    branchCode,
    technicianName,
    employeeId,
    role,
    shiftHours: SHIFT_VALIDITY_HOURS,
  });

  if (!mailResult.sent && c.env.API_ENV === "production") {
    return c.json(
      { error: `Could not email approval OTP to registered company address: ${mailResult.error ?? "email delivery failed"}` },
      502,
    );
  }

  const masked = maskEmailAddress(customerEmail);
  return c.json({
    challengeId: challenge.id,
    registeredEmailMasked: masked,
    expiresAtUtc: expiresAt.toISOString(),
    delivery: mailResult.sent ? "email" : "preview-fallback",
    // Strictly undefined in production (`API_ENV === "production"`):
    devCode: mailResult.devCode,
    message: mailResult.sent
      ? `Approval OTP sent to your company's registered email (${masked}). Enter the 6-digit code to authorize this 12-hour shift.`
      : `Preview mode (non-production): email delivery bypassed (${mailResult.error ?? "preview"}). Use the displayed preview code to verify.`,
  });
});

/**
 * POST /v1/operator/verify-otp
 * Verifies the 6-digit company approval code, persists the company profile,
 * records an immutable 12-hour shift approval in Neon DB, and returns the
 * verified Shift Authorization object stamped onto all reports.
 */
operatorAuthRoutes.post("/operator/verify-otp", async (c) => {
  const db = c.get("db");
  const body = (await c.req.json().catch(() => ({}))) as {
    deviceToken?: string;
    challengeId?: string;
    code?: string;
  };
  const token = c.req.header("X-CYVRA-Device-Token") ?? body.deviceToken;
  const resolved = await resolveBoundSerial(db, token);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const serial = resolved.serial;
  const challengeId = (body.challengeId ?? "").trim();
  const code = (body.code ?? "").trim();

  if (!challengeId || !/^\d{6}$/.test(code)) {
    return c.json({ error: "Challenge ID and a 6-digit approval OTP code are required." }, 400);
  }

  const [challenge] = await db
    .select()
    .from(operatorOtpChallenges)
    .where(
      and(
        eq(operatorOtpChallenges.id, challengeId),
        eq(operatorOtpChallenges.serialId, serial.id),
      ),
    )
    .limit(1);

  if (!challenge) {
    return c.json({ error: "Unknown or expired approval request. Request a new OTP." }, 400);
  }
  if (challenge.consumedAt) {
    return c.json({ error: "This approval code was already used." }, 400);
  }
  if (challenge.expiresAt.getTime() < Date.now()) {
    return c.json({ error: "This approval code expired after 10 minutes. Request a new OTP." }, 400);
  }
  if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
    return c.json({ error: "Too many incorrect OTP attempts. Request a fresh approval code." }, 429);
  }

  const presentedHash = await sha256Hex(code);
  if (!timingSafeEqualHex(presentedHash, challenge.codeHash)) {
    await db
      .update(operatorOtpChallenges)
      .set({ attempts: challenge.attempts + 1 })
      .where(eq(operatorOtpChallenges.id, challenge.id));
    return c.json({ error: "Incorrect 6-digit approval code. Check the company email and retry." }, 400);
  }

  const now = new Date();
  const shiftExpiresAt = new Date(now.getTime() + SHIFT_TTL_MS);
  const approvalRef = `OP-${now.getUTCFullYear()}-${challenge.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

  await db
    .update(operatorOtpChallenges)
    .set({ consumedAt: now })
    .where(eq(operatorOtpChallenges.id, challenge.id));

  // Save/update customer company profile for future shifts on this workstation
  await db
    .insert(companyProfiles)
    .values({
      serialId: serial.id,
      companyName: challenge.companyName,
      facilityLocation: challenge.facilityLocation,
      branchCode: challenge.branchCode,
      registrationId: challenge.registrationId,
      registeredEmail: challenge.registeredEmail,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: companyProfiles.serialId,
      set: {
        companyName: challenge.companyName,
        facilityLocation: challenge.facilityLocation,
        branchCode: challenge.branchCode,
        registrationId: challenge.registrationId,
        registeredEmail: challenge.registeredEmail,
        updatedAt: now,
      },
    });

  // Close any prior unrevoked shift for this workstation before opening the new one
  await db
    .update(operatorShiftApprovals)
    .set({ revokedAt: now })
    .where(
      and(
        eq(operatorShiftApprovals.serialId, serial.id),
        isNull(operatorShiftApprovals.revokedAt),
      ),
    );

  // Record permanent shift authorization audit trail
  await db.insert(operatorShiftApprovals).values({
    approvalRef,
    serialId: serial.id,
    registeredEmail: challenge.registeredEmail,
    companyName: challenge.companyName,
    facilityLocation: challenge.facilityLocation,
    branchCode: challenge.branchCode,
    registrationId: challenge.registrationId,
    technicianName: challenge.technicianName,
    employeeId: challenge.employeeId,
    role: challenge.role,
    shiftBatchRef: challenge.shiftBatchRef,
    hostFingerprint: serial.hostFingerprint,
    approvedAt: now,
    expiresAt: shiftExpiresAt,
  });

  return c.json({
    approved: true,
    shift: {
      approvalRef,
      companyName: challenge.companyName,
      facilityLocation: challenge.facilityLocation,
      branchCode: challenge.branchCode ?? "",
      registrationId: challenge.registrationId ?? "",
      technicianName: challenge.technicianName,
      employeeId: challenge.employeeId,
      role: challenge.role,
      shiftBatchRef: challenge.shiftBatchRef ?? "",
      registeredEmailMasked: maskEmailAddress(challenge.registeredEmail),
      approvedAtUtc: now.toISOString(),
      expiresAtUtc: shiftExpiresAt.toISOString(),
    },
  });
});

/**
 * POST /v1/operator/end-shift
 * Cleanly revokes the technician's active shift in Neon DB when signing out or
 * handing over the bench to the next shift operator.
 */
operatorAuthRoutes.post("/operator/end-shift", async (c) => {
  const db = c.get("db");
  const body = (await c.req.json().catch(() => ({}))) as {
    deviceToken?: string;
    approvalRef?: string;
  };
  const token = c.req.header("X-CYVRA-Device-Token") ?? body.deviceToken;
  const resolved = await resolveBoundSerial(db, token);
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);

  const now = new Date();
  await db
    .update(operatorShiftApprovals)
    .set({ revokedAt: now })
    .where(
      and(
        eq(operatorShiftApprovals.serialId, resolved.serial.id),
        isNull(operatorShiftApprovals.revokedAt),
      ),
    );

  return c.json({ ended: true, endedAtUtc: now.toISOString() });
});
