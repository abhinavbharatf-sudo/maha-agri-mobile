/**
 * MAHA-AGRI Platform — WhatsApp Unified Service
 * Production-Safe WhatsApp API Dispatcher
 *
 * Prevents silent mock fallbacks in production.
 * Throws explicit configuration errors when WhatsApp API credentials are missing.
 */

import { supabase, candidateSupabase } from '../lib/supabase/client';
import env from '../lib/config/env';
import {
  WHATSAPP_TEMPLATE_SLUGS,
  buildTemplateVariables,
} from './whatsappTemplates';

export interface DirectOtpResult {
  success: boolean;
  error?: string;
  configError?: boolean;
  skipped?: boolean;
  cooldownActive?: boolean;
  concurrentRequest?: boolean;
  lastSentAt?: string;
  sent?: boolean;
}

/**
 * Normalizes an Indian mobile number to the format expected by the backend
 */
function getWhatsAppFormattedPhone(phone: string): string {
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10) cleaned = '91' + cleaned;
  else if (cleaned.length === 11 && cleaned.startsWith('0')) cleaned = '91' + cleaned.substring(1);
  return cleaned;
}

/**
 * Checks if WhatsApp credentials and environment configuration are valid
 */
function validateWhatsAppCredentials(): { valid: boolean; error?: string } {
  const supabaseUrl = env.supabaseUrl;
  const anonKey = env.supabaseAnonKey;

  if (!supabaseUrl || supabaseUrl.includes('placeholder') || !anonKey || anonKey.includes('placeholder')) {
    const errorMsg = 'WhatsApp API Error: Supabase URL or Anon Key is missing in environment variables.';
    console.error(`[WhatsApp Service CONFIGURATION ERROR] ${errorMsg}`);
    return { valid: false, error: errorMsg };
  }

  return { valid: true };
}

/**
 * Universal internal helper to call the Supabase Edge Function with Strict Error Guard
 */
async function callEdgeFunction(
  phone: string,
  templateName: string,
  variables: string[] = [],
  options?: { idempotencyKey?: string; applicationId?: string },
): Promise<DirectOtpResult> {
  // Strict Credential Guard for BUG 2 Fix
  const credCheck = validateWhatsAppCredentials();
  if (!credCheck.valid) {
    return {
      success: false,
      configError: true,
      error: credCheck.error || 'WhatsApp API configuration error.'
    };
  }

  try {
    const payload: Record<string, unknown> = {
      action: 'sendTemplate',
      phone,
      template: templateName,
      type: templateName,
      variables,
    };
    if (options?.idempotencyKey) payload.idempotencyKey = options.idempotencyKey;
    if (options?.applicationId) payload.applicationId = options.applicationId;

    let sessionToken = '';
    try {
      const candSess = (await candidateSupabase.auth.getSession()).data.session;
      sessionToken = candSess?.access_token || '';
      if (!sessionToken) {
        const staffSess = (await supabase.auth.getSession()).data.session;
        sessionToken = staffSess?.access_token || '';
      }
    } catch {
      // Proceed cleanly; Edge Function enforces caller authentication
    }

    console.log(`[WhatsApp Service] Invoking live API for template '${templateName}'.`);

    // Invoke edge function with authenticated caller Bearer token
    const { data, error } = await supabase.functions.invoke('whatsapp', {
      body: payload,
      ...(sessionToken ? { headers: { Authorization: `Bearer ${sessionToken}` } } : {}),
    });

    if (error) {
      console.error('[WhatsApp Service API ERROR]:', error.message);
      return {
        success: false,
        error: `WhatsApp API Error: ${error.message}`
      };
    }

    if (!data?.success) {
      console.error('[WhatsApp Service DISPATCH FAILED]:', data?.error);
      return {
        success: false,
        error: data?.error || 'WhatsApp message dispatch failed on backend API.'
      };
    }

    console.log('[WhatsApp Service REAL DISPATCH SUCCESS]:', {
      success: Boolean(data?.success),
      sent: Boolean(data?.sent),
      skipped: Boolean(data?.skipped),
      cooldownActive: Boolean(data?.cooldownActive),
    });
    return {
      success: true,
      skipped: data?.skipped,
      cooldownActive: data?.cooldownActive,
      concurrentRequest: data?.concurrentRequest,
      lastSentAt: data?.lastSentAt,
      sent: data?.sent,
    };
  } catch (err) {
    const errorDetail = err instanceof Error ? err.message : String(err);
    console.error('[WhatsApp Service NETWORK ERROR]:', errorDetail);
    return {
      success: false,
      error: `WhatsApp Gateway Unreachable: ${errorDetail}`
    };
  }
}

/**
 * Checks server-side (Supabase) if the 24-hour cooldown is currently active
 * for the given phone number for the Welcome message.
 */
