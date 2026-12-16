import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Normalizes an Indian mobile number to 91XXXXXXXXXX
 * - Removes +, spaces, hyphens, brackets
 * - Prepends 91 if exactly 10 digits
 */
const OTP_LOGIN_TEMPLATE = "abf_recruitment_otp_verification";
const OTP_LETTER_SIGNING_TEMPLATE =
  (Deno.env.get("WHATAPI_LETTER_SIGNING_OTP_TEMPLATE") || "").trim() || OTP_LOGIN_TEMPLATE;
const OTP_LETTER_SIGNING_ROUTE =
  (Deno.env.get("WHATAPI_LETTER_SIGNING_OTP_ROUTE") || "").trim() || "otp";

function maskPhoneForLog(value: unknown): string {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "[MASKED]";
  const tail = digits.slice(-4);
  return `******${tail}`;
}

function sanitizeLogPayload(payload: Record<string, any>): Record<string, unknown> {
  const safeLogPayload: Record<string, unknown> = { ...payload };
  if ("phone" in safeLogPayload) safeLogPayload.phone = maskPhoneForLog(safeLogPayload.phone);
  if ("number" in safeLogPayload) safeLogPayload.number = maskPhoneForLog(safeLogPayload.number);
  if ("otp" in safeLogPayload) safeLogPayload.otp = "******";
  if (Array.isArray(safeLogPayload.variables)) {
    safeLogPayload.variables = safeLogPayload.variables.map(() => "[REDACTED]");
  }
  if (
    (safeLogPayload.type === "otp" ||
      safeLogPayload.template === "otp" ||
      safeLogPayload.template === OTP_LOGIN_TEMPLATE ||
      safeLogPayload.template === OTP_LETTER_SIGNING_TEMPLATE) &&
    "var1" in safeLogPayload
  ) {
    safeLogPayload.var1 = "******";
  } else {
    for (const key of Object.keys(safeLogPayload)) {
      if (/^var\d+$/.test(key)) {
        safeLogPayload[key] = "[REDACTED]";
      }
    }
  }
  if (safeLogPayload.data && typeof safeLogPayload.data === "object") {
    safeLogPayload.data = "[REDACTED_DATA]";
  }
  return safeLogPayload;
}

function sanitizeProviderResponse(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  const response = value as Record<string, unknown>;
  const messages = Array.isArray(response.messages) ? response.messages : [];
  const firstMessage = messages[0] && typeof messages[0] === "object"
    ? (messages[0] as Record<string, unknown>)
    : {};
  const rawMessageId = response.messageId || response.message_id || response.id || firstMessage.id;
  const messageId = typeof rawMessageId === "string" ? rawMessageId.trim() : "";
  const status = typeof response.status === "string" ? response.status : undefined;
  const success = typeof response.success === "boolean" ? response.success : undefined;

  return {
    ...(messageId ? { messageId, message_id: messageId, id: messageId } : {}),
    ...(status ? { status } : {}),
    ...(success !== undefined ? { success } : {}),
  };
}

function generateSecureOtpCode(): string {
  const otpRange = 900_000;
  const rejectionLimit = Math.floor(0x1_0000_0000 / otpRange) * otpRange;
  const randomValues = new Uint32Array(1);

  do {
    crypto.getRandomValues(randomValues);
  } while (randomValues[0] >= rejectionLimit);

  return String(100_000 + (randomValues[0] % otpRange));
}

const edgeUsedTurnstileTokens = new Map<string, number>();

function isTurnstileTestSecretKey(secret: string): boolean {
  const clean = (secret || "").trim();
  return clean === "1x0000000000000000000000000000000AA" ||
    clean === "2x0000000000000000000000000000000AA" ||
    clean === "3x0000000000000000000000000000000AA" ||
    /^[123]x0{15,}[A-Za-z0-9_-]*$/.test(clean);
}

async function verifyTurnstileOnEdge(
  token: string,
  expectedAction: string,
  clientIp: string,
): Promise<{ ok: boolean; error?: string }> {
  const secret = (Deno.env.get("TURNSTILE_SECRET_KEY") || Deno.env.get("TURNSTILE_SECRET") || "").trim();
  const required = Deno.env.get("TURNSTILE_REQUIRED") === "true";
  const supaUrl = (Deno.env.get("SUPABASE_URL") || "").trim().toLowerCase();
  const edgeAppEnv = (Deno.env.get("APP_ENV") || Deno.env.get("TURNSTILE_ENV") || "").trim().toLowerCase();
  const isLocalEdgeDev =
    /^https?:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:|\/|$)/i.test(supaUrl) &&
    (edgeAppEnv === "development" || edgeAppEnv === "test");

  if (!secret && !required && isLocalEdgeDev) {
    return { ok: true };
  }

  const expectedHostnames = new Set(
    (Deno.env.get("TURNSTILE_HOSTNAMES") || "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );

  if (!secret || !token || token.length > 2048 || expectedHostnames.size === 0) {
    return { ok: false, error: "Security verification failed. Please retry." };
  }

  const usingTestSecret = isTurnstileTestSecretKey(secret);
  const isDummyToken = /^XXXX\.DUMMY\.TOKEN/i.test(token);
  if (!isLocalEdgeDev && (usingTestSecret || isDummyToken)) {
    return { ok: false, error: "Dummy security tokens are prohibited in Staging and Production." };
  }

  const now = Date.now();
  for (const [k, exp] of edgeUsedTurnstileTokens.entries()) {
    if (exp <= now) edgeUsedTurnstileTokens.delete(k);
  }
  if (edgeUsedTurnstileTokens.has(token)) {
    return { ok: false, error: "Security token already used. Please refresh and retry." };
  }

  try {
    const params = new URLSearchParams({ secret, response: token });
    if (clientIp) params.set("remoteip", clientIp);

    const resp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: params,
    });
    if (!resp.ok) {
      return { ok: false, error: "Unable to verify security check. Please retry." };
    }
    const result = await resp.json().catch(() => ({}));
    const host = typeof result?.hostname === "string" ? result.hostname.trim().toLowerCase() : "";
    const isTestingMeta = result?.metadata?.result_with_testing_key === true;

    if (!result?.success) {
      return { ok: false, error: "Security verification rejected. Please retry." };
    }
    if (!isLocalEdgeDev && isTestingMeta) {
      return { ok: false, error: "Testing security keys are prohibited in Staging and Production." };
    }
    if (isLocalEdgeDev && usingTestSecret) {
      const allowedHost = host === "example.com" || expectedHostnames.has(host);
      const actionOk = !result?.action || result.action === expectedAction;
      if (!allowedHost || !actionOk) {
        return { ok: false, error: "Security verification rejected. Please retry." };
      }
    } else if (result?.action !== expectedAction || !expectedHostnames.has(host)) {
      return { ok: false, error: "Security verification rejected. Please retry." };
    }

    edgeUsedTurnstileTokens.set(token, now + 10 * 60 * 1000);
    return { ok: true };
  } catch {
    return { ok: false, error: "Security verification unreachable. Please retry." };
  }
}

function normalizeMobile(phone: string): string {
  let cleaned = phone.replace(/[\+\s\-\(\)]/g, "");
  if (cleaned.length === 10) {
    cleaned = "91" + cleaned;
  } else if (cleaned.length === 12 && cleaned.startsWith("91")) {
    return cleaned;
  } else if (cleaned.length === 13 && cleaned.startsWith("91")) {
    return cleaned.slice(1);
  }
  return cleaned;
}

