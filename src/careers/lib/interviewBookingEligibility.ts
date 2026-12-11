/**
 * Canonical IST Business Rules & Backend Enforcement for Same-Day Interview Booking Restriction.
 *
 * MANDATORY BUSINESS RULE:
 * - A candidate MUST NOT be allowed to book an interview on the same calendar date
 *   (in Asia/Kolkata / IST) on which their specific job application was submitted,
 *   nor on any date earlier than the application submission date.
 * - Earliest eligible interview date = next IST calendar day after application submission date.
 * - Rule is strictly application-specific (`rms_applications.submitted_at`), never candidate
 *   registration/profile creation date (`rms_candidate_profiles.created_at`).
 */

import type { RmsInterviewSlot } from './types';

export interface BackendValidationError {
  code: string;
  message: string;
}

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_DISPLAY_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * Converts a timestamp, Date, or `YYYY-MM-DD` string into an authoritative
 * `YYYY-MM-DD` calendar date in `Asia/Kolkata` (IST).
 *
 * Plain `YYYY-MM-DD` strings are preserved verbatim to prevent UTC-to-local parsing drift.
 */
export function toISTCalendarDateString(value?: string | Date | null): string | null {
  if (!value) return null;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return IST_DATE_FORMATTER.format(parsed);
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return IST_DATE_FORMATTER.format(value);
  }

  return null;
}

/**
 * Resolves IST current `{ dateStr, minutesNow }` for a given `Date` (defaults to now).
 */
export function getISTDateAndMinutesFor(now: Date = new Date()): { dateStr: string; minutesNow: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  const getPart = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const dateStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
  const minutesNow = parseInt(getPart('hour') || '0', 10) * 60 + parseInt(getPart('minute') || '0', 10);
  return { dateStr, minutesNow };
}

/**
 * Checks whether a slot has expired in IST, supporting an optional deterministic `referenceNow`.
 */
export function isSlotExpiredAtIST(
  slotDate?: string | null,
  slotTime?: string | null,
  referenceNow?: Date,
): boolean {
  const cleanDate = toISTCalendarDateString(slotDate);
  if (!cleanDate) return true;
  const { dateStr: todayIST, minutesNow } = getISTDateAndMinutesFor(referenceNow);
  if (cleanDate < todayIST) return true;
  if (cleanDate > todayIST) return false;

  const [h, m] = (slotTime || '00:00').split(':').map(Number);
  const slotMinutes = (h || 0) * 60 + (m || 0);
  return slotMinutes <= minutesNow;
}

/**
 * Pure UTC calendar arithmetic on `YYYY-MM-DD` (immune to host timezone/DST).
 */
export function addCalendarDaysYYYYMMDD(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!match) return dateStr;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return dt.toISOString().slice(0, 10);
}