export async function isWelcomeMessageInCooldown(phone: string): Promise<boolean> {
  if (!phone?.trim()) return false;
  const recipient = getWhatsAppFormattedPhone(phone);
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  try {
    const candSess = (await candidateSupabase.auth.getSession()).data.session;
    const client = candSess ? candidateSupabase : supabase;
    const { data, error } = await client
      .from('whatsapp_message_logs' as never)
      .select('id, sent_at')
      .eq('mobile_number', recipient)
      .in('template_name', ['welcome', 'welcome_recruitment', 'welcome_to_recruitment_portal'])
      .eq('status', 'sent')
      .gt('sent_at', twentyFourHoursAgo)
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[isWelcomeMessageInCooldown] Check error, falling back to server dispatch:', error.message);
      return false;
    }

    return !!data;
  } catch (err) {
    console.warn('[isWelcomeMessageInCooldown] Exception checking cooldown:', err);
    return false;
  }
}

/**
 * Send a WhatsApp OTP message (Trigger 3: Continue to Application / OTP #2)
 */
export async function sendDirectOtp(phone: string, otp: string): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };
  if (!otp?.trim()) return { success: false, error: 'OTP code is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  return callEdgeFunction(recipient, 'otp', [otp.trim()]);
}

/**
 * Send the "welcome" template (Trigger 2: After successful OTP #1 verification)
 */
export async function sendWelcomeTemplate(phone: string): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  return callEdgeFunction(recipient, 'welcome', []);
}

/**
 * Send the application submitted confirmation template (`01_mode_ab_application_receive`).
 */
export async function sendApplicationSubmittedTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  applicationNumber: string,
  department = 'MAHA-AGRI',
  submissionDate?: string | Date,
  idempotencyKey?: string,
  applicationId?: string,
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED, {
    candidate_name: candidateName,
    application_number: applicationNumber,
    job_title: jobTitle,
    department,
    submission_date: submissionDate ?? new Date(),
  });
  const canonicalKey =
    idempotencyKey ||
    (applicationId
      ? `${WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED}:${applicationId}`
      : applicationNumber
      ? `${WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED}:num:${applicationNumber}`
      : undefined);
  return callEdgeFunction(
    recipient,
    WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED,
    vars,
    { idempotencyKey: canonicalKey, applicationId },
  );
}

/**
 * Send Mode B HR Screening under-review notification (`02_mode_b_application_under_review`).
 */
export async function sendApplicationUnderReviewTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  applicationNumber: string,
  idempotencyKey?: string,
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };
  const recipient = getWhatsAppFormattedPhone(phone);
  const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.APPLICATION_UNDER_REVIEW, {
    candidate_name: candidateName,
    job_title: jobTitle,
    application_number: applicationNumber,
  });
  return callEdgeFunction(
    recipient,
    WHATSAPP_TEMPLATE_SLUGS.APPLICATION_UNDER_REVIEW,
    vars,
    { idempotencyKey: idempotencyKey || (applicationNumber ? `app_under_review_${applicationNumber}` : undefined) },
  );
}

/**
 * Send the interview confirmed confirmation template (`09_mode_ab_interview_slot_booking_confirmation`).
 */
export async function sendInterviewConfirmedTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  date: string,
  time: string,
  applicationNumberOrVenue: string,
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_BOOKING_CONFIRMED, {
    candidate_name: candidateName,
    job_title: jobTitle,
    application_number: applicationNumberOrVenue,
    interview_date: date,
    interview_time: time,
  });
  return callEdgeFunction(recipient, WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_BOOKING_CONFIRMED, vars);
}

/**
 * Send automated interview reminder (uses `10_mode_ab_interview_reminder_24_hours` or `11_mode_ab_interview_joining_link`).
 */
export async function sendInterviewReminderTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  date: string,
  time: string,
  reminderType: '1-day' | '3-hour' | '10-minute',
  meetLink: string,
  applicationNumber = 'N/A',
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  if (reminderType === '1-day') {
    const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REMINDER_24H, {
      candidate_name: candidateName,
      job_title: jobTitle,
      application_number: applicationNumber,
      interview_date: date,
      interview_time: time,
    });
    return callEdgeFunction(recipient, WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REMINDER_24H, vars);
  }
  const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_JOINING_LINK, {
    candidate_name: candidateName,
    job_title: jobTitle,
    application_number: applicationNumber,
    interview_date: date,
    interview_time: time,
    meet_link: meetLink || 'Available in Candidate Dashboard',
  });
  return callEdgeFunction(recipient, WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_JOINING_LINK, vars);
}

/**
 * Send reschedule confirmation template (`12_mode_ab_interview_rescheduled_confirmation`).
 */
export async function sendRescheduleConfirmedTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  newDate: string,
  newTime: string,
  applicationNumber = 'N/A',
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  const vars = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_RESCHEDULED, {
    candidate_name: candidateName,
    job_title: jobTitle,
    application_number: applicationNumber,
    new_date: newDate,
    new_time: newTime,
  });
  return callEdgeFunction(recipient, WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_RESCHEDULED, vars);
}