const CANONICAL_ROUTE_ALIASES: Record<string, string> = {
  otp: "otp",
  abf_recruitment_otp_verification: "otp",
  welcome: "welcome_recruitment",
  welcome_recruitment: "welcome_recruitment",
  welcome_to_recruitment_portal: "welcome_recruitment",
  application_submitted: "01_mode_ab_application_receive",
  application_received: "01_mode_ab_application_receive",
  "01_mode_ab_application_receive": "01_mode_ab_application_receive",
  application_under_review: "02_mode_b_application_under_review",
  "02_mode_b_application_under_review": "02_mode_b_application_under_review",
  payment_pending_reminder: "03_mode_ab_payment_pending_reminder",
  "03_mode_ab_payment_pending_reminder": "03_mode_ab_payment_pending_reminder",
  payment_success: "04_mode_ab_payment_successful_confirmation",
  application_fee_paid: "04_mode_ab_payment_successful_confirmation",
  onboarding_fee_paid: "04_mode_ab_payment_successful_confirmation",
  "04_mode_ab_payment_successful_confirmation": "04_mode_ab_payment_successful_confirmation",
  payment_failed: "05_mode_ab_payment_failed_notification",
  "05_mode_ab_payment_failed_notification": "05_mode_ab_payment_failed_notification",
  hr_shortlisted: "06_mode_b_hr_shortlisted",
  "06_mode_b_hr_shortlisted": "06_mode_b_hr_shortlisted",
  hr_not_shortlisted: "07_mode_b_hr_not_shortlisted",
  screening_rejected: "07_mode_b_hr_not_shortlisted",
  "07_mode_b_hr_not_shortlisted": "07_mode_b_hr_not_shortlisted",
  interview_invitation: "08_mode_ab_interview_slot_booking_invitation",
  interview_invitation_expiring_reminder: "08_mode_ab_interview_slot_booking_invitation",
  interview_invitation_auto_resend: "08_mode_ab_interview_slot_booking_invitation",
  "08_mode_ab_interview_slot_booking_invitation": "08_mode_ab_interview_slot_booking_invitation",
  interview_confirmed: "09_mode_ab_interview_slot_booking_confirmation",
  interview_schedule: "09_mode_ab_interview_slot_booking_confirmation",
  "09_mode_ab_interview_slot_booking_confirmation": "09_mode_ab_interview_slot_booking_confirmation",
  interview_reminder_24h: "10_mode_ab_interview_reminder_24_hours",
  interview_reminder_1_day: "10_mode_ab_interview_reminder_24_hours",
  "10_mode_ab_interview_reminder_24_hours": "10_mode_ab_interview_reminder_24_hours",
  interview_joining_link: "11_mode_ab_interview_joining_link",
  interview_reminder_3h: "11_mode_ab_interview_joining_link",
  interview_reminder_3_hour: "11_mode_ab_interview_joining_link",
  interview_reminder_10m: "11_mode_ab_interview_joining_link",
  interview_reminder_10_minute: "11_mode_ab_interview_joining_link",
  "11_mode_ab_interview_joining_link": "11_mode_ab_interview_joining_link",
  interview_rescheduled: "12_mode_ab_interview_rescheduled_confirmation",
  interview_rescheduled_confirmed: "12_mode_ab_interview_rescheduled_confirmation",
  interview_rescheduled_approved: "12_mode_ab_interview_rescheduled_confirmation",
  "12_mode_ab_interview_rescheduled_confirmation": "12_mode_ab_interview_rescheduled_confirmation",
  interview_reattempt_approved: "13_mode_ab_interview_reattempt_approved",
  no_show_reattempt_approved: "13_mode_ab_interview_reattempt_approved",
  "13_mode_ab_interview_reattempt_approved": "13_mode_ab_interview_reattempt_approved",
  result_selected: "14_mode_ab_final_selection_confirmation",
  final_selection_selected: "14_mode_ab_final_selection_confirmation",
  "14_mode_ab_final_selection_confirmation": "14_mode_ab_final_selection_confirmation",
  result_rejected: "15_mode_ab_final_not_selected_notification",
  final_selection_rejected: "15_mode_ab_final_not_selected_notification",
  "15_mode_ab_final_not_selected_notification": "15_mode_ab_final_not_selected_notification",
};

const UNMAPPED_EVENTS = new Set([
  "interview_reschedule_request_received",
  "interview_rescheduled_rejected",
  "final_selection_wait_list",
  "result_wait_list",
]);

function formatIstDateDisplay(val: unknown, fallback = "Scheduled Date"): string {
  if (val === null || val === undefined) return fallback;
  const raw = String(val).trim();
  if (!raw) return fallback;
  // Already human-formatted (e.g. "15 Dec 2026")
  if (/^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}/.test(raw)) return raw;
  const isoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+05:30` : raw;
  const dt = new Date(isoDateOnly);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

function formatIstDateTimeDisplay(val: unknown, fallback = "As per portal timeline"): string {
  if (val === null || val === undefined) return fallback;
  const raw = String(val).trim();
  if (!raw) return fallback;
  if (/IST$/i.test(raw)) return raw;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  return (
    dt.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    }) + " IST"
  );
}

function formatIstTimeDisplay(val: unknown, fallback = "Scheduled Time"): string {
  if (val === null || val === undefined) return fallback;
  const raw = String(val).trim();
  if (!raw) return fallback;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (m) {
    let h = parseInt(m[1], 10);
    const min = m[2];
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${String(h).padStart(2, "0")}:${min} ${ampm} IST`;
  }
  return raw;
}

function formatFeeDisplay(val: unknown): string {
  const num = Number(val);
  if (Number.isFinite(num) && num > 0) return `Rs. ${num.toLocaleString("en-IN")}`;
  const raw = String(val ?? "").trim();
  return raw || "Applicable Fee";
}

function resolveWhatApiRouteAndVars(
  templateKey: string | null | undefined,
  eventKey: string | null | undefined,
  rawPayload: Record<string, any>,
): { routeType: string; templateSlug: string; variables: string[] } | null {
  const evt = String(eventKey || "").trim();
  if (evt && UNMAPPED_EVENTS.has(evt)) return null;

  const tKey = String(templateKey || "").trim();
  const routeType = CANONICAL_ROUTE_ALIASES[evt] || CANONICAL_ROUTE_ALIASES[tKey] || null;
  if (!routeType) return null;

  const str = (k: string, fb = "") => {
    const v = rawPayload?.[k];
    if (v === null || v === undefined) return fb;
    const s = String(v).trim();
    return s || fb;
  };

  switch (routeType) {
    case "otp":
      return {
        routeType: "otp",
        templateSlug: "abf_recruitment_otp_verification",
        variables: [str("otp") || str("var1")],
      };
    case "welcome_recruitment":
      return {
        routeType: "welcome_recruitment",
        templateSlug: "welcome_to_recruitment_portal",
        variables: [],
      };
    case "01_mode_ab_application_receive":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("application_number", "N/A"),
          str("job_title", "Recruitment Position"),
          str("department", "MAHA-AGRI"),
          formatIstDateDisplay(rawPayload?.submission_date, formatIstDateDisplay(new Date().toISOString())),
        ],
      };
    case "02_mode_b_application_under_review":
    case "07_mode_b_hr_not_shortlisted":
    case "15_mode_ab_final_not_selected_notification":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
        ],
      };
    case "03_mode_ab_payment_pending_reminder":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          formatFeeDisplay(rawPayload?.amount),
          str("payment_deadline") || formatIstDateTimeDisplay(rawPayload?.closing_date, "Before Application Closing Date"),
        ],
      };
    case "04_mode_ab_payment_successful_confirmation":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          formatFeeDisplay(rawPayload?.amount),
          str("payment_id") || str("transaction_ref", "Verified"),
          formatIstDateTimeDisplay(rawPayload?.payment_date, formatIstDateTimeDisplay(new Date().toISOString())),
        ],
      };
    case "05_mode_ab_payment_failed_notification":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          str("transaction_ref") || str("payment_id") || str("order_id", "Failed Transaction"),
          formatIstDateTimeDisplay(rawPayload?.transaction_date, formatIstDateTimeDisplay(new Date().toISOString())),
        ],
      };
    case "06_mode_b_hr_shortlisted":
    case "08_mode_ab_interview_slot_booking_invitation":
    case "13_mode_ab_interview_reattempt_approved":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          str("booking_deadline") || formatIstDateTimeDisplay(rawPayload?.expires_at, "Within Portal Validity Window"),
        ],
      };
    case "09_mode_ab_interview_slot_booking_confirmation":
    case "10_mode_ab_interview_reminder_24_hours":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          formatIstDateDisplay(rawPayload?.interview_date ?? rawPayload?.date),
          formatIstTimeDisplay(rawPayload?.interview_time ?? rawPayload?.time),
        ],
      };
    case "11_mode_ab_interview_joining_link":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          formatIstDateDisplay(rawPayload?.interview_date ?? rawPayload?.date),
          formatIstTimeDisplay(rawPayload?.interview_time ?? rawPayload?.time),
          str("meet_link") || str("google_meet_link", "Available in Candidate Dashboard"),
        ],
      };
    case "12_mode_ab_interview_rescheduled_confirmation":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("application_number", "N/A"),
          formatIstDateDisplay(rawPayload?.new_date ?? rawPayload?.interview_date ?? rawPayload?.date),
          formatIstTimeDisplay(rawPayload?.new_time ?? rawPayload?.interview_time ?? rawPayload?.time),
        ],
      };
    case "14_mode_ab_final_selection_confirmation":
      return {
        routeType,
        templateSlug: routeType,
        variables: [
          str("candidate_name", "Candidate"),
          str("job_title", "Recruitment Position"),
          str("department", "MAHA-AGRI"),
          str("application_number", "N/A"),
        ],
      };
    default:
      return null;
  }
}

function parseIstSlotTimestampMs(slotDate?: string | null, slotTime?: string | null): number | null {
  if (!slotDate || !slotTime) return null;
  const cleanDate = String(slotDate).trim().slice(0, 10);
  const cleanTime = String(slotTime).trim().slice(0, 8);
  const normalizedTime = /^\d{2}:\d{2}$/.test(cleanTime) ? `${cleanTime}:00` : cleanTime;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !/^\d{2}:\d{2}:\d{2}$/.test(normalizedTime)) {
    return null;
  }
  const ms = Date.parse(`${cleanDate}T${normalizedTime}+05:30`);
  return Number.isFinite(ms) ? ms : null;
}

