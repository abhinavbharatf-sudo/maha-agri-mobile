/**
 * MAHA-AGRI RMS — Canonical Interview Lifecycle Helper
 * Shared across Operations Overview (HRInterviewSlots.tsx) and Interviewer Cockpit (HRInterviewerDashboard.tsx).
 *
 * CANONICAL RULES:
 * 1. Completed = session.status === 'completed' || application.status === 'interview_completed'
 *    (Never depends on attendance_status === 'present' alone).
 * 2. present + interview_scheduled + no session = Present (Awaiting Interview)
 * 3. present alone never means Completed.
 * 4. No-Show = attendance_status === 'absent' || Boolean(no_show_recorded_at)
 * 5. Evaluation Pending remains independent: requires attended/active/completed state AND (!evaluation || !evaluation.is_locked)
 * 6. Prevents double-counting by strictly prioritizing terminal lifecycle states.
 */

export type InterviewLifecycleState =
  | 'cancelled'
  | 'completed'
  | 'in_progress'
  | 'paused'
  | 'interrupted'
  | 'present_awaiting'
  | 'no_show'
  | 'scheduled';

export interface CandidateLifecycleInput {
  attendance_status?: string | null;
  application_status?: string | null;
  session_status?: string | null;
  cancelled_at?: string | null;
  no_show_recorded_at?: string | null;
  evaluation?: { is_locked?: boolean; status?: string } | null;
}

export interface CandidateLifecycleResult {
  lifecycleState: InterviewLifecycleState;
  displayLabel: string;
  isCompleted: boolean;
  isPresentAwaiting: boolean;
  isNoShow: boolean;
  isInProgress: boolean;
  isInterrupted: boolean;
  isEvaluationPending: boolean;
  statusBadgeClass: {
    bg: string;
    text: string;
    border: string;
  };
}