/**
 * Dispatches any immediately due (`scheduled_for <= now()`) rows in `public.rms_notification_queue`
 * for the given `applicationId` via the hardened `dispatchEntityNotification` Edge action.
 * Authenticated as either the owning candidate OR active HR/Admin staff. Non-blocking safe helper.
 */
export async function dispatchEntityNotifications(
  applicationId: string,
  explicitAccessToken?: string,
): Promise<DirectOtpResult & { dispatched?: number; failed?: number }> {
  const credCheck = validateWhatsAppCredentials();
  if (!credCheck.valid) {
    return {
      success: false,
      configError: true,
      error: credCheck.error || 'WhatsApp API configuration error.',
    };
  }
  if (!applicationId?.trim()) {
    return { success: false, error: 'applicationId is required.' };
  }

  let token = explicitAccessToken?.trim() || '';
  if (!token) {
    try {
      const candSess = (await candidateSupabase.auth.getSession()).data.session;
      token = candSess?.access_token || '';
      if (!token) {
        const staffSess = (await supabase.auth.getSession()).data.session;
        token = staffSess?.access_token || '';
      }
    } catch {
      // Fallback handled below
    }
  }

  if (!token) {
    return { success: false, error: 'Authenticated session token required.' };
  }

  try {
    const endpoint = `${env.supabaseUrl.replace(/\/$/, '')}/functions/v1/whatsapp`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: env.supabaseAnonKey,
      },
      body: JSON.stringify({
        action: 'dispatchEntityNotification',
        application_id: applicationId.trim(),
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success === false) {
      return {
        success: false,
        error: data?.error || `Entity notification dispatch failed (HTTP ${response.status})`,
      };
    }
    return {
      success: true,
      sent: (data?.dispatched ?? 0) > 0,
      dispatched: data?.dispatched ?? 0,
      failed: data?.failed ?? 0,
    };
  } catch (err) {
    const errorDetail = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: `WhatsApp Gateway Unreachable: ${errorDetail}`,
    };
  }
}

/**
 * Send provisional appointment letter issued notification with 3-day deadline notice
 */
export async function sendProvisionalLetterIssuedTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  signingDeadlineFormatted: string,
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  return callEdgeFunction(recipient, 'provisional_appointment_issued', [
    candidateName,
    jobTitle,
    signingDeadlineFormatted
  ]);
}

/**
 * Send onboarding fee payment window open notification with 7-day countdown notice
 */
export async function sendOnboardingPaymentWindowTemplate(
  phone: string,
  candidateName: string,
  jobTitle: string,
  amount: string,
  paymentDeadlineFormatted: string,
): Promise<DirectOtpResult> {
  if (!phone?.trim()) return { success: false, error: 'Phone number is required.' };

  const recipient = getWhatsAppFormattedPhone(phone);
  return callEdgeFunction(recipient, 'onboarding_payment_window', [
    candidateName,
    jobTitle,
    amount,
    paymentDeadlineFormatted
  ]);
}

export interface SendInterviewInvitationPayload {
  applicationId: string;
  notes?: string;
  bookingUrl?: string;
  accessToken?: string;
}

export interface SendInterviewInvitationResponse extends DirectOtpResult {
  invitation_id?: string;
  invite_token?: string;
  expires_at?: string | null;
  invitation_status?: string;
  screening_status?: string;
}

/**
 * Dispatches an HR/Admin authenticated WhatsApp Interview Invitation via the `whatsapp` Edge Function.
 * Enforces fail-closed credential and Bearer JWT checks.
 */
export async function sendInterviewInvitationAction(
  payload: SendInterviewInvitationPayload
): Promise<SendInterviewInvitationResponse> {
  const credCheck = validateWhatsAppCredentials();
  if (!credCheck.valid) {
    return {
      success: false,
      configError: true,
      error: credCheck.error || 'WhatsApp API configuration error.',
    };
  }

  if (!payload.accessToken) {
    return {
      success: false,
      error: 'HR or Admin authentication token is required to dispatch an interview invitation.',
    };
  }

  try {
    const endpoint = `${env.supabaseUrl.replace(/\/$/, '')}/functions/v1/whatsapp`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${payload.accessToken}`,
        apikey: env.supabaseAnonKey,
      },
      body: JSON.stringify({
        action: 'sendInterviewInvitation',
        application_id: payload.applicationId,
        notes: payload.notes || null,
        booking_url: payload.bookingUrl || undefined,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success === false) {
      return {
        success: false,
        error: data?.error || `Interview invitation dispatch failed (HTTP ${response.status})`,
      };
    }

    return {
      success: true,
      sent: true,
      invitation_id: data?.invitation_id,
      invite_token: data?.invite_token,
      expires_at: data?.expires_at ?? null,
      invitation_status: data?.invitation_status,
      screening_status: data?.screening_status,
    };
  } catch (err) {
    const errorDetail = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: `WhatsApp Gateway Unreachable: ${errorDetail}`,
    };
  }
}
