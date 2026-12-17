import { sha256Hex } from "./crypto";
import type { Env } from "./env";

export interface SendOtpResult {
  sent: boolean;
  /** Present when email was not sent (local / unverified-domain preview). */
  devCode?: string;
  error?: string;
  id?: string;
}

function previewFallback(env: Env): boolean {
  return env.API_ENV !== "production";
}

function hasResendKey(env: Env): boolean {
  return Boolean((env.RESEND_API_KEY ?? "").trim());
}

export function mailConfigured(env: Pick<Env, "RESEND_API_KEY">): boolean {
  return Boolean((env.RESEND_API_KEY ?? "").trim());
}

/** Host of RESEND_FROM only. Never the full address or the key. */
export function mailFromHost(
  env: Pick<Env, "RESEND_FROM">,
): "cyvoriq.co.in" | "cyvra.co.in" | "other" | "unset" {
  const raw = (env.RESEND_FROM ?? "").trim();
  if (!raw) return "unset";
  const match = raw.match(/<([^>]+)>/) ?? raw.match(/([^\s]+@[^\s]+)/);
  const address = (match?.[1] ?? raw).toLowerCase();
  const host = address.split("@")[1] ?? "";
  if (host === "cyvoriq.co.in") return "cyvoriq.co.in";
  if (host === "cyvra.co.in") return "cyvra.co.in";
  return "other";
}

export function parseResendError(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const record = payload as {
      message?: unknown;
      name?: unknown;
      error?: { message?: unknown } | string;
    };
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.error === "string" && record.error.trim()) {
      return record.error.trim();
    }
    if (
      record.error &&
      typeof record.error === "object" &&
      typeof record.error.message === "string" &&
      record.error.message.trim()
    ) {
      return record.error.message.trim();
    }
    if (typeof record.name === "string" && record.name.trim()) {
      return `${record.name} (${status})`;
    }
  }
  return `Resend responded ${status}`;
}

export function explainMailFailure(error: string): string {
  const lower = error.toLowerCase();
  if (lower.includes("resend_api_key") || lower.includes("not set")) {
    return `${error} Add the sending key on Worker cyvra-mobile-api Settings → Variables and Secrets. Do not rotate Erase keys.`;
  }
  if (
    lower.includes("not verified") ||
    lower.includes("unverified") ||
    lower.includes("verify your domain")
  ) {
    return `${error} Verify domain cyvoriq.co.in in Resend → Domains (SPF/DKIM). Keep cyvra.co.in verified for Erase.`;
  }
  if (
    lower.includes("testing") ||
    lower.includes("own email") ||
    lower.includes("only send testing") ||
    lower.includes("you can only send")
  ) {
    return `${error} Resend testing mode only delivers to the Resend account inbox. Add ceo@cyvoriq.com there, or enable production sending after cyvoriq.co.in is Verified.`;
  }
  if (
    lower.includes("not authorized") ||
    lower.includes("restricted") ||
    lower.includes("does not have access") ||
    lower.includes("domain mismatch")
  ) {
    return `${error} The Worker sending key is probably still locked to Erase domain cyvra.co.in. Create a new sending key for cyvoriq.co.in and put it only on Worker cyvra-mobile-api. Do not rotate Erase keys.`;
  }
  if (lower.includes("resend responded 403")) {
    return `${error} Typical cause: API key Domain is still cyvra.co.in while From is noreply@cyvoriq.co.in. See docs/resend-mobile-otp.md.`;
  }
  return error;
}

function otpText(code: string, staff: boolean): string {
  if (staff) {
    return `Your CYVRA Mobile ops sign-in code is ${code}. It expires in 10 minutes. This is not a customer login. Phone is not used.`;
  }
  return `Your CYVRA Mobile Evidence sign-in code is ${code}. It expires in 10 minutes.`;
}