function buildLogIdempotencyKey(
  routeType: string,
  opts: {
    explicitKey?: string;
    entityId?: string | null;
    bookingId?: string | null;
    slotDate?: string | null;
    slotTime?: string | null;
    queueId?: string | null;
  },
): string | null {
  if (opts.explicitKey && opts.explicitKey.trim()) return opts.explicitKey.trim();
  const entityId = String(opts.entityId || "").trim();
  const bookingId = String(opts.bookingId || "").trim();
  if (routeType === "01_mode_ab_application_receive" && entityId) {
    return `01_mode_ab_application_receive:${entityId}`;
  }
  if (routeType === "02_mode_b_application_under_review" && entityId) {
    return `02_mode_b_application_under_review:${entityId}`;
  }
  if (routeType === "11_mode_ab_interview_joining_link" && bookingId) {
    const d = String(opts.slotDate || "slot").trim().slice(0, 10);
    const t = String(opts.slotTime || "time").trim().slice(0, 5);
    return `11_mode_ab_interview_joining_link:${bookingId}:${d}_${t}`;
  }
  if (routeType === "10_mode_ab_interview_reminder_24_hours" && bookingId) {
    const d = String(opts.slotDate || "slot").trim().slice(0, 10);
    const t = String(opts.slotTime || "time").trim().slice(0, 5);
    return `10_mode_ab_interview_reminder_24_hours:${bookingId}:${d}_${t}`;
  }
  if (opts.queueId) return `queue_${opts.queueId}`;
  return null;
}

async function dispatchQueueItems(serviceClient: any, items: any[]) {
  let sentCount = 0;
  let failedCount = 0;

  for (const item of items) {
    const phone = normalizeMobile(String(item.recipient_mobile || ""));
    if (!phone || phone.length < 12) {
      failedCount++;
      await serviceClient.from("rms_notification_queue").update({
        status: "failed",
        delivery_status: "failed",
        last_error: "Invalid recipient mobile number",
        processed_at: new Date().toISOString(),
      }).eq("id", item.queue_id);
      continue;
    }

    const itemPayload: Record<string, any> = { ...(item.payload || {}) };
    const resolved = resolveWhatApiRouteAndVars(item.template_key, item.event_key, itemPayload);
    if (!resolved) {
      await serviceClient.from("rms_notification_queue").update({
        status: "cancelled",
        last_error: `Skipped unmapped template/event (${item.event_key || item.template_key || "unknown"})`,
        processed_at: new Date().toISOString(),
      }).eq("id", item.queue_id);
      continue;
    }

    // Dynamic safety & workflow rules prior to dispatching queued notifications
    if (resolved.routeType === "03_mode_ab_payment_pending_reminder" && item.entity_id) {
      const { data: appRow } = await serviceClient
        .from("rms_applications")
        .select("status, fee_exempted")
        .eq("id", item.entity_id)
        .maybeSingle();
      if (!appRow || appRow.status !== "payment_pending" || appRow.fee_exempted) {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          last_error: "Application fee already settled or exempted",
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }
    }

    // Rule: Mode A must NEVER receive HR Screening messages (02, 06, 07);
    //       Paid Mode B receives 02 ONLY after Payment Verified.
    if (
      ["02_mode_b_application_under_review", "06_mode_b_hr_shortlisted", "07_mode_b_hr_not_shortlisted"].includes(resolved.routeType) &&
      item.entity_id
    ) {
      const { data: appRow } = await serviceClient
        .from("rms_applications")
        .select("status, fee_exempted, effective_workflow_mode, job_posting:rms_job_postings(application_fee_amount, interview_workflow_mode)")
        .eq("id", item.entity_id)
        .maybeSingle();
      const effectiveMode =
        appRow?.effective_workflow_mode ||
        (appRow as any)?.job_posting?.interview_workflow_mode ||
        "hr_screening";
      if (!appRow || effectiveMode !== "hr_screening") {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          last_error: "Mode A (direct_interview) applications never receive HR Screening notifications",
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }

      if (resolved.routeType === "02_mode_b_application_under_review") {
        const feeAmt = Number((appRow as any)?.job_posting?.application_fee_amount ?? 0);
        if (feeAmt > 0 && !appRow.fee_exempted) {
          const { data: verifiedPayment } = await serviceClient
            .from("rms_payments")
            .select("id")
            .eq("application_id", item.entity_id)
            .eq("payment_type", "application_fee")
            .in("status", ["success", "waived"])
            .limit(1)
            .maybeSingle();
          if (!verifiedPayment || ["payment_pending", "payment_failed"].includes(String(appRow.status || ""))) {
            await serviceClient.from("rms_notification_queue").update({
              status: "cancelled",
              last_error: "Paid Mode B candidate cannot receive Application Under Review before payment verification",
              processed_at: new Date().toISOString(),
            }).eq("id", item.queue_id);
            continue;
          }
        }
      }
    }

    // Rule: No-Show reattempt notification (13) requires authorized HR/Admin approval record
    if (resolved.routeType === "13_mode_ab_interview_reattempt_approved" && item.entity_id) {
      const { data: nsRow } = await serviceClient
        .from("rms_no_show_requests")
        .select("id, status, reviewed_by")
        .eq("application_id", item.entity_id)
        .eq("status", "approved")
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!nsRow || nsRow.status !== "approved") {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          last_error: "Authorized HR/Admin no-show reattempt confirmation missing",
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }
    }

    // Rules:
    //  - Only the currently confirmed booking (`attendance_status === 'booked'`) may receive 24h reminder (10) & joining link (11)
    //  - Joining link (11) dispatch is allowed strictly starting 10 minutes before the interview (IST)
    let confirmedSlotDate: string | null = itemPayload.interview_date || null;
    let confirmedSlotTime: string | null = itemPayload.interview_time || null;
    if (
      ["10_mode_ab_interview_reminder_24_hours", "11_mode_ab_interview_joining_link"].includes(resolved.routeType)
    ) {
      if (!item.booking_id) {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          last_error: "Booking reference required for interview reminders",
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }

      const { data: bookingRow } = await serviceClient
        .from("rms_interview_bookings")
        .select("id, slot_id, google_meet_link, attendance_status, application:rms_applications(status), slot:rms_interview_slots(id, slot_date, slot_time)")
        .eq("id", item.booking_id)
        .maybeSingle();

      const bookingSlot = (bookingRow as any)?.slot;
      const appStatus = String((bookingRow as any)?.application?.status || "");
      if (
        !bookingRow ||
        bookingRow.attendance_status !== "booked" ||
        appStatus !== "interview_scheduled" ||
        (itemPayload.slot_id && bookingRow.slot_id !== itemPayload.slot_id)
      ) {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          last_error: "Booking superseded, rescheduled, or no longer confirmed",
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }

      confirmedSlotDate = bookingSlot?.slot_date || confirmedSlotDate;
      confirmedSlotTime = bookingSlot?.slot_time || confirmedSlotTime;

      if (resolved.routeType === "11_mode_ab_interview_joining_link") {
        const liveMeet = String(bookingRow.google_meet_link || itemPayload.meet_link || "").trim();
        if (!liveMeet) {
          await serviceClient.from("rms_notification_queue").update({
            status: "cancelled",
            last_error: "Meeting link not assigned for scheduled interview",
            processed_at: new Date().toISOString(),
          }).eq("id", item.queue_id);
          continue;
        }

        const slotStartMs = parseIstSlotTimestampMs(bookingSlot?.slot_date, bookingSlot?.slot_time);
        if (slotStartMs !== null) {
          const allowedAtMs = slotStartMs - 10 * 60 * 1000;
          if (Date.now() < allowedAtMs) {
            await serviceClient.from("rms_notification_queue").update({
              status: "pending",
              scheduled_for: new Date(allowedAtMs).toISOString(),
              attempts: Math.max(0, Number(item.attempts || 0)),
              last_error: "Deferred until 10-minute pre-interview joining-link window",
            }).eq("id", item.queue_id);
            continue;
          }
        }

        itemPayload.meet_link = liveMeet;
        resolved.variables[5] = liveMeet;
      }
    }

    const logIdempotencyKey = buildLogIdempotencyKey(resolved.routeType, {
      entityId: item.entity_id,
      bookingId: item.booking_id,
      slotDate: confirmedSlotDate,
      slotTime: confirmedSlotTime,
      queueId: item.queue_id,
    });

    if (logIdempotencyKey) {
      const { data: alreadySent } = await serviceClient
        .from("whatsapp_message_logs")
        .select("id, message_id")
        .eq("idempotency_key", logIdempotencyKey)
        .eq("status", "sent")
        .maybeSingle();
      if (alreadySent) {
        await serviceClient.from("rms_notification_queue").update({
          status: "cancelled",
          provider_message_id: alreadySent.message_id || null,
          last_error: `Deduplicated by idempotency key (${logIdempotencyKey})`,
          processed_at: new Date().toISOString(),
        }).eq("id", item.queue_id);
        continue;
      }
    }

    const varsObj = resolved.variables.reduce(
      (acc: Record<string, string>, val: string, i: number) => ({ ...acc, [`var${i + 1}`]: val }),
      {},
    );

    try {
      const resp = await callWhatApiWebhook({
        phone,
        number: phone,
        template: resolved.templateSlug,
        message: resolved.routeType,
        type: resolved.routeType,
        data: itemPayload,
        ...varsObj,
        action: "processNotificationQueue",
      });
      const msgId = String(resp?.message_id || resp?.id || resp?.messages?.[0]?.id || "").trim() || null;

      const { error: queueSentErr } = await serviceClient.from("rms_notification_queue").update({
        status: "sent",
        delivery_status: "sent",
        provider_message_id: msgId,
        processed_at: new Date().toISOString(),
      }).eq("id", item.queue_id);
      if (queueSentErr) {
        console.error(`[dispatchQueueItems] Queue sent-status update error (${item.queue_id}):`, JSON.stringify(queueSentErr));
      }

      const { error: wmlErr } = await serviceClient.from("whatsapp_message_logs").upsert({
        ...(logIdempotencyKey ? { idempotency_key: logIdempotencyKey } : {}),
        mobile_number: phone,
        template_name: resolved.templateSlug,
        variables: varsObj,
        message_id: msgId,
        status: "sent",
        sent_at: new Date().toISOString(),
        api_response: resp || {},
      }, logIdempotencyKey ? { onConflict: "idempotency_key" } : undefined);
      if (wmlErr) {
        console.error(`[dispatchQueueItems] whatsapp_message_logs upsert error (${item.queue_id}):`, JSON.stringify(wmlErr));
      }
      sentCount++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await serviceClient.from("rms_notification_queue").update({
        status: "failed",
        delivery_status: "retry_scheduled",
        last_error: errMsg,
        next_retry_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        processed_at: new Date().toISOString(),
      }).eq("id", item.queue_id);
      failedCount++;
    }
  }

  return { sentCount, failedCount };
}