export function evaluateInterviewLifecycle(input: CandidateLifecycleInput): CandidateLifecycleResult {
  const attendance = (input.attendance_status || '').toLowerCase().trim();
  const appStatus = (input.application_status || '').toLowerCase().trim();
  const sessionStatus = (input.session_status || '').toLowerCase().trim();
  const isCancelled = attendance === 'cancelled' || Boolean(input.cancelled_at) || appStatus === 'cancelled';
  const isNoShow = attendance === 'absent' || Boolean(input.no_show_recorded_at);

  // 1. Canonical Completed Rule:
  // An interview is completed if and only if the session is completed or the application reached interview_completed.
  const isCompleted = sessionStatus === 'completed' || appStatus === 'interview_completed';

  // 2. Active Session States
  const isInProgress = !isCompleted && (sessionStatus === 'in_progress' || sessionStatus === 'active');
  const isPaused = !isCompleted && sessionStatus === 'paused';
  const isInterrupted = !isCompleted && sessionStatus === 'interrupted';

  // 3. Present Awaiting Interview:
  // Candidate attendance marked present, but interview session has not started and application is not completed.
  const isPresentAwaiting = attendance === 'present' && !isCompleted && !isInProgress && !isPaused && !isInterrupted && !isCancelled && !isNoShow;

  // 4. Evaluation Pending Rule:
  // Independent from attendance/completion, but requires candidate to have been attended/started, without a locked evaluation.
  const hasAttendedOrStarted = isCompleted || isInProgress || isPaused || attendance === 'present';
  const isEvaluationPending = hasAttendedOrStarted && !isCancelled && !isNoShow && (!input.evaluation || !input.evaluation.is_locked);

  // Determine Primary Lifecycle State
  let lifecycleState: InterviewLifecycleState = 'scheduled';
  let displayLabel = 'Booked';
  let statusBadgeClass = {
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
  };

  if (isCancelled) {
    lifecycleState = 'cancelled';
    displayLabel = 'Cancelled';
    statusBadgeClass = { bg: 'bg-neutral-100', text: 'text-neutral-600', border: 'border-neutral-300' };
  } else if (isCompleted) {
    lifecycleState = 'completed';
    displayLabel = isEvaluationPending ? 'Completed (Pending Evaluation)' : 'Interview Completed';
    statusBadgeClass = { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' };
  } else if (isInProgress) {
    lifecycleState = 'in_progress';
    displayLabel = 'In Progress';
    statusBadgeClass = { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-300' };
  } else if (isPaused) {
    lifecycleState = 'paused';
    displayLabel = 'Session Paused';
    statusBadgeClass = { bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-300' };
  } else if (isInterrupted) {
    lifecycleState = 'interrupted';
    displayLabel = 'Interrupted';
    statusBadgeClass = { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200' };
  } else if (isNoShow) {
    lifecycleState = 'no_show';
    displayLabel = 'No-Show / Absent';
    statusBadgeClass = { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200' };
  } else if (isPresentAwaiting) {
    lifecycleState = 'present_awaiting';
    displayLabel = 'Present (Awaiting Interview)';
    statusBadgeClass = { bg: 'bg-teal-50', text: 'text-teal-800', border: 'border-teal-200' };
  } else {
    lifecycleState = 'scheduled';
    displayLabel = 'Booked';
    statusBadgeClass = { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200' };
  }

  return {
    lifecycleState,
    displayLabel,
    isCompleted,
    isPresentAwaiting,
    isNoShow,
    isInProgress,
    isInterrupted,
    isEvaluationPending,
    statusBadgeClass,
  };
}

/**
 * Resolves current Date and Time strictly in Asia/Kolkata (IST).
 * Prevents UTC timezone drift where evening IST slots are misjudged.
 */
export function getCurrentISTDateAndMinutes(): { dateStr: string; minutesNow: number; timeStr: string } {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  const getPart = (type: string) => parts.find(p => p.type === type)?.value || '';
  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = parseInt(getPart('hour') || '0', 10);
  const minute = parseInt(getPart('minute') || '0', 10);
  const dateStr = `${year}-${month}-${day}`;
  const minutesNow = hour * 60 + minute;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { dateStr, minutesNow, timeStr };
}

/**
 * Checks if a slot time has already passed in IST.
 * For today's date, start time <= current IST time is expired.
 * For past dates (< today's IST date), expired.
 */
export function isSlotExpiredIST(slotDate?: string | null, slotTime?: string | null): boolean {
  if (!slotDate) return true;
  const { dateStr: todayIST, minutesNow: currentMinutesIST } = getCurrentISTDateAndMinutes();
  const cleanDate = slotDate.split('T')[0];
  if (cleanDate < todayIST) return true;
  if (cleanDate > todayIST) return false;

  const [h, m] = (slotTime || '00:00').split(':').map(Number);
  const slotMinutes = (h || 0) * 60 + (m || 0);
  return slotMinutes <= currentMinutesIST;
}

/**
 * Resolves the configured interview duration in minutes from authoritative sources.
 * Hierarchy:
 * 1. slot.duration_minutes
 * 2. slot.duration
 * 3. slot.job_posting.interview_duration_minutes
 * 4. application.job_posting.interview_duration_minutes
 * 5. Default 20 minutes (standard system configuration from bulk slot generation)
 */
export function resolveConfiguredInterviewDuration(slot?: any, application?: any): number {
  const raw = (
    slot?.duration_minutes ??
    slot?.duration ??
    slot?.job_posting?.interview_duration_minutes ??
    application?.job_posting?.interview_duration_minutes ??
    20
  );
  const parsed = Number(raw);
  return !isNaN(parsed) && parsed > 0 ? parsed : 20;
}

/**
 * Checks if an interview has passed its scheduled END TIME plus a 10-minute grace period in IST.
 *
 * CANONICAL FORMULA:
 * scheduledEndTime = scheduledStartTime + actualConfiguredDuration
 * graceEndTime = scheduledEndTime + 10 minutes
 *
 * Only after current IST time > graceEndTime does this return true, making the booking
 * eligible for recruitment administration attendance verification. Expiration of the grace
 * period does NOT automatically mark a candidate as No-Show.
 *
 * Parameters:
 * - slotDate: YYYY-MM-DD
 * - slotTime: HH:mm[:ss]
 * - durationMinutes: Actual configured interview duration in minutes (defaults to 20 if omitted)
 * - overrideMinutesNow: Optional current IST minutes for deterministic testing of boundary conditions
 */
export function isSlotPastGracePeriod(
  slotDate?: string | null,
  slotTime?: string | null,
  durationMinutes: number = 20,
  overrideMinutesNow?: number | null
): boolean {
  if (!slotDate) return false;
  const { dateStr: todayIST, minutesNow: currentMinutesIST } = getCurrentISTDateAndMinutes();
  const cleanDate = slotDate.split('T')[0];
  if (cleanDate < todayIST) return true;
  if (cleanDate > todayIST) return false;

  const [h, m] = (slotTime || '10:00').split(':').map(Number);
  const slotStartMinutes = (h || 0) * 60 + (m || 0);
  const resolvedDuration = durationMinutes > 0 ? durationMinutes : 20;
  const slotEndMinutes = slotStartMinutes + resolvedDuration;
  const graceEndMinutes = slotEndMinutes + 10;

  const minutesToCheck = (overrideMinutesNow !== undefined && overrideMinutesNow !== null)
    ? overrideMinutesNow
    : currentMinutesIST;

  return minutesToCheck > graceEndMinutes;
}

/**
 * Formats a date string into readable "Mon, 23 Nov" (DD MMM with short weekday) format.
 */
export function formatChipDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}