function otpHtml(code: string, staff: boolean): string {
  const title = staff ? "CYVRA Mobile ops sign-in" : "CYVRA Mobile sign-in";
  return `<!doctype html>
<html>
<body style="font-family:Inter,Segoe UI,sans-serif;color:#15181c;background:#f6f7f8;padding:24px">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e6e8eb;border-radius:12px">
    <tr><td style="padding:24px 28px">
      <p style="margin:0 0 8px;font-size:13px;letter-spacing:.08em;color:#5c6470">${title}</p>
      <p style="margin:0 0 18px;font-size:15px">Use this 6-digit code. It expires in 10 minutes. Phone is not used.</p>
      <p style="margin:0;font-size:32px;font-weight:700;letter-spacing:.28em;color:#15181c">${code}</p>
      <p style="margin:18px 0 0;font-size:13px;color:#5c6470">If you did not request this, ignore the email. This is not a Windows Erase licence.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

function licenceText(params: {
  licenceKey: string;
  slabLabel: string;
  kind: string;
  brandScope: string;
}): string {
  return [
    `Your CYVRA Mobile licence key is:`,
    params.licenceKey,
    ``,
    `Type: ${params.kind}`,
    `Devices: ${params.slabLabel} of brand ${params.brandScope}`,
    `The same key may be used on devices of that brand up to the slab.`,
    `This is not a sanitization certificate and not a Windows Erase licence.`,
    ``,
    `CYVORIQ Solutions Pvt. Ltd.`,
  ].join("\n");
}

function licenceHtml(params: {
  licenceKey: string;
  slabLabel: string;
  kind: string;
  brandScope: string;
}): string {
  return `<!doctype html>
<html>
<body style="font-family:Inter,Segoe UI,sans-serif;color:#15181c;background:#f6f7f8;padding:24px">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e6e8eb;border-radius:12px">
    <tr><td style="padding:24px 28px">
      <p style="margin:0 0 8px;font-size:13px;letter-spacing:.08em;color:#5c6470">CYVRA Mobile licence</p>
      <p style="margin:0 0 16px;font-size:22px;font-weight:700;letter-spacing:.04em">${params.licenceKey}</p>
      <p style="margin:0;font-size:14px;color:#5c6470">Type ${params.kind} · Devices ${params.slabLabel} · Brand ${params.brandScope}</p>
      <p style="margin:16px 0 0;font-size:13px;color:#5c6470">Same key, same brand, up to the slab. This is not a sanitization certificate and not a Windows Erase licence.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

async function postResendEmail(
  env: Env,
  params: {
    to: string;
    subject: string;
    text: string;
    html: string;
    idempotencyKey: string;
  },
): Promise<SendOtpResult> {
  const from = env.RESEND_FROM ?? "CYVRA Mobile <noreply@cyvoriq.co.in>";
  let lastError = "email failed";
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": params.idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });
    const payload = (await response.json().catch(() => null)) as
      | { id?: string; message?: string }
      | null;
    if (response.ok) {
      return { sent: true, id: payload?.id };
    }
    lastError = explainMailFailure(parseResendError(payload, response.status));
    console.error(`[otp] Resend send failed: ${lastError}`);
    if (response.status === 429 || response.status >= 500) {
      continue;
    }
    break;
  }
  return { sent: false, error: lastError };
}

/**
 * Send an OTP email. Per the guideline, Resend is called ONLY from the Worker
 * (never the browser), with an idempotency key, and we check `{ data, error }`
 * rather than relying on thrown errors.
 *
 * Local / Pages preview (API_ENV !== production): if RESEND_API_KEY is empty
 * or Resend rejects the send (unverified cyvoriq.co.in), the 6-digit code is
 * returned in the JSON so G3 can be tested without a verified domain.
 * Production never returns the code. Keep cyvra.co.in verified for Erase.
 */
export async function sendOtpEmail(
  env: Env,
  params: { email: string; code: string; challengeId: string; purpose?: "customer" | "staff" },
): Promise<SendOtpResult> {
  const { email, code, challengeId } = params;
  const staff = params.purpose === "staff";

  if (!hasResendKey(env)) {
    console.log(
      `[otp][preview] no RESEND_API_KEY set — not sending. email=${email} challenge=${challengeId}`,
    );
    return {
      sent: false,
      error: explainMailFailure("RESEND_API_KEY is not set on Worker cyvra-mobile-api."),
      devCode: previewFallback(env) ? code : undefined,
    };
  }

  const emailHash = await sha256Hex(email);
  const result = await postResendEmail(env, {
    to: email,
    subject: staff
      ? "Your CYVRA Mobile ops sign-in code"
      : "Your CYVRA Mobile sign-in code",
    text: otpText(code, staff),
    html: otpHtml(code, staff),
    idempotencyKey: `otp/${staff ? "staff/" : ""}${emailHash}/${challengeId}`,
  });
  if (result.sent) return result;
  if (previewFallback(env)) {
    console.warn("[otp][preview] unverified domain or send error — returning code in JSON");
    return { sent: false, error: result.error, devCode: code };
  }
  return result;
}

export async function sendLicenceEmail(
  env: Env,
  params: {
    email: string;
    licenceKey: string;
    slabLabel: string;
    kind: string;
    brandScope: string;
    serialId: string;
  },
): Promise<SendOtpResult & { id?: string }> {
  if (!hasResendKey(env)) {
    return {
      sent: false,
      error: explainMailFailure("RESEND_API_KEY is not set on Worker cyvra-mobile-api."),
      devCode: previewFallback(env) ? params.licenceKey : undefined,
    };
  }
  const result = await postResendEmail(env, {
    to: params.email,
    subject: `Your CYVRA Mobile licence ${params.licenceKey}`,
    text: licenceText(params),
    html: licenceHtml(params),
    idempotencyKey: `licence/${params.serialId}`,
  });
  if (result.sent) return result;
  if (previewFallback(env)) {
    return { sent: false, error: result.error, devCode: params.licenceKey };
  }
  return result;
}