/**
 * Sleeps for a given number of milliseconds
 */
function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Calls the WhatAPI n8n Webhook with automatic retries and logging
 */
async function callWhatApiWebhook(payload: Record<string, any>) {
  const webhookUrl = Deno.env.get("WHATAPI_WEBHOOK_URL");
  const apiKey = Deno.env.get("WHATAPI_API_KEY");
  
  if (!webhookUrl || !apiKey) {
    console.error("[Webhook Error] Configuration Error: Missing environment variables.");
    throw new Error("Configuration Error");
  }

  const maxRetries = 3;
  let attempt = 0;

  while (attempt <= maxRetries) {
    attempt++;
    const requestTime = new Date().toISOString();
    
    try {
      console.log(`[OUTGOING WHATSAPP REQUEST] Timestamp: ${requestTime}`);
      console.log(`[OUTGOING WHATSAPP REQUEST] Action/Trigger Source: ${payload.action || 'Unknown (Raw Webhook)'}`);
      console.log(`[OUTGOING WHATSAPP REQUEST] Template: ${payload.template}`);
      console.log(`[OUTGOING WHATSAPP REQUEST] Type: ${payload.type}`);
      console.log(`[OUTGOING WHATSAPP REQUEST] Phone: ${maskPhoneForLog(payload.phone || payload.number)}`);
      const safeLogPayload = sanitizeLogPayload(payload);
      console.log(`[OUTGOING WHATSAPP REQUEST] Payload:`, JSON.stringify(safeLogPayload));

      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      const status = response.status;

      // Logging requirement: Masked Phone Number, Message Type, Request Time, HTTP Status
      const logInfo = `Phone: ${maskPhoneForLog(payload.number || payload.phone)} | Type: ${payload.message || payload.type} | Time: ${requestTime} | Status: ${status}`;
      
      if (status === 200) {
        console.log(`[Success] ${logInfo}`);
        const data = await response.json().catch(() => ({}));
        return sanitizeProviderResponse(data);
      } 
      
      if ([400, 401, 403, 404].includes(status)) {
        let errorMsg = "Unknown Error";
        if (status === 400) errorMsg = "Validation Error";
        if (status === 401 || status === 403) errorMsg = "Authentication Error";
        if (status === 404) errorMsg = "Configuration Error";
        
        console.error(`[Failed] ${logInfo} | Error: ${errorMsg}`);
        throw new Error(errorMsg);
      }

      if (status === 429 || [500, 502, 503, 504].includes(status)) {
        const retryAfterSec = Number(response.headers.get("retry-after") || 0);
        const waitMs = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 10000) : 1000 * attempt;
        console.warn(`[Retry ${attempt}/${maxRetries}] ${logInfo} | HTTP ${status}`);
        if (attempt <= maxRetries) {
          await sleep(waitMs);
          continue;
        } else {
          console.error(`[Failed] ${logInfo} | Error: Max retries exceeded (HTTP ${status})`);
          throw new Error(status === 429 ? "Rate limit exceeded (429)" : "Max retries exceeded");
        }
      }

      // Any other status
      console.error(`[Failed] ${logInfo} | Error: Unexpected HTTP status`);
      throw new Error("Unexpected HTTP status");

    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      if (errorMsg === "Validation Error" || errorMsg === "Authentication Error" || errorMsg === "Configuration Error") {
        throw err; // Already logged and fatal
      }
      
      const logInfo = `Phone: ${maskPhoneForLog(payload.number || payload.phone)} | Type: ${payload.message || payload.type} | Time: ${requestTime} | Status: Network Error`;
      console.warn(`[Retry ${attempt}/${maxRetries}] ${logInfo} | Error: Network or provider failure`);
      
      if (attempt <= maxRetries) {
        await sleep(1000 * attempt);
        continue;
      } else {
        console.error(`[Failed] ${logInfo} | Error: Max retries exceeded`);
        throw new Error("Max retries exceeded");
      }
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const payload = await req.json();

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    
    // ==========================================
    // ACTION: generateOtp (also compatible with legacy alias sendOtp)
    // ==========================================
    if (payload.action === "generateOtp" || payload.action === "sendOtp") {
      const phone = normalizeMobile(payload.phone);
      const clientIp = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "").trim();
      const rawTurnstileToken = typeof payload.cfTurnstileToken === "string"
        ? payload.cfTurnstileToken.trim()
        : (typeof payload["cf-turnstile-response"] === "string" ? payload["cf-turnstile-response"].trim() : "");

      const turnstileCheck = await verifyTurnstileOnEdge(rawTurnstileToken, "otp_login", clientIp);
      if (!turnstileCheck.ok) {
        return new Response(JSON.stringify({
          success: false,
          code: "BOT_VERIFICATION_FAILED",
          error: turnstileCheck.error || "Security verification failed.",
        }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      console.log(`[generateOtp] Request received for phone: ${maskPhoneForLog(phone)} (IP: ${clientIp ? 'provided' : 'none'})`);
      
      const otpCode = generateSecureOtpCode();
      
      const encoder = new TextEncoder();
      const data = encoder.encode(otpCode);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashedOtp = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

      const supabase = createClient(supabaseUrl, supabaseKey);

      // Concurrency-safe atomic RPC enforcing:
      // 1. Cross-OTP temporary lockout (10 failed verification attempts in last 15m)
      // 2. Minimum 30-second cooldown per mobile number
      // 3. Maximum 15 OTP requests per rolling 24 hours per mobile number
      // 4. IP burst limiter (60/hour)
      const { data: requestResult, error: rpcError } = await supabase.rpc('whatsapp_request_otp_secure', {
        p_mobile: phone,
        p_otp_hash: hashedOtp,
        p_ip: clientIp || null,
      });

      if (rpcError) {
        console.error("[generateOtp] RPC Error:", JSON.stringify(rpcError));
        return new Response(JSON.stringify({ success: false, error: "Failed to process OTP request" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!requestResult.success) {
        console.warn(`[generateOtp] Request blocked: Code=${requestResult.code}, Status=${requestResult.status}, Msg=${requestResult.message}`);
        const responseHeaders: Record<string, string> = {
          ...corsHeaders,
          "Content-Type": "application/json",
        };
        if (requestResult.retry_after) {
          responseHeaders["Retry-After"] = String(requestResult.retry_after);
        }
        return new Response(JSON.stringify({
          success: false,
          error: requestResult.message,
          code: requestResult.code,
          retryAfter: requestResult.retry_after,
        }), {
          status: requestResult.status || 429,
          headers: responseHeaders,
        });
      }

      const webhookPayload = {
        phone: phone,
        number: phone,
        template: OTP_LOGIN_TEMPLATE,
        data: {
          otp: otpCode
        },
        otp: otpCode,
        var1: otpCode,
        verificationType: "Login",
        var2: "Login",
        message: "otp",
        type: "otp",
        action: "generateOtp"
      };

      const webhookResponse = await callWhatApiWebhook(webhookPayload);
      console.log(`[generateOtp] Webhook Response:`, JSON.stringify(webhookResponse));

      return new Response(JSON.stringify({
        success: true,
        webhookResponse,
        expiresAt: requestResult.expires_at,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: verifyOtp
    // ==========================================
    if (payload.action === "verifyOtp") {
      const phone = normalizeMobile(payload.phone);
      const token = payload.token;
      const clientIp = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "").trim();

      console.log(`[verifyOtp] Request received for phone: ${maskPhoneForLog(phone)}`);

      const encoder = new TextEncoder();
      const data = encoder.encode(token);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashedOtp = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

      const supabase = createClient(supabaseUrl, supabaseKey);

      // Concurrency-safe atomic verification RPC enforcing:
      // 1. Cross-OTP temporary lockout (10 failed verification attempts in last 15m)
      // 2. Row-level lock (SELECT ... FOR UPDATE) preventing concurrent race conditions
      // 3. Strict 5-attempt limit per OTP record
      const { data: verifyResult, error: rpcError } = await supabase.rpc('whatsapp_verify_otp_secure', {
        p_mobile: phone,
        p_otp_hash: hashedOtp,
        p_ip: clientIp || null,
      });

      if (rpcError) {
        console.error("[verifyOtp] RPC Error:", JSON.stringify(rpcError));
        return new Response(JSON.stringify({ success: false, error: "Verification system error" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      console.log(`[verifyOtp] Verification RPC Result:`, JSON.stringify({
        success: Boolean(verifyResult?.success),
        code: verifyResult?.code,
        status: verifyResult?.status,
        remaining: verifyResult?.remaining,
        retry_after: verifyResult?.retry_after,
      }));

      if (!verifyResult.success) {
        const responseHeaders: Record<string, string> = {
          ...corsHeaders,
          "Content-Type": "application/json",
        };
        if (verifyResult.retry_after) {
          responseHeaders["Retry-After"] = String(verifyResult.retry_after);
        }
        return new Response(JSON.stringify({
          success: false,
          error: verifyResult.message || "Invalid OTP",
          code: verifyResult.code,
          remaining: verifyResult.remaining,
          retryAfter: verifyResult.retry_after,
        }), {
          status: verifyResult.status || 400,
          headers: responseHeaders,
        });
      }

      // Verification passed atomically in DB. Proceed with Auth session setup.
      const newSecurePassword = crypto.randomUUID();
      let existingUserId = null;

      const raw10Digit = phone.slice(-10);
      const authPhone = `+91${raw10Digit}`;

      // 1. Try public.rms_candidate_profiles (by 10-digit, 91-prefix, or E.164)
      const { data: profile } = await supabase
        .from('rms_candidate_profiles')
        .select('user_id')
        .or(`mobile.eq.${raw10Digit},mobile.eq.91${raw10Digit},mobile.eq.+91${raw10Digit}`)
        .maybeSingle();
      if (profile?.user_id) existingUserId = profile.user_id;

      // 2. Fallback to auth.admin.listUsers pagination if not found in profiles
      if (!existingUserId) {
         let page = 1;
         while (true) {
           const { data: usersData, error: listError } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
           if (listError) {
             console.error("[verifyOtp] listUsers error:", JSON.stringify(listError));
             break;
           }
           if (!usersData || !usersData.users || usersData.users.length === 0) break;
           const user = usersData.users.find(u => {
             const uDigits = (u.phone || '').replace(/\D/g, '').slice(-10);
             return uDigits === raw10Digit;
           });
           if (user) { existingUserId = user.id; break; }
           page++;
         }
      }

      console.log(`[verifyOtp] Existing user lookup completed: found=${Boolean(existingUserId)}`);

      const isNewUser = !existingUserId;
      const defaultSyntheticEmail = `${raw10Digit}@maha-agri.test`;
      const isSyntheticAuthEmail = (emailVal?: string | null) => {
        const lower = String(emailVal || '').trim().toLowerCase();
        return lower.endsWith('@maha-agri.test') || lower.endsWith('@maha-agri-test.internal');
      };
      let loginEmail: string | null = defaultSyntheticEmail;

      if (existingUserId) {
        const { data: existingAuthData } = await supabase.auth.admin.getUserById(existingUserId);
        const currentAuthEmail = existingAuthData?.user?.email || null;
        const canUseSyntheticEmail = !currentAuthEmail || isSyntheticAuthEmail(currentAuthEmail);
        if (currentAuthEmail && !canUseSyntheticEmail) {
          // Preserve real non-synthetic auth email (never overwrite real staff/user emails)
          loginEmail = null;
        } else if (currentAuthEmail && isSyntheticAuthEmail(currentAuthEmail)) {
          loginEmail = currentAuthEmail;
        }

        const updatePayload: Record<string, unknown> = {
          phone: authPhone,
          password: newSecurePassword,
          phone_confirm: true,
        };
        if (canUseSyntheticEmail && loginEmail) {
          updatePayload.email = loginEmail;
          updatePayload.email_confirm = true;
        }

        const { error: updateError } = await supabase.auth.admin.updateUserById(
          existingUserId,
          updatePayload,
        );
        console.log(`[verifyOtp] updateUserById() completed: success=${!updateError}`);
        if (updateError) {
          return new Response(JSON.stringify({ error: updateError.message }), { status: 500, headers: corsHeaders });
        }
      } else {
        const { data: createData, error: createError } = await supabase.auth.admin.createUser({
          phone: authPhone,
          email: defaultSyntheticEmail,
          password: newSecurePassword,
          phone_confirm: true,
          email_confirm: true,
        });
        console.log(`[verifyOtp] createUser() completed: success=${Boolean(createData?.user?.id) && !createError}`);
        if (createError) {
          // If user already exists in auth.users, find and update them safely
          if (createError.message?.toLowerCase().includes('already') || (createError as any).status === 422) {
            let fallbackUserId: string | null = null;
            let fallbackEmail: string | null = null;
            let p = 1;
            while (true) {
              const { data: uData } = await supabase.auth.admin.listUsers({ page: p, perPage: 1000 });
              if (!uData || !uData.users || uData.users.length === 0) break;
              const u = uData.users.find(usr => (usr.phone || '').replace(/\D/g, '').slice(-10) === raw10Digit);
              if (u) {
                fallbackUserId = u.id;
                fallbackEmail = u.email || null;
                break;
              }
              p++;
            }
            if (fallbackUserId) {
              existingUserId = fallbackUserId;
              const canUseFallbackSynthetic = !fallbackEmail || isSyntheticAuthEmail(fallbackEmail);
              loginEmail = canUseFallbackSynthetic ? (fallbackEmail || defaultSyntheticEmail) : null;
              const fbPayload: Record<string, unknown> = {
                phone: authPhone,
                password: newSecurePassword,
                phone_confirm: true,
              };
              if (canUseFallbackSynthetic && loginEmail) {
                fbPayload.email = loginEmail;
                fbPayload.email_confirm = true;
              }
              await supabase.auth.admin.updateUserById(fallbackUserId, fbPayload);
            } else {
              return new Response(JSON.stringify({ error: createError.message }), { status: 500, headers: corsHeaders });
            }
          } else {
            return new Response(JSON.stringify({ error: createError.message }), { status: 500, headers: corsHeaders });
          }
        }
      }

      if (isNewUser) {
        console.log(`[verifyOtp] New user detected (will be returned in response).`);
      }

      // 3. Ensure CRM Visitor Lead exists via Service Role (bypasses RLS)
      let resolvedLeadId: string | null = null;
      let resolvedCandidateId: string | null = null;
      try {
        const { data: existingLead } = await supabase
          .from('crm_leads')
          .select('id, internal_candidate_id')
          .eq('mobile_number', raw10Digit)
          .maybeSingle();

        if (existingLead) {
          resolvedLeadId = existingLead.id;
          resolvedCandidateId = existingLead.internal_candidate_id;
          await supabase
            .from('crm_leads')
            .update({
              otp_verified_at: new Date().toISOString(),
              updated_at: new Date().toISOString()
            })
            .eq('id', existingLead.id);
          console.log('[verifyOtp] Reused existing CRM lead.');
        } else {
          const { data: newLead, error: leadErr } = await supabase
            .from('crm_leads')
            .insert({
              mobile_number: raw10Digit,
              otp_verified_at: new Date().toISOString(),
              lead_source: 'Career Portal'
            })
            .select('id, internal_candidate_id')
            .maybeSingle();

          if (leadErr) {
            console.error(`[verifyOtp] Service-role lead insert error:`, JSON.stringify(leadErr));
          } else if (newLead) {
            resolvedLeadId = newLead.id;
            resolvedCandidateId = newLead.internal_candidate_id;
            console.log('[verifyOtp] Created new CRM visitor lead.');
          }
        }
      } catch (crmErr) {
        console.error(`[verifyOtp] CRM lead ensure exception:`, crmErr);
      }

      return new Response(JSON.stringify({
        success: true,
        password: newSecurePassword,
        loginEmail,
        isNewUser,
        leadId: resolvedLeadId,
        internalCandidateId: resolvedCandidateId
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // PATH B: Manual Template Trigger (Frontend)
    // ==========================================
    if (payload.action === "sendTemplate") {
      if (!supabaseUrl || !supabaseKey) {
        return new Response(JSON.stringify({ success: false, error: "Server credentials missing." }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const authHeader = req.headers.get("Authorization") || "";
      const tokenMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      const token = tokenMatch?.[1]?.trim() || "";
      if (!token) {
        return new Response(JSON.stringify({ success: false, code: "UNAUTHORIZED", error: "Bearer authentication token required." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const phone = normalizeMobile(payload.phone);
      const template = payload.template;
      const variables = payload.variables || [];
      const supabase = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const isWelcomeTemplate = (
        template === "welcome" ||
        template === "welcome_recruitment" ||
        template === "welcome_to_recruitment_portal"
      );

      let callerAuthorized = token === supabaseKey;
      if (!callerAuthorized) {
        const { data: uData, error: uErr } = await supabase.auth.getUser(token);
        if (uErr || !uData?.user?.id) {
          return new Response(JSON.stringify({ success: false, code: "UNAUTHORIZED", error: "Invalid or expired authentication token." }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const callerUser = uData.user;
        const { data: prof } = await supabase
          .from("profiles")
          .select("is_active, role:rbac_roles(key)")
          .eq("id", callerUser.id)
          .maybeSingle();
        const roleKey = String((prof as any)?.role?.key || "").toLowerCase();
        const allowedStaffRoles = [
          "admin",
          "super_admin",
          "root_super_admin",
          "hr",
          "hr_manager",
          "staff",
          "telecaller",
          "crm",
          "officer",
          "director",
          "coordinator",
        ];

        if (prof?.is_active && allowedStaffRoles.includes(roleKey)) {
          callerAuthorized = true;
        } else {
          // Authenticated candidate: allow self-welcome or owned application notification to own verified phone
          const callerPhoneNorm = callerUser.phone ? normalizeMobile(callerUser.phone) : "";
          const { data: candProf } = await supabase
            .from("rms_candidate_profiles")
            .select("id, mobile")
            .eq("user_id", callerUser.id)
            .maybeSingle();
          const profilePhoneNorm = candProf?.mobile ? normalizeMobile(String(candProf.mobile)) : "";
          const matchesOwnPhone = Boolean(phone) && (callerPhoneNorm === phone || profilePhoneNorm === phone);

          if (matchesOwnPhone && isWelcomeTemplate) {
            callerAuthorized = true;
          } else if (matchesOwnPhone && typeof (payload.applicationId || payload.application_id) === "string") {
            const candidateAppId = String(payload.applicationId || payload.application_id).trim();
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidateAppId) && candProf?.id) {
              const { data: ownedApp } = await supabase
                .from("rms_applications")
                .select("id")
                .eq("id", candidateAppId)
                .eq("candidate_id", candProf.id)
                .maybeSingle();
              callerAuthorized = Boolean(ownedApp?.id);
            }
          }
        }
      }

      if (!callerAuthorized) {
        return new Response(JSON.stringify({ success: false, code: "FORBIDDEN", error: "Caller is not authorized to send this WhatsApp template." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ── 24-Hour Cooldown ONLY for Welcome Template ──────────────────────────
      if (isWelcomeTemplate) {
        // 1. Check if a Welcome message was already successfully sent within the last 24 hours
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: recentSent, error: checkError } = await supabase
          .from('whatsapp_message_logs')
          .select('id, sent_at, status')
          .eq('mobile_number', phone)
          .in('template_name', ['welcome', 'welcome_recruitment', 'welcome_to_recruitment_portal'])
          .eq('status', 'sent')
          .gt('sent_at', twentyFourHoursAgo)
          .order('sent_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (checkError) {
          console.error('[sendTemplate:welcome] Error checking cooldown in DB:', JSON.stringify(checkError));
        }

        if (recentSent) {
          console.log(`[sendTemplate:welcome] Cooldown active for ${maskPhoneForLog(phone)}. Last sent at ${recentSent.sent_at}. Skipping send.`);
          return new Response(JSON.stringify({
            success: true,
            skipped: true,
            cooldownActive: true,
            lastSentAt: recentSent.sent_at,
            message: 'Welcome message already sent to this number within the previous 24 hours.'
          }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // 2. Concurrency protection: Check if an in-flight request is already processing within the last 2 minutes
        const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
        const { data: inFlight } = await supabase
          .from('whatsapp_message_logs')
          .select('id, created_at')
          .eq('mobile_number', phone)
          .in('template_name', ['welcome', 'welcome_recruitment', 'welcome_to_recruitment_portal'])
          .eq('status', 'in_flight')
          .gt('created_at', twoMinutesAgo)
          .limit(1)
          .maybeSingle();

        if (inFlight) {
          console.warn(`[sendTemplate:welcome] Concurrent in-flight request detected for ${maskPhoneForLog(phone)}. Skipping duplicate.`);
          return new Response(JSON.stringify({
            success: true,
            skipped: true,
            concurrentRequest: true,
            message: 'A welcome message is currently being dispatched to this number.'
          }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // 3. Insert in-flight reservation lock before calling webhook
        const { data: reservedLog, error: reserveError } = await supabase
          .from('whatsapp_message_logs')
          .insert({
            mobile_number: phone,
            template_name: 'welcome_to_recruitment_portal',
            status: 'in_flight',
            created_at: new Date().toISOString()
          })
          .select('id')
          .single();

        if (reserveError) {
          console.error('[sendTemplate:welcome] Error reserving lock in DB:', JSON.stringify(reserveError));
        }

        const logId = reservedLog?.id;

        // 4. Construct payload for WhatAPI webhook
        const webhookPayload = {
          phone: phone,
          number: phone,
          template: "welcome_to_recruitment_portal",
          data: {},
          otp: "",
          var1: "",
          verificationType: "",
          var2: "",
          message: "welcome_recruitment",
          type: "welcome_recruitment",
          action: "sendTemplate"
        };

        console.log(`[sendTemplate:welcome] Dispatching to webhook for ${maskPhoneForLog(phone)}...`);
        try {
          const webhookResponse = await callWhatApiWebhook(webhookPayload);
          console.log(`[sendTemplate:welcome] Webhook response:`, JSON.stringify(webhookResponse));

          // 5. Provider accepted the request -> Mark as 'sent' with sent_at = now()
          if (logId) {
            await supabase
              .from('whatsapp_message_logs')
              .update({
                status: 'sent',
                sent_at: new Date().toISOString(),
                api_response: webhookResponse || {},
                updated_at: new Date().toISOString()
              })
              .eq('id', logId);
          }

          return new Response(JSON.stringify({ success: true, webhookResponse, sent: true }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        } catch (webhookErr) {
          // 6. Provider failed -> Mark as 'failed', DO NOT mark as 'sent'
          const errMsg = webhookErr instanceof Error ? webhookErr.message : String(webhookErr);
          console.error(`[sendTemplate:welcome] Webhook call failed for ${maskPhoneForLog(phone)}:`, errMsg);

          if (logId) {
            await supabase
              .from('whatsapp_message_logs')
              .update({
                status: 'failed',
                failed: true,
                error_message: errMsg,
                updated_at: new Date().toISOString()
              })
              .eq('id', logId);
          }

          throw webhookErr;
        }
      }

      // ── Other Templates (completely unaffected by welcome cooldown) ─────────
      const canonicalRoute = CANONICAL_ROUTE_ALIASES[String(template || "").trim()] || String(template || "").trim();
      const rawEntityAppId =
        typeof payload.applicationId === "string"
          ? payload.applicationId.trim()
          : (typeof payload.application_id === "string" ? payload.application_id.trim() : "");
      const idempotencyKey =
        buildLogIdempotencyKey(canonicalRoute, {
          explicitKey: typeof payload.idempotencyKey === "string" ? payload.idempotencyKey : "",
          entityId: rawEntityAppId || null,
        }) || "";

      if (idempotencyKey) {
        const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
        const { data: existingLog } = await supabase
          .from("whatsapp_message_logs")
          .select("id, sent_at, message_id, status, created_at")
          .eq("idempotency_key", idempotencyKey)
          .in("status", ["sent", "in_flight"])
          .maybeSingle();
        if (
          existingLog &&
          (existingLog.status === "sent" || (existingLog.status === "in_flight" && String(existingLog.created_at || "") > twoMinutesAgo))
        ) {
          return new Response(JSON.stringify({
            success: true,
            deduplicated: true,
            messageId: existingLog.message_id || null,
          }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }

      const varsObj = variables.reduce((acc: any, val: any, i: number) => ({ ...acc, [`var${i+1}`]: String(val ?? "") }), {});
      const webhookPayload = {
        phone: phone,
        number: phone,
        template: canonicalRoute,
        type: canonicalRoute,
        data: varsObj,
        message: canonicalRoute,
        action: "sendTemplate",
        ...varsObj
      };

      console.log(`[Path B] Final Webhook Payload:`, JSON.stringify(sanitizeLogPayload(webhookPayload)));
      const webhookResponse = await callWhatApiWebhook(webhookPayload);
      console.log(`[Path B] Webhook Response:`, JSON.stringify(webhookResponse));

      const providerMsgId = String(webhookResponse?.message_id || webhookResponse?.id || webhookResponse?.messages?.[0]?.id || "").trim() || null;
      await supabase.from("whatsapp_message_logs").upsert({
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        mobile_number: phone,
        template_name: canonicalRoute,
        variables: varsObj,
        message_id: providerMsgId,
        status: "sent",
        sent_at: new Date().toISOString(),
        api_response: webhookResponse || {},
      }, idempotencyKey ? { onConflict: "idempotency_key" } : undefined);

      if (canonicalRoute === "01_mode_ab_application_receive" && rawEntityAppId) {
        await supabase.from("rms_notification_queue").update({
          status: "cancelled",
          provider_message_id: providerMsgId,
          last_error: "Deduplicated with direct Application Received dispatch",
          processed_at: new Date().toISOString(),
        })
          .eq("entity_id", rawEntityAppId)
          .eq("event_key", "application_received")
          .eq("status", "pending");
      }

      return new Response(JSON.stringify({ success: true, webhookResponse, messageId: providerMsgId }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: issueLetterSigningOtp
    // Server-side OTP issuance for provisional appointment letter signing
    // Authenticated candidate JWT -> service_role RPC rms_issue_letter_signing_otp
    // ==========================================
    if (payload.action === "issueLetterSigningOtp") {
      if (!supabaseUrl || !supabaseKey) {
        return new Response(JSON.stringify({
          success: false,
          code: "SERVER_MISCONFIGURED",
          error: "WhatsApp OTP service credentials are not configured.",
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const authHeader = req.headers.get("Authorization") || "";
      const tokenMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      const token = tokenMatch?.[1]?.trim() || "";

      if (!token) {
        return new Response(JSON.stringify({
          success: false,
          code: "UNAUTHORIZED",
          error: "Bearer authentication token required.",
        }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const supabase = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data: { user }, error: authError } = await supabase.auth.getUser(token);
      if (authError || !user) {
        return new Response(JSON.stringify({
          success: false,
          code: "UNAUTHORIZED",
          error: "Invalid or expired session token.",
        }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Accept canonical snake_case letter_id (and camelCase letterId alias for compatibility)
      const rawLetterId = typeof payload.letter_id === "string"
        ? payload.letter_id.trim()
        : (typeof payload.letterId === "string" ? payload.letterId.trim() : "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLetterId)) {
        return new Response(JSON.stringify({
          success: false,
          code: "INVALID_LETTER_ID",
          error: "Valid provisional letter_id UUID is required.",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const p_channel = payload.channel === "sms" ? "sms" : "whatsapp";
      const { data: rpcResult, error: rpcError } = await supabase.rpc("rms_issue_letter_signing_otp", {
        p_letter_id: rawLetterId,
        p_caller_user_id: user.id,
        p_channel,
      });

      if (rpcError) {
        console.error("[issueLetterSigningOtp] RPC Error:", JSON.stringify(rpcError));
        return new Response(JSON.stringify({
          success: false,
          code: "OTP_ISSUE_RPC_FAILED",
          error: "Failed to create OTP challenge.",
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!rpcResult?.success) {
        const code = String(rpcResult?.code || "OTP_ISSUE_BLOCKED");
        const httpStatus =
          code === "FORBIDDEN" || code === "UNAUTHORIZED"
            ? 403
            : code === "RATE_LIMITED" || code === "COOLDOWN_ACTIVE"
              ? 429
              : 400;
        return new Response(JSON.stringify({
          success: false,
          error: rpcResult?.error || "Unable to issue signing OTP.",
          code,
        }), {
          status: httpStatus,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const formattedPhone = normalizeMobile(String(rpcResult.candidate_mobile || ""));
      const maskedMobile = formattedPhone.length >= 4 ? `******${formattedPhone.slice(-4)}` : null;
      const otpCode = rpcResult.otp_code;
      const webhookPayload = {
        phone: formattedPhone,
        number: formattedPhone,
        template: OTP_LETTER_SIGNING_TEMPLATE,
        data: { otp: otpCode },
        otp: otpCode,
        var1: otpCode,
        verificationType: "Provisional Letter Signing",
        var2: "Provisional Letter Signing",
        message: OTP_LETTER_SIGNING_ROUTE,
        type: OTP_LETTER_SIGNING_ROUTE,
        action: "issueLetterSigningOtp",
      };

      try {
        await callWhatApiWebhook(webhookPayload);
      } catch (webhookErr) {
        const errMsg = webhookErr instanceof Error ? webhookErr.message : String(webhookErr);
        console.error("[issueLetterSigningOtp] WhatsApp delivery failed:", errMsg);
        // Fail closed on transport failure so candidate is prompted to retry cleanly
        return new Response(JSON.stringify({
          success: false,
          code: "WHATSAPP_DELIVERY_FAILED",
          error: "Failed to deliver WhatsApp OTP to registered mobile number. Please try again.",
        }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Never return plaintext OTP in HTTP response
      return new Response(JSON.stringify({
        success: true,
        challenge_id: rpcResult.challenge_id,
        expires_at: rpcResult.expires_at,
        letter_number: rpcResult.letter_number,
        masked_mobile: maskedMobile,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: sendInterviewInvitation
    // Authenticated HR/Admin JWT -> caller RPC rms_send_interview_invitation
    // -> WhatAPI dispatch -> service_role RPC rms_confirm_interview_invitation_delivery
    // ==========================================
    if (payload.action === "sendInterviewInvitation") {
      if (!supabaseUrl || !supabaseKey) {
        return new Response(JSON.stringify({
          success: false,
          code: "SERVER_MISCONFIGURED",
          error: "WhatsApp service credentials are not configured.",
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const authHeader = req.headers.get("Authorization") || "";
      const tokenMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      const token = tokenMatch?.[1]?.trim() || "";

      if (!token) {
        return new Response(JSON.stringify({
          success: false,
          code: "UNAUTHORIZED",
          error: "Bearer authentication token required.",
        }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const serviceClient = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data: { user }, error: authError } = await serviceClient.auth.getUser(token);
      if (authError || !user) {
        return new Response(JSON.stringify({
          success: false,
          code: "UNAUTHORIZED",
          error: "Invalid or expired session token.",
        }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rawApplicationId = typeof payload.application_id === "string"
        ? payload.application_id.trim()
        : (typeof payload.applicationId === "string" ? payload.applicationId.trim() : "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawApplicationId)) {
        return new Response(JSON.stringify({
          success: false,
          code: "INVALID_APPLICATION_ID",
          error: "Valid application_id UUID is required.",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const p_notes = typeof payload.notes === "string"
        ? payload.notes.trim() || null
        : (typeof payload.remarks === "string" ? payload.remarks.trim() || null : null);

      // Invoke rms_send_interview_invitation under the caller's JWT so is_hr_or_admin() & auth.uid() execute strictly as caller
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || supabaseKey;
      const callerClient = createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
        global: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      });

      const { data: rpcResult, error: rpcError } = await callerClient.rpc("rms_send_interview_invitation", {
        p_application_id: rawApplicationId,
        p_notes,
      });

      if (rpcError) {
        console.error("[sendInterviewInvitation] RPC Error:", JSON.stringify(rpcError));
        const status = rpcError.code === "42501" ? 403 : 400;
        return new Response(JSON.stringify({
          success: false,
          code: rpcError.code || "INVITATION_RPC_FAILED",
          error: rpcError.message || "Failed to queue interview invitation.",
        }), {
          status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!rpcResult || rpcResult.success === false) {
        return new Response(JSON.stringify({
          success: false,
          code: rpcResult?.code || "INVITATION_REJECTED",
          error: rpcResult?.error || "Unable to issue interview invitation.",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const formattedPhone = normalizeMobile(String(rpcResult.candidate_mobile || ""));
      if (!formattedPhone || formattedPhone.length < 12) {
        await serviceClient.rpc("rms_confirm_interview_invitation_delivery", {
          p_invitation_id: rpcResult.invitation_id,
          p_whatsapp_message_id: null,
          p_delivered: false,
          p_error: "Candidate mobile number is invalid or missing.",
        });
        return new Response(JSON.stringify({
          success: false,
          code: "INVALID_MOBILE",
          error: "Candidate mobile number is missing or invalid.",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const bookingUrl = typeof payload.booking_url === "string" && payload.booking_url.trim()
        ? payload.booking_url.trim()
        : `${Deno.env.get("CAREERS_PORTAL_URL") || "https://careers.mahaagri.in"}/candidate/interviews`;

      const { data: appMeta } = await serviceClient
        .from("rms_applications")
        .select("application_number")
        .eq("id", rawApplicationId)
        .maybeSingle();

      const applicationNumber = String(appMeta?.application_number || "");
      const expirySource = rpcResult.expires_at ? new Date(rpcResult.expires_at) : new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
      const defaultExpiryLabel =
        (Number.isNaN(expirySource.getTime()) ? new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) : expirySource).toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
          timeZone: "Asia/Kolkata",
        }) + " IST";

      const webhookPayload = {
        phone: formattedPhone,
        number: formattedPhone,
        template: "08_mode_ab_interview_slot_booking_invitation",
        message: "08_mode_ab_interview_slot_booking_invitation",
        type: "08_mode_ab_interview_slot_booking_invitation",
        data: {
          candidate_name: rpcResult.candidate_name || "Candidate",
          job_title: rpcResult.job_title || "Position",
          application_number: applicationNumber,
          expires_at: defaultExpiryLabel,
          booking_url: bookingUrl,
        },
        var1: rpcResult.candidate_name || "Candidate",
        var2: rpcResult.job_title || "Position",
        var3: applicationNumber,
        var4: defaultExpiryLabel,
        action: "sendInterviewInvitation",
      };

      let webhookResp: any = null;
      try {
        webhookResp = await callWhatApiWebhook(webhookPayload);
      } catch (webhookErr) {
        const errMsg = webhookErr instanceof Error ? webhookErr.message : String(webhookErr);
        console.error("[sendInterviewInvitation] WhatsApp delivery failed:", errMsg);
        await serviceClient.from("whatsapp_message_logs").upsert({
          idempotency_key: `invite_${rpcResult.invitation_id}`,
          mobile_number: formattedPhone,
          template_name: "interview_invitation",
          variables: webhookPayload.data,
          status: "failed",
          failed: true,
          error_message: errMsg,
        }, { onConflict: "idempotency_key" });

        await serviceClient.rpc("rms_confirm_interview_invitation_delivery", {
          p_invitation_id: rpcResult.invitation_id,
          p_whatsapp_message_id: null,
          p_delivered: false,
          p_error: errMsg,
        });
        return new Response(JSON.stringify({
          success: false,
          code: "WHATSAPP_DELIVERY_FAILED",
          invitation_id: rpcResult.invitation_id,
          error: "Failed to deliver WhatsApp Interview Invitation. Automatic retry has been scheduled.",
        }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const providerMsgId = String(
        webhookResp?.message_id || webhookResp?.id || webhookResp?.messages?.[0]?.id || ""
      ).trim() || null;

      await serviceClient.from("whatsapp_message_logs").upsert({
        idempotency_key: `invite_${rpcResult.invitation_id}`,
        mobile_number: formattedPhone,
        template_name: "interview_invitation",
        variables: webhookPayload.data,
        message_id: providerMsgId,
        status: "sent",
        sent_at: new Date().toISOString(),
        api_response: webhookResp || {},
      }, { onConflict: "idempotency_key" });

      const { data: confirmResult, error: confirmError } = await serviceClient.rpc(
        "rms_confirm_interview_invitation_delivery",
        {
          p_invitation_id: rpcResult.invitation_id,
          p_whatsapp_message_id: providerMsgId,
          p_delivered: true,
          p_error: null,
        }
      );

      if (confirmError || !confirmResult || confirmResult.success === false) {
        console.error(
          "[sendInterviewInvitation] Confirmation RPC error:",
          JSON.stringify(confirmError || confirmResult || { error: "Unknown confirmation failure" })
        );
        return new Response(JSON.stringify({
          success: false,
          code: "CONFIRMATION_FAILED",
          invitation_id: rpcResult.invitation_id,
          error: confirmResult?.error || "WhatsApp message sent, but invitation status update failed.",
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({
        success: true,
        invitation_id: rpcResult.invitation_id,
        invite_token: rpcResult.invite_token,
        expires_at: confirmResult?.expires_at || null,
        invitation_status: "sent",
        screening_status: "shortlisted",
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: processNotificationQueue
    // Runs invitation approaching-expiry reminders, auto-resends, retry backoff & outbox dispatch
    // ==========================================
    if (payload.action === "processNotificationQueue") {
      if (!supabaseUrl || !supabaseKey) {
        return new Response(JSON.stringify({ success: false, error: "Server credentials missing." }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const authHeader = req.headers.get("Authorization") || "";
      const bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
      const serviceClient = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      let authorized = bearer === supabaseKey;
      if (!authorized && bearer) {
        const { data: uData } = await serviceClient.auth.getUser(bearer);
        if (uData?.user?.id) {
          const { data: prof } = await serviceClient
            .from("profiles")
            .select("is_active, role:rbac_roles(key)")
            .eq("id", uData.user.id)
            .maybeSingle();
          const roleKey = (prof as any)?.role?.key;
          authorized = Boolean(prof?.is_active && ["admin", "super_admin", "hr", "hr_manager"].includes(roleKey));
        }
      }
      if (!authorized) {
        return new Response(JSON.stringify({ success: false, error: "Unauthorized scheduler invocation." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const batchSize = Math.min(50, Math.max(1, Number(payload.batchSize || 20)));
      const { data: autoRes } = await serviceClient.rpc("rms_process_invitation_automation", {
        p_reminder_hours_before: Number(payload.reminderHoursBefore || 24),
        p_batch_limit: batchSize,
      });

      const { data: batchRes } = await serviceClient.rpc("rms_process_notification_batch", {
        p_batch_size: batchSize,
      });

      const items = Array.isArray(batchRes?.items) ? batchRes.items : [];
      const { sentCount, failedCount } = await dispatchQueueItems(serviceClient, items);

      return new Response(JSON.stringify({
        success: true,
        automation: autoRes || null,
        dispatched: sentCount,
        failed: failedCount,
        claimed: items.length,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: deliveryWebhook
    // Updates actual WhatsApp delivery status from provider callbacks
    // ==========================================
    if (payload.action === "deliveryWebhook") {
      const expectedToken = (Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || Deno.env.get("WHATAPI_API_KEY") || "").trim();
      const providedToken = (req.headers.get("x-webhook-token") || req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "").trim();
      if (!expectedToken || !providedToken || providedToken !== expectedToken) {
        return new Response(JSON.stringify({ success: false, error: "Invalid webhook token." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rawStatus = String(payload.status || "").toLowerCase();
      const allowedStatuses = new Set(["queued", "sent", "delivered", "read", "failed", "retry_scheduled", "expired"]);
      if (!allowedStatuses.has(rawStatus)) {
        return new Response(JSON.stringify({ success: false, error: "Unsupported delivery status." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const messageId = String(payload.message_id || payload.messageId || "").trim();
      if (!messageId) {
        return new Response(JSON.stringify({ success: false, error: "message_id is required." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const serviceClient = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const nowIso = new Date().toISOString();

      await serviceClient.from("whatsapp_message_logs").update({
        status: rawStatus === "retry_scheduled" ? "failed" : rawStatus,
        delivered: rawStatus === "delivered" || rawStatus === "read",
        read: rawStatus === "read",
        failed: rawStatus === "failed",
        delivered_at: rawStatus === "delivered" ? nowIso : undefined,
        read_at: rawStatus === "read" ? nowIso : undefined,
        error_message: payload.error || undefined,
      }).eq("message_id", messageId);

      await serviceClient.from("rms_notification_queue").update({
        delivery_status: rawStatus,
        delivered_at: rawStatus === "delivered" ? nowIso : undefined,
        read_at: rawStatus === "read" ? nowIso : undefined,
        last_error: payload.error || undefined,
      }).eq("provider_message_id", messageId);

      if (["sent", "delivered", "read", "failed", "retry_scheduled", "expired"].includes(rawStatus)) {
        await serviceClient.from("rms_interview_invitations").update({
          status: rawStatus,
          delivered_at: rawStatus === "delivered" ? nowIso : undefined,
          read_at: rawStatus === "read" ? nowIso : undefined,
          delivery_error: payload.error || undefined,
          updated_at: nowIso,
        }).eq("whatsapp_message_id", messageId);
      }

      return new Response(JSON.stringify({ success: true, message_id: messageId, status: rawStatus }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: dispatchEntityNotification
    // Dispatches immediately due queued WhatsApp notifications for an application
    // Owned by authenticated candidate OR executed by active HR/Admin staff
    // ==========================================
    if (payload.action === "dispatchEntityNotification") {
      if (!supabaseUrl || !supabaseKey) {
        return new Response(JSON.stringify({ success: false, error: "Server credentials missing." }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const authHeader = req.headers.get("Authorization") || "";
      const tokenMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      const token = tokenMatch?.[1]?.trim() || "";
      if (!token) {
        return new Response(JSON.stringify({ success: false, error: "Bearer authentication token required." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rawAppId = typeof payload.application_id === "string"
        ? payload.application_id.trim()
        : (typeof payload.applicationId === "string" ? payload.applicationId.trim() : "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAppId)) {
        return new Response(JSON.stringify({ success: false, error: "Valid application_id UUID is required." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const serviceClient = createClient(supabaseUrl, supabaseKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      let authorized = token === supabaseKey;
      let userId: string | null = null;
      if (!authorized) {
        const { data: uData, error: uErr } = await serviceClient.auth.getUser(token);
        if (uErr || !uData?.user?.id) {
          return new Response(JSON.stringify({ success: false, error: "Unauthorized." }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        userId = uData.user.id;
        const { data: prof } = await serviceClient
          .from("profiles")
          .select("is_active, role:rbac_roles(key)")
          .eq("id", userId)
          .maybeSingle();
        const roleKey = (prof as any)?.role?.key;
        if (prof?.is_active && ["admin", "super_admin", "hr", "hr_manager"].includes(roleKey)) {
          authorized = true;
        } else {
          const { data: ownedApp } = await serviceClient
            .from("rms_applications")
            .select("id, candidate:rms_candidate_profiles!inner(user_id)")
            .eq("id", rawAppId)
            .eq("candidate.user_id", userId)
            .maybeSingle();
          authorized = Boolean(ownedApp?.id);
        }
      }

      if (!authorized) {
        return new Response(JSON.stringify({ success: false, error: "Forbidden." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: appBookings } = await serviceClient
        .from("rms_interview_bookings")
        .select("id")
        .eq("application_id", rawAppId);
      const bookingIds = (appBookings || []).map((b: any) => b.id).filter(Boolean);

      const orParts = [`entity_id.eq.${rawAppId}`];
      if (bookingIds.length > 0) {
        orParts.push(`booking_id.in.(${bookingIds.join(",")})`);
      }

      const nowIso = new Date().toISOString();
      const { data: pendingRows } = await serviceClient
        .from("rms_notification_queue")
        .select("id, event_key, recipient_mobile, template_key, payload, booking_id, entity_id, scheduled_for, attempts")
        .eq("status", "pending")
        .lte("scheduled_for", nowIso)
        .or(orParts.join(","))
        .order("scheduled_for", { ascending: true })
        .limit(10);

      const claimedItems: any[] = [];
      for (const row of pendingRows || []) {
        const { data: claimed } = await serviceClient
          .from("rms_notification_queue")
          .update({
            status: "processing",
            attempts: Number(row.attempts || 0) + 1,
          })
          .eq("id", row.id)
          .eq("status", "pending")
          .select("id")
          .maybeSingle();

        if (claimed?.id) {
          claimedItems.push({
            queue_id: row.id,
            event_key: row.event_key,
            recipient_mobile: row.recipient_mobile,
            template_key: row.template_key,
            payload: row.payload,
            booking_id: row.booking_id,
            entity_id: row.entity_id,
          });
        }
      }

      const { sentCount, failedCount } = await dispatchQueueItems(serviceClient, claimedItems);
      return new Response(JSON.stringify({
        success: true,
        claimed: claimedItems.length,
        dispatched: sentCount,
        failed: failedCount,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Unrecognized payload
    return new Response(JSON.stringify({ error: "Unrecognized payload format" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
