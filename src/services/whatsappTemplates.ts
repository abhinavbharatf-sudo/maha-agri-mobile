/**
 * Canonical registry of Meta-approved WhatAPI WhatsApp templates and positional
 * variable formatters for the MAHA-AGRI Recruitment Portal (Mode A & Mode B).
 *
 * Keep template slugs and positional var1..varN order synchronized 1:1 with:
 *   - WhatAPI Workflow `6b1b7597a192b0aa864337fd` (Basic Router `{{1.type}}`)
 *   - `supabase/functions/whatsapp/index.ts`
 *   - `public.rms_notification_queue` triggers
 */

export const WHATSAPP_TEMPLATE_SLUGS = {
  OTP: 'otp',
  OTP_META_TEMPLATE: 'abf_recruitment_otp_verification',
  WELCOME_ROUTER_TYPE: 'welcome_recruitment',
  WELCOME: 'welcome_to_recruitment_portal',
  APPLICATION_RECEIVED: '01_mode_ab_application_receive',
  APPLICATION_UNDER_REVIEW: '02_mode_b_application_under_review',
  PAYMENT_PENDING_REMINDER: '03_mode_ab_payment_pending_reminder',
  PAYMENT_SUCCESSFUL: '04_mode_ab_payment_successful_confirmation',
  PAYMENT_FAILED: '05_mode_ab_payment_failed_notification',
  HR_SHORTLISTED: '06_mode_b_hr_shortlisted',
  HR_NOT_SHORTLISTED: '07_mode_b_hr_not_shortlisted',
  INTERVIEW_INVITATION: '08_mode_ab_interview_slot_booking_invitation',
  INTERVIEW_BOOKING_CONFIRMED: '09_mode_ab_interview_slot_booking_confirmation',
  INTERVIEW_REMINDER_24H: '10_mode_ab_interview_reminder_24_hours',
  INTERVIEW_JOINING_LINK: '11_mode_ab_interview_joining_link',
  INTERVIEW_RESCHEDULED: '12_mode_ab_interview_rescheduled_confirmation',
  INTERVIEW_REATTEMPT_APPROVED: '13_mode_ab_interview_reattempt_approved',
  FINAL_SELECTED: '14_mode_ab_final_selection_confirmation',
  FINAL_NOT_SELECTED: '15_mode_ab_final_not_selected_notification',
} as const;

export type CanonicalWhatsAppRouteType =
  | typeof WHATSAPP_TEMPLATE_SLUGS.OTP
  | typeof WHATSAPP_TEMPLATE_SLUGS.WELCOME_ROUTER_TYPE
  | typeof WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED
  | typeof WHATSAPP_TEMPLATE_SLUGS.APPLICATION_UNDER_REVIEW
  | typeof WHATSAPP_TEMPLATE_SLUGS.PAYMENT_PENDING_REMINDER
  | typeof WHATSAPP_TEMPLATE_SLUGS.PAYMENT_SUCCESSFUL
  | typeof WHATSAPP_TEMPLATE_SLUGS.PAYMENT_FAILED
  | typeof WHATSAPP_TEMPLATE_SLUGS.HR_SHORTLISTED
  | typeof WHATSAPP_TEMPLATE_SLUGS.HR_NOT_SHORTLISTED
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_INVITATION
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_BOOKING_CONFIRMED
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REMINDER_24H
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_JOINING_LINK
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_RESCHEDULED
  | typeof WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REATTEMPT_APPROVED
  | typeof WHATSAPP_TEMPLATE_SLUGS.FINAL_SELECTED
  | typeof WHATSAPP_TEMPLATE_SLUGS.FINAL_NOT_SELECTED;

export function formatIstDate(input?: string | Date | null, fallback = 'Scheduled Date'): string {
  if (!input) return fallback;
  const parsed = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(parsed.getTime())) return String(input).trim() || fallback;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export function formatIstDateTime(input?: string | Date | null, fallback = 'Within Validity Window'): string {
  if (!input) return fallback;
  const parsed = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(parsed.getTime())) return String(input).trim() || fallback;
  return (
    parsed.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }) + ' IST'
  );
}

export function formatFeeAmount(amount: number | string | null | undefined): string {
  const num = Number(amount);
  if (Number.isFinite(num) && num > 0) {
    return `Rs. ${num.toLocaleString('en-IN')}`;
  }
  const str = String(amount ?? '').trim();
  return str || 'Applicable Fee';
}

export function buildTemplateVariables(
  routeType: CanonicalWhatsAppRouteType,
  p: Record<string, unknown>,
): string[] {
  const str = (key: string, fallback = '') => {
    const val = p[key];
    if (val === null || val === undefined) return fallback;
    const s = String(val).trim();
    return s || fallback;
  };

  switch (routeType) {
    case WHATSAPP_TEMPLATE_SLUGS.OTP:
      return [str('otp') || str('var1')];
    case WHATSAPP_TEMPLATE_SLUGS.WELCOME_ROUTER_TYPE:
      return [];
    case WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED:
      return [
        str('candidate_name', 'Candidate'),
        str('application_number', 'Pending Reference'),
        str('job_title', 'Recruitment Position'),
        str('department', 'MAHA-AGRI'),
        formatIstDate(p.submission_date as string | undefined, formatIstDate(new Date())),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.APPLICATION_UNDER_REVIEW:
    case WHATSAPP_TEMPLATE_SLUGS.HR_NOT_SHORTLISTED:
    case WHATSAPP_TEMPLATE_SLUGS.FINAL_NOT_SELECTED:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.PAYMENT_PENDING_REMINDER:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        formatFeeAmount(p.amount as number | string | undefined),
        str('payment_deadline') || formatIstDateTime(p.closing_date as string | undefined, 'Before Application Closing Date'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.PAYMENT_SUCCESSFUL:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        formatFeeAmount(p.amount as number | string | undefined),
        str('payment_id') || str('transaction_ref', 'Verified'),
        formatIstDateTime(p.payment_date as string | undefined, formatIstDateTime(new Date())),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.PAYMENT_FAILED:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        str('transaction_ref') || str('payment_id') || str('order_id', 'Failed Transaction'),
        formatIstDateTime(p.transaction_date as string | undefined, formatIstDateTime(new Date())),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.HR_SHORTLISTED:
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_INVITATION:
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REATTEMPT_APPROVED:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        str('booking_deadline') || formatIstDateTime(p.expires_at as string | undefined, 'As per portal timeline'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_BOOKING_CONFIRMED:
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REMINDER_24H:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        str('interview_date') || str('date', 'Scheduled Date'),
        str('interview_time') || str('time', 'Scheduled Time'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_JOINING_LINK:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        str('interview_date') || str('date', 'Scheduled Date'),
        str('interview_time') || str('time', 'Scheduled Time'),
        str('meet_link') || str('google_meet_link', 'Available in Candidate Dashboard'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_RESCHEDULED:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('application_number', 'N/A'),
        str('new_date') || str('interview_date', 'Revised Date'),
        str('new_time') || str('interview_time', 'Revised Time'),
      ];
    case WHATSAPP_TEMPLATE_SLUGS.FINAL_SELECTED:
      return [
        str('candidate_name', 'Candidate'),
        str('job_title', 'Recruitment Position'),
        str('department', 'MAHA-AGRI'),
        str('application_number', 'N/A'),
      ];
  }
}