/**
 * Sends a 6-digit Technician Shift Approval OTP strictly to the customer company's
 * registered licence email (`mobile_serials.customer_email`).
 *
 * Production (`API_ENV === "production"`) NEVER returns `devCode` in JSON.
 */
export async function sendOperatorApprovalOtpEmail(
  env: Env,
  params: {
    customerEmail: string;
    code: string;
    challengeId: string;
    companyName: string;
    facilityLocation: string;
    branchCode?: string | null;
    technicianName: string;
    employeeId: string;
    role: string;
    shiftHours: number;
  },
): Promise<SendOtpResult> {
  const esc = (raw: string) =>
    raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const subject = `CYVRA Mobile Technician Shift Approval Code: ${params.code} (${params.technicianName})`;
  const text = [
    `CYVRA MOBILE — TECHNICIAN SHIFT AUTHORIZATION REQUEST`,
    ``,
    `Your one-time approval code is: ${params.code}`,
    `This code expires in 10 minutes and authorizes a ${params.shiftHours}-hour bench shift.`,
    ``,
    `Technician Name : ${params.technicianName}`,
    `Employee ID     : ${params.employeeId}`,
    `Role            : ${params.role}`,
    `Company         : ${params.companyName}`,
    `Location        : ${params.facilityLocation}${params.branchCode ? ` (${params.branchCode})` : ""}`,
    ``,
    `Only share this code with the technician if they are authorized to inspect and sanitize`,
    `devices under your company's CYVRA Mobile licence. All generated PDF reports will be`,
    `attributed to ${params.companyName} and ${params.technicianName} (${params.employeeId}).`,
    ``,
    `Powered by CYVRA MOBILE v3.0.0 — CYVORIQ Solutions`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    <tr><td style="background:#0f172a;padding:18px 24px;color:#ffffff">
      <div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:#fdba74;text-transform:uppercase">CYVRA MOBILE · AUDIT AUTHORIZATION</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px">Technician Shift Approval Request</div>
    </td></tr>
    <tr><td style="padding:24px">
      <p style="margin:0 0 12px;font-size:14px;color:#334155">A technician is requesting authorization to operate a CYVRA Mobile workstation registered to your company email. Share the 6-digit approval code below only if you authorize this ${params.shiftHours}-hour shift:</p>
      <div style="margin:16px 0;padding:14px 18px;background:#fff7ed;border:1px solid #fdba74;border-radius:10px;text-align:center">
        <div style="font-size:11px;font-weight:700;color:#9a3412;letter-spacing:.06em;text-transform:uppercase">APPROVAL OTP (VALID 10 MINUTES)</div>
        <div style="font-size:30px;font-weight:800;letter-spacing:.18em;color:#0f172a;margin-top:4px">${esc(params.code)}</div>
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="6" style="font-size:13px;border-collapse:collapse;background:#f8fafc;border-radius:8px">
        <tr><td style="color:#64748b;width:36%">Technician</td><td style="font-weight:700;color:#0f172a">${esc(params.technicianName)} (${esc(params.employeeId)})</td></tr>
        <tr><td style="color:#64748b">Role</td><td style="color:#0f172a">${esc(params.role)}</td></tr>
        <tr><td style="color:#64748b">Company</td><td style="font-weight:700;color:#0f172a">${esc(params.companyName)}</td></tr>
        <tr><td style="color:#64748b">Facility Location</td><td style="color:#0f172a">${esc(params.facilityLocation)}${params.branchCode ? ` · ${esc(params.branchCode)}` : ""}</td></tr>
        <tr><td style="color:#64748b">Shift Validity</td><td style="color:#0f172a">${params.shiftHours} hours (or until technician ends shift)</td></tr>
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b">Every diagnostic, sanitization, closure, and attestation report generated during this shift will stamp both your company details and this verified technician ID. Powered by CYVRA MOBILE v3.0.0 — CYVORIQ Solutions.</p>
    </td></tr>
  </table>
</body>
</html>`;

  if (!hasResendKey(env)) {
    console.log(
      `[operator-otp][preview] no RESEND_API_KEY set — not sending. customerEmail=${params.customerEmail} challenge=${params.challengeId}`,
    );
    return {
      sent: false,
      error: explainMailFailure("RESEND_API_KEY is not set on Worker cyvra-mobile-api."),
      devCode: previewFallback(env) ? params.code : undefined,
    };
  }

  const emailHash = await sha256Hex(params.customerEmail);
  const result = await postResendEmail(env, {
    to: params.customerEmail,
    subject,
    text,
    html,
    idempotencyKey: `operator-otp/${emailHash}/${params.challengeId}`,
  });
  if (result.sent) return result;
  if (previewFallback(env)) {
    console.warn("[operator-otp][preview] send error — returning devCode in non-production JSON");
    return { sent: false, error: result.error, devCode: params.code };
  }
  return result;
}