export function formatISTCalendarDateLabel(dateStr?: string | null): string {
  const clean = toISTCalendarDateString(dateStr);
  if (!clean) return '';
  const dt = new Date(`${clean}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return clean;
  return IST_DISPLAY_FORMATTER.format(dt);
}

/**
 * Returns the earliest eligible IST interview date (`submissionDateIST + 1 calendar day`).
 */
export function getEarliestEligibleInterviewDateIST(submittedAt?: string | Date | null): string | null {
  const submissionDateIST = toISTCalendarDateString(submittedAt);
  if (!submissionDateIST) return null;
  return addCalendarDaysYYYYMMDD(submissionDateIST, 1);
}

/**
 * Evaluates whether `slotDate` is strictly after the application's IST submission date.
 */
export function evaluateSlotDateAgainstSubmissionIST(
  slotDate?: string | null,
  submittedAt?: string | Date | null,
): {
  eligible: boolean;
  slotDateIST: string | null;
  submissionDateIST: string | null;
  earliestEligibleDateIST: string | null;
  error: BackendValidationError | null;
} {
  const slotDateIST = toISTCalendarDateString(slotDate);
  if (!slotDateIST) {
    return {
      eligible: false,
      slotDateIST: null,
      submissionDateIST: toISTCalendarDateString(submittedAt),
      earliestEligibleDateIST: getEarliestEligibleInterviewDateIST(submittedAt),
      error: {
        code: 'INVALID_SLOT_DATE',
        message: 'Invalid interview slot date.',
      },
    };
  }

  const submissionDateIST = toISTCalendarDateString(submittedAt);
  if (!submissionDateIST) {
    return {
      eligible: false,
      slotDateIST,
      submissionDateIST: null,
      earliestEligibleDateIST: null,
      error: {
        code: 'APPLICATION_NOT_SUBMITTED',
        message: 'Application submission timestamp could not be verified. Please ensure your application is submitted before booking an interview slot.',
      },
    };
  }

  const earliestEligibleDateIST = addCalendarDaysYYYYMMDD(submissionDateIST, 1);
  if (slotDateIST <= submissionDateIST) {
    return {
      eligible: false,
      slotDateIST,
      submissionDateIST,
      earliestEligibleDateIST,
      error: {
        code: 'SAME_DAY_BOOKING_NOT_ALLOWED',
        message: `Interview slots cannot be booked on or before your application submission date (${formatISTCalendarDateLabel(submissionDateIST)} IST). The earliest eligible interview date is ${formatISTCalendarDateLabel(earliestEligibleDateIST)} IST.`,
      },
    };
  }

  return {
    eligible: true,
    slotDateIST,
    submissionDateIST,
    earliestEligibleDateIST,
    error: null,
  };
}

export interface FilterSlotsOptions {
  submittedAt?: string | Date | null;
  excludeSlotId?: string | null;
  jobPostingId?: string | null;
  referenceNow?: Date;
}

/**
 * Filters interview slots for candidate selection & calendar views:
 * - Excludes past / expired IST slots
 * - Excludes full or non-open slots
 * - Excludes slots matching `excludeSlotId`
 * - Excludes slots dated on or before the application's IST `submittedAt` date
 */
export function filterEligibleInterviewSlotsForApplication<T extends RmsInterviewSlot>(
  slots: T[],
  options: FilterSlotsOptions = {},
): T[] {
  const { submittedAt, excludeSlotId, jobPostingId, referenceNow } = options;
  const earliestEligibleDateIST = submittedAt ? getEarliestEligibleInterviewDateIST(submittedAt) : null;

  return (slots || []).filter((slot) => {
    if (!slot) return false;
    if (excludeSlotId && slot.id === excludeSlotId) return false;
    if (jobPostingId && slot.job_posting_id && slot.job_posting_id !== jobPostingId) return false;

    const isOpen = !slot.status || slot.status === 'open' || (slot.status as string) === 'available';
    if (!isOpen) return false;

    const capacity = Number(slot.capacity ?? 1);
    const booked = Number(slot.booked_count ?? 0);
    if (booked >= capacity) return false;

    if (isSlotExpiredAtIST(slot.slot_date, slot.slot_time, referenceNow)) return false;

    if (earliestEligibleDateIST) {
      const slotDateIST = toISTCalendarDateString(slot.slot_date);
      if (!slotDateIST || slotDateIST < earliestEligibleDateIST) {
        return false;
      }
    }

    return true;
  });
}

export interface BookingActorContext {
  authUserId?: string | null;
  authUserPhone?: string | null;
  candidateMobile?: string | null;
  isAdminOrHrStaff?: boolean;
}

export interface AuthoritativeApplicationRecord {
  id: string;
  candidate_id: string;
  job_posting_id: string | null;
  status: string;
  submitted_at: string | null;
  candidate?: {
    id: string;
    user_id?: string | null;
    mobile?: string | null;
  } | null;
}

export interface AuthoritativeSlotRecord {
  id: string;
  job_posting_id: string | null;
  slot_date: string;
  slot_time: string;
  capacity: number;
  booked_count: number;
  status: string;
}

function normalizeMobileLast10(val?: string | null): string {
  return (val || '').replace(/\D/g, '').slice(-10);
}

/**
 * Authoritative Backend Gatekeeper for Interview Booking & Rescheduling.
 *
 * Verifies:
 * 1. Authenticated candidate identity
 * 2. Application existence & ownership by that candidate (never another candidate's app)
 * 3. Position match (when slot is job-specific)
 * 4. Slot openness, capacity, and IST future check
 * 5. Mandatory same-day restriction against `application.submitted_at` in `Asia/Kolkata`
 */
export function validateApplicationSlotBookingRules(params: {
  actor: BookingActorContext;
  application: AuthoritativeApplicationRecord | null;
  slot: AuthoritativeSlotRecord | null;
  referenceNow?: Date;
}): { ok: true; submissionDateIST: string; earliestEligibleDateIST: string } | { ok: false; error: BackendValidationError } {
  const { actor, application, slot, referenceNow } = params;

  const cleanAuthPhone = normalizeMobileLast10(actor.authUserPhone);
  const cleanCandidateMobile = normalizeMobileLast10(actor.candidateMobile);

  if (!actor.authUserId && !cleanCandidateMobile && !actor.isAdminOrHrStaff) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required: Please sign in as the applicant to book an interview slot.',
      },
    };
  }

  if (!application) {
    return {
      ok: false,
      error: {
        code: 'APP_NOT_FOUND',
        message: 'Application record not found.',
      },
    };
  }

  if (!actor.isAdminOrHrStaff) {
    const ownerUserId = application.candidate?.user_id || null;
    const ownerMobile = normalizeMobileLast10(application.candidate?.mobile);

    let ownsApplication = false;
    if (actor.authUserId) {
      if (ownerUserId && ownerUserId === actor.authUserId) {
        ownsApplication = true;
      } else if (!ownerUserId && cleanAuthPhone && ownerMobile && cleanAuthPhone === ownerMobile) {
        ownsApplication = true;
      }
    } else if (cleanCandidateMobile && ownerMobile && cleanCandidateMobile === ownerMobile) {
      ownsApplication = true;
    }

    if (!ownsApplication) {
      return {
        ok: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Permission denied: You can only book interview slots for your own submitted application.',
        },
      };
    }
  }

  if (!slot) {
    return {
      ok: false,
      error: {
        code: 'SLOT_NOT_FOUND',
        message: 'Selected interview slot does not exist.',
      },
    };
  }

  if (slot.job_posting_id && application.job_posting_id && slot.job_posting_id !== application.job_posting_id) {
    return {
      ok: false,
      error: {
        code: 'JOB_MISMATCH',
        message: 'Selected slot does not match your applied position.',
      },
    };
  }

  if (slot.status !== 'open' || (slot.booked_count ?? 0) >= (slot.capacity ?? 0)) {
    return {
      ok: false,
      error: {
        code: 'SLOT_FULL',
        message: 'This interview slot is already full. Please choose another slot.',
      },
    };
  }

  if (isSlotExpiredAtIST(slot.slot_date, slot.slot_time, referenceNow)) {
    return {
      ok: false,
      error: {
        code: 'SLOT_EXPIRED',
        message: 'Cannot book an expired interview slot. Please select a future time slot.',
      },
    };
  }

  const sameDayEval = evaluateSlotDateAgainstSubmissionIST(slot.slot_date, application.submitted_at);
  if (!sameDayEval.eligible || !sameDayEval.submissionDateIST || !sameDayEval.earliestEligibleDateIST) {
    return {
      ok: false,
      error: sameDayEval.error || {
        code: 'SAME_DAY_BOOKING_NOT_ALLOWED',
        message: 'Interviews can only be scheduled starting the day after application submission.',
      },
    };
  }

  return {
    ok: true,
    submissionDateIST: sameDayEval.submissionDateIST,
    earliestEligibleDateIST: sameDayEval.earliestEligibleDateIST,
  };
}
