/**
 * MAHA-AGRI RMS — Canonical Recruitment Lifecycle & Sequential Workflow Engine
 *
 * Strict 9-Stage Recruitment Lifecycle:
 * 1. Application Submitted
 * 2. Application Payment
 * 3. Interview Process
 * 4. Document Verification
 * 5. Provisional Call Letter (Provisional Appointment Letter)
 * 6. Onboarding Process
 * 7. Onboarding Payment
 * 8. Training & Induction
 * 9. Final Joining Letter (Final Appointment Letter)
 *
 * ENFORCEMENT MANDATE:
 * - Strict Sequential Workflow: A stage is LOCKED until its prerequisite is confirmed completed by the authoritative backend.
 * - Clicking a locked stage reveals the exact blocking prerequisite.
 * - Multi-application isolation: Each application maintains its own independent tracker.
 * - Terminal states (Rejected, On Hold) explicitly halt progression.
 */

import { evaluateInterviewLifecycle } from './interviewLifecycle.ts';
import type {
  InterviewInvitationStatus,
  InterviewWorkflowMode,
  RmsApplicationWithDetails,
  RmsPayment,
  RmsInterviewBooking,
  RmsCandidateDocument,
  RmsAppointmentLetter,
  RmsJobPosting,
  RmsTrainingAllocation,
  RmsTrainingBatch,
  RmsInterviewSlot,
  ScreeningStatus,
} from './types';

export type RecruitmentStageId =
  | 'application_submitted'
  | 'application_payment'
  | 'interview_process'
  | 'selection_result'
  | 'document_verification'
  | 'provisional_call_letter'
  | 'temporary_call_letter'
  | 'onboarding_process'
  | 'onboarding_payment'
  | 'training'
  | 'final_joining_letter';

export type StageProgressState =
  | 'completed'
  | 'in_progress'
  | 'action_required'
  | 'pending'
  | 'locked'
  | 'not_applicable'
  | 'rejected'
  | 'on_hold';

export interface RecruitmentStageInfo {
  id: RecruitmentStageId;
  order: number;
  title: string;
  shortTitle: string;
  description: string;
  state: StageProgressState;
  statusBadge: string;
  isLocked: boolean;
  lockReason?: string;
  prerequisiteId?: RecruitmentStageId;
  actionUrl?: string;
  actionLabel?: string;
  relevantDate?: string | null;
  details?: Record<string, unknown>;
}

export interface CandidateApplicationLifecycleContext {
  application: RmsApplicationWithDetails;
  payments?: RmsPayment[];
  interviewBooking?: (RmsInterviewBooking & { slot?: RmsInterviewSlot }) | null;
  documents?: RmsCandidateDocument[];
  appointmentLetters?: RmsAppointmentLetter[];
  trainingAllocation?: (RmsTrainingAllocation & { batch?: RmsTrainingBatch }) | null;
}

export interface ApplicationRecruitmentJourney {
  applicationId: string;
  applicationNumber: string;
  jobTitle: string;
  currentStageId: RecruitmentStageId;
  currentStageOrder: number;
  currentStageTitle: string;
  overallStatus: 'active' | 'completed' | 'rejected' | 'on_hold' | 'action_required';
  overallStatusLabel: string;
  stages: RecruitmentStageInfo[];
  nextAction?: {
    stageId: RecruitmentStageId;
    title: string;
    description: string;
    buttonLabel: string;
    targetUrl: string;
    priority: 'urgent' | 'high' | 'normal';
  } | null;
  completedStagesCount: number;
  totalApplicableStagesCount: number;
  progressPercentage: number;
  effectiveWorkflowMode: InterviewWorkflowMode;
  canBookInterviewSlot: boolean;
}

export interface InterviewBookingGateResult {
  unlocked: boolean;
  mode: InterviewWorkflowMode;
  reason?: string;
  screeningStatus: ScreeningStatus;
  invitationStatus: InterviewInvitationStatus;
  isExpired: boolean;
  expiresAt?: string | null;
}

/**
 * Authoritative client-side booking gate evaluator mirroring PostgreSQL `rms_book_interview_slot`.
 * Defaults to `hr_screening` (fail-closed) when explicit mode metadata is absent.
 */
export function isInterviewBookingUnlockedForApplication(
  application: Partial<
    Pick<
      RmsApplicationWithDetails,
      | 'status'
      | 'effective_workflow_mode'
      | 'screening_status'
      | 'interview_invitation_status'
      | 'interview_invitation_expires_at'
    >
  > & { job_posting?: Partial<RmsJobPosting> | null },
  jobPosting?: Partial<RmsJobPosting> | null,
  fallbackMode: InterviewWorkflowMode = 'hr_screening',
  nowMs: number = Date.now(),
): InterviewBookingGateResult {
  const effectiveJob = jobPosting || application?.job_posting || null;
  const rawMode = application?.effective_workflow_mode || effectiveJob?.interview_workflow_mode || fallbackMode;
  const mode: InterviewWorkflowMode = rawMode === 'direct_interview' ? 'direct_interview' : 'hr_screening';

  const screeningStatus: ScreeningStatus =
    application?.screening_status || (mode === 'direct_interview' ? 'not_required' : 'pending_review');
  const invitationStatus: InterviewInvitationStatus =
    application?.interview_invitation_status || 'not_sent';
  const expiresAt = application?.interview_invitation_expires_at || null;

  const parsedExpiry = expiresAt ? Date.parse(expiresAt) : NaN;
  const isExpired =
    invitationStatus === 'expired' ||
    (invitationStatus === 'sent' && Number.isFinite(parsedExpiry) && parsedExpiry <= nowMs);

  if (application?.status === 'draft' || application?.status === 'rejected' || application?.status === 'withdrawn') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'This application is not eligible for interview slot booking.',
    };
  }

  if (application?.status === 'no_show') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'Previous interview was marked as No-Show. Submit an appeal within 15 calendar days for Committee reattempt authorization.',
    };
  }

  if (screeningStatus === 'rejected') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'Your application was not shortlisted during HR application screening.',
    };
  }

  if (mode === 'hr_screening' && screeningStatus === 'on_hold') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'Your application is currently On Hold under screening committee review.',
    };
  }

  if (mode === 'direct_interview') {
    return {
      unlocked: true,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired: false,
      expiresAt,
    };
  }

  // Mode B: hr_screening
  if (screeningStatus === 'more_info_requested') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'HR has requested additional information or clarification before shortlisting for interview.',
    };
  }

  if (screeningStatus === 'info_submitted') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'Your clarification has been submitted and is currently under HR screening review.',
    };
  }

  if (screeningStatus !== 'shortlisted') {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired,
      expiresAt,
      reason: 'Your application is currently under HR Application Screening. Interview booking opens once HR shortlists your profile and sends an official WhatsApp invitation.',
    };
  }

  if (invitationStatus === 'accepted_booked') {
    return {
      unlocked: true,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired: false,
      expiresAt,
    };
  }

  if (invitationStatus === 'sent' && !isExpired) {
    return {
      unlocked: true,
      mode,
      screeningStatus,
      invitationStatus,
      isExpired: false,
      expiresAt,
    };
  }

  if (isExpired) {
    return {
      unlocked: false,
      mode,
      screeningStatus,
      invitationStatus: 'expired',
      isExpired: true,
      expiresAt,
      reason: 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.',
    };
  }

  return {
    unlocked: false,
    mode,
    screeningStatus,
    invitationStatus,
    isExpired: false,
    expiresAt,
    reason: 'Your profile has been shortlisted! Interview slot booking will unlock as soon as your official WhatsApp Interview Invitation is delivered.',
  };
}

/**
 * Standardized Prerequisite Messages
 */
export const PREREQUISITE_LOCK_MESSAGES: Record<RecruitmentStageId, string> = {
  application_submitted: 'Application is being prepared.',
  application_payment: 'This step is currently locked. Please complete Application Submission first.',
  interview_process: 'Application Payment is pending. Complete the payment to unlock the Interview stage.',
  selection_result: 'Interview attendance and evaluation must be completed before official selection results are declared.',
  document_verification: 'Document Verification will unlock only after the candidate is officially selected by HR.',
  provisional_call_letter: 'All mandatory documents must be approved and verified by HR before the Provisional Call Letter can be issued.',
  temporary_call_letter: 'All mandatory documents must be approved and verified by HR before the Provisional Call Letter can be issued.',
  onboarding_process: 'Please digitally accept and sign your Provisional Call Letter before proceeding to Onboarding.',
  onboarding_payment: 'Provisional call letter acceptance is required before proceeding with onboarding fee settlement.',
  training: 'Onboarding process and fee settlement must be completed to unlock Training & Induction.',
  final_joining_letter: 'Training must be successfully completed before your Final Joining Letter can be issued.',
};

export function formatRecruitmentDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return String(dateStr);
  }
}

export function formatRecruitmentTime12h(timeStr?: string | null): string {
  if (!timeStr) return '10:00 AM';
  try {
    const parts = String(timeStr).split(':');
    let h = parseInt(parts[0], 10);
    const m = parts[1] || '00';
    if (isNaN(h)) return String(timeStr);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
  } catch {
    return String(timeStr);
  }
}

export function formatRecruitmentMode(mode?: string | null): string {
  if (!mode) return 'Online';
  return mode.toLowerCase() === 'offline' ? 'Offline' : 'Online';
}

/**
 * Evaluates the complete 9-stage sequential recruitment journey for a single application
 */
export function evaluateApplicationRecruitmentJourney(
  ctx: CandidateApplicationLifecycleContext
): ApplicationRecruitmentJourney {
  const { application: app, payments = [], interviewBooking, documents = [], appointmentLetters = [], trainingAllocation } = ctx;

  const job = app.job_posting;

  // Filter application-specific records
  const appPayments = payments.filter(p => p.application_id === app.id);
  const appDocs = documents.filter(d => d.application_id === app.id);
  const appLetters = appointmentLetters.filter(l => l.application_id === app.id);

  // Distinguish letter types
  const provisionalLetter = appLetters.find(l => l.letter_type === 'provisional') ||
    (appLetters.length > 0 && appLetters[0].letter_type !== 'final' ? appLetters[0] : null);
  const finalLetter = appLetters.find(l => l.letter_type === 'final');

  // Distinguish payment types (prefer newest / most authoritative record)
  const appFeePayments = appPayments.filter(p => p.payment_type === 'application_fee');
  const appFeePayment =
    appFeePayments.find(p => p.status === 'success' || p.status === 'waived') ||
    appFeePayments.find(p => p.status === 'initiated') ||
    appFeePayments.find(p => p.status === 'pending') ||
    appFeePayments[0];
  const onboardingFeePayment = appPayments.find(p => p.payment_type === 'onboarding_fee');

  // Helper to determine if payment is successful/waived
  const isPaymentSuccess = (p?: any) => {
    if (!p) return false;
    const s = p.status || p.payment_status;
    return s === 'success' || s === 'completed' || s === 'waived';
  };
  const hasPaidAppFee = appFeePayment?.status === 'success' || (appFeePayment as any)?.payment_status === 'completed';

  const paidAmount = Number(appFeePayment?.amount ?? 0);
  const resolvedFeeAmount =
    Number(job?.application_fee_amount ?? 0) > 0
      ? Number(job?.application_fee_amount ?? 0)
      : paidAmount > 0
      ? paidAmount
      : 0;
  const isFreeJob =
    !hasPaidAppFee &&
    (app.application_type_snapshot === 'free' ||
      (resolvedFeeAmount === 0 &&
        !(app.application_type_snapshot === 'paid' && (app.status === 'payment_pending' || app.status === 'payment_failed'))));

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 1: Application Submitted
  // ─────────────────────────────────────────────────────────────────────────────
  const isDraft = app.status === 'draft';
  const isSubmitted = !isDraft && Boolean(app.submitted_at || app.status !== 'draft');

  let stage1State: StageProgressState = isSubmitted ? 'completed' : 'action_required';
  const stage1: RecruitmentStageInfo = {
    id: 'application_submitted',
    order: 1,
    title: 'Application Submitted',
    shortTitle: 'Submitted',
    description: isSubmitted
      ? `Application #${app.application_number} submitted on ${app.submitted_at ? formatRecruitmentDate(app.submitted_at) : 'Record'}.`
      : 'Application form is incomplete. Please finish all steps and submit.',
    state: stage1State,
    statusBadge: isSubmitted ? 'Submitted' : 'Draft',
    isLocked: false,
    actionUrl: isSubmitted ? undefined : `/careers/portal/apply/${app.job_posting_id}`,
    actionLabel: isSubmitted ? undefined : 'Continue Application',
    relevantDate: app.submitted_at || app.created_at,
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 2: Application Fee Payment
  // ─────────────────────────────────────────────────────────────────────────────
  const isFeeWaived = Boolean(app.fee_exempted) || appFeePayment?.status === 'waived';
  const isVerificationPending = appFeePayment?.status === 'initiated';
  const isFeeFailed = appFeePayment?.status === 'failed' || app.status === 'payment_failed';

  let stage2State: StageProgressState = 'pending';
  let stage2LockReason: string | undefined;

  if (stage1State !== 'completed') {
    stage2State = 'locked';
    stage2LockReason = PREREQUISITE_LOCK_MESSAGES.application_payment;
  } else if (isFeeWaived) {
    stage2State = 'completed';
  } else if (hasPaidAppFee || isPaymentSuccess(appFeePayment)) {
    stage2State = 'completed';
  } else if (isFreeJob) {
    stage2State = 'not_applicable';
  } else if (isVerificationPending) {
    stage2State = 'in_progress';
  } else {
    stage2State = 'action_required';
  }

  const stage2IsLocked = stage2State === 'locked';
  const paidAmountDisplay = Number(appFeePayment?.amount ?? job?.application_fee_amount ?? 0).toLocaleString('en-IN');
  const stage2StatusBadge = stage2IsLocked
    ? 'Locked'
    : isFeeWaived
    ? 'Application Fee Waived'
    : hasPaidAppFee || stage2State === 'completed'
    ? 'Payment Successful'
    : isFreeJob
    ? 'No Application Fee'
    : isVerificationPending
    ? 'Payment Verification Pending'
    : isFeeFailed
    ? 'Payment Failed'
    : 'Payment Pending';

  const stage2Description = stage2IsLocked
    ? PREREQUISITE_LOCK_MESSAGES.application_payment
    : isFeeWaived
    ? (app.fee_exemption_reason
        ? `Application Fee Waived (${app.fee_exemption_reason}).`
        : 'Application Fee Waived by administrative / category exemption.')
    : hasPaidAppFee || stage2State === 'completed'
    ? `Payment of ₹${paidAmountDisplay} successful${appFeePayment?.gateway_payment_id ? ` · Ref: ${appFeePayment.gateway_payment_id}` : ''}${appFeePayment?.completed_at ? ` · Paid on ${formatRecruitmentDate(appFeePayment.completed_at)}` : ''}.`
    : isFreeJob
    ? 'No application fee is required for this position.'
    : isVerificationPending
    ? 'Your payment transaction is currently awaiting gateway verification confirmation.'
    : isFeeFailed
    ? `Last payment attempt of ₹${paidAmountDisplay} failed. Please retry your application fee payment.`
    : `Application fee of ₹${resolvedFeeAmount.toLocaleString('en-IN')} is pending.`;

  const stage2: RecruitmentStageInfo = {
    id: 'application_payment',
    order: 2,
    title: 'Application Fee Payment',
    shortTitle: 'Fee Payment',
    description: stage2Description,
    state: stage2State,
    statusBadge: stage2StatusBadge,
    isLocked: stage2IsLocked,
    lockReason: stage2LockReason,
    prerequisiteId: 'application_submitted',
    actionUrl: stage2State === 'action_required' ? '/candidate/payments' : undefined,
    actionLabel: stage2State === 'action_required'
      ? (isFeeFailed ? 'Retry Payment' : `Pay Fee (₹${resolvedFeeAmount})`)
      : undefined,
    relevantDate: appFeePayment?.completed_at || app.fee_exempted_at,
    details: {
      transactionRef: appFeePayment?.gateway_payment_id ?? null,
      paymentDate: appFeePayment?.completed_at ?? app.fee_exempted_at ?? null,
      feeAmount: Number(appFeePayment?.amount ?? resolvedFeeAmount),
      feeExempted: isFeeWaived,
    },
  };

  const isStage2Satisfied = stage2State === 'completed' || stage2State === 'not_applicable';

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 3: Interview Process
  // ─────────────────────────────────────────────────────────────────────────────
  let stage3State: StageProgressState = 'pending';
  let stage3LockReason: string | undefined;

  // Pre-interview screening uses `status = 'under_review'` while final_selection_status is still pending/null.
  // Never misclassify pre-interview HR screening as post-interview Waitlisted / On Hold.
  const hasExplicitWorkflowSignalPre = Boolean(
    app.effective_workflow_mode ||
    job?.interview_workflow_mode ||
    (app.screening_status && app.screening_status !== 'not_required') ||
    (app.interview_invitation_status && app.interview_invitation_status !== 'not_sent')
  );
  const preBookingGate = isInterviewBookingUnlockedForApplication(
    app,
    job,
    hasExplicitWorkflowSignalPre ? 'hr_screening' : 'direct_interview'
  );
  const isInPreInterviewScreening =
    preBookingGate.mode === 'hr_screening' &&
    (!interviewBooking || (interviewBooking.attendance_status || '').toLowerCase() === 'rescheduled' || (interviewBooking.attendance_status || '').toLowerCase() === 'cancelled') &&
    (!app.final_selection_status || app.final_selection_status === 'pending') &&
    ['pending_review', 'more_info_requested', 'info_submitted', 'on_hold', 'shortlisted'].includes(preBookingGate.screeningStatus || '') &&
    !['interview_completed', 'selected', 'wait_list'].includes(app.status);

  const isFinalSelected = app.final_selection_status === 'selected' || app.status === 'selected';
  const isFinalRejected = app.final_selection_status === 'rejected' || app.status === 'rejected';
  const isFinalFurtherEval = app.final_selection_status === 'further_evaluation';

  // Distinct derivation of Waitlisted vs On Hold with legacy compatibility
  const isFinalWaitlisted =
    !isInPreInterviewScreening &&
    (app.final_selection_status === 'wait_list' ||
      app.final_selection_status === 'waitlisted' ||
      app.status === 'wait_list' ||
      ((app.final_selection_status === 'on_hold' || app.status === 'under_review') &&
        Boolean((app as any).final_selection_remarks) &&
        (app as any).final_selection_remarks.includes('[Waitlisted]')));

  const isFinalOnHold =
    !isInPreInterviewScreening &&
    !isFinalWaitlisted &&
    (app.final_selection_status === 'on_hold' || app.status === 'under_review');

  // Slot timing & Attendance derivation
  const slotDate = interviewBooking?.slot?.slot_date || (interviewBooking as any)?.slot_date;
  const slotTime = interviewBooking?.slot?.slot_time || (interviewBooking as any)?.slot_time || '10:00:00';
  let isSlotPast = false;
  if (slotDate) {
    try {
      const dateClean = String(slotDate).split('T')[0];
      const timeClean = String(slotTime).slice(0, 5);
      const slotDateTime = new Date(`${dateClean}T${timeClean}:00+05:30`);
      isSlotPast = !isNaN(slotDateTime.getTime()) && slotDateTime.getTime() < Date.now();
    } catch {
      isSlotPast = false;
    }
  }

  const attendance = (interviewBooking?.attendance_status || '').toLowerCase().trim();
  const sessionStatus = ((interviewBooking as any)?.session?.status || '').toLowerCase().trim();
  const isAbsent =
    attendance === 'absent' ||
    app.status === 'no_show' ||
    Boolean((interviewBooking as any)?.no_show_recorded_at);
  const isPresent = !isAbsent && (attendance === 'present' || sessionStatus === 'completed' || sessionStatus === 'in_progress');

  let intvResult: ReturnType<typeof evaluateInterviewLifecycle> | null = null;
  if (interviewBooking) {
    intvResult = evaluateInterviewLifecycle({
      attendance_status: interviewBooking.attendance_status,
      application_status: app.status,
      session_status: (interviewBooking as any).session?.status,
      cancelled_at: (interviewBooking as any).cancelled_at,
      no_show_recorded_at: (interviewBooking as any).no_show_recorded_at,
      evaluation: (interviewBooking as any).evaluation,
    });
  }

  const hasExplicitWorkflowSignal = Boolean(
    app.effective_workflow_mode ||
    job?.interview_workflow_mode ||
    (app.screening_status && app.screening_status !== 'not_required') ||
    (app.interview_invitation_status && app.interview_invitation_status !== 'not_sent')
  );
  const bookingGate = isInterviewBookingUnlockedForApplication(
    app,
    job,
    hasExplicitWorkflowSignal ? 'hr_screening' : 'direct_interview'
  );

  const isScreeningRejected = bookingGate.screeningStatus === 'rejected';
  const isScreeningOnHold = bookingGate.mode === 'hr_screening' && bookingGate.screeningStatus === 'on_hold';
  const isInterviewAttendedAndEvaluated = !isAbsent && (
    (isPresent && (intvResult?.isCompleted || Boolean((interviewBooking as any)?.evaluation))) ||
    app.status === 'interview_completed' ||
    isFinalSelected ||
    (isFinalRejected && !isScreeningRejected) ||
    isFinalOnHold
  );

  if (!isStage2Satisfied) {
    stage3State = 'locked';
    stage3LockReason = PREREQUISITE_LOCK_MESSAGES.interview_process;
  } else if (isScreeningRejected) {
    stage3State = 'rejected';
  } else if (isScreeningOnHold && !isInterviewAttendedAndEvaluated) {
    stage3State = 'on_hold';
  } else if (isInterviewAttendedAndEvaluated) {
    // 1. Interview attended and evaluation recorded -> Stage 3 is completed!
    // Note: Stage 3 completion does NOT equal selection (Selection is Stage 4)
    stage3State = 'completed';
  } else if (isAbsent) {
    stage3State = 'action_required';
  } else if (!interviewBooking || attendance === 'rescheduled' || attendance === 'cancelled') {
    if (bookingGate.mode === 'hr_screening' && !bookingGate.unlocked) {
      stage3State = bookingGate.screeningStatus === 'more_info_requested' ? 'action_required' : 'in_progress';
    } else {
      // 2. Booking unlocked & no active booking -> Interview Booking Open
      stage3State = 'action_required';
    }
  } else if (isPresent || intvResult?.isPresentAwaiting) {
    stage3State = 'in_progress';
  } else if (isSlotPast) {
    stage3State = 'in_progress';
  } else {
    stage3State = 'in_progress';
  }

  const stage3IsLocked = stage3State === 'locked';

  // Harmonized Stage 3 status badge, description, and GAP-05-compliant CTA
  let stage3StatusBadge = 'Slot Required';
  let stage3Description = 'Interview slot booking is open. Please choose an available date and time.';
  let stage3ActionUrl: string | undefined;
  let stage3ActionLabel: string | undefined;

  if (stage3IsLocked) {
    stage3StatusBadge = 'Locked';
    stage3Description = PREREQUISITE_LOCK_MESSAGES.interview_process;
  } else if (stage3State === 'rejected') {
    stage3StatusBadge = 'Not Shortlisted';
    stage3Description = 'Following application screening, your application was not shortlisted for the interview stage.';
  } else if (stage3State === 'on_hold') {
    stage3StatusBadge = 'On Hold';
    stage3Description = 'Your application screening decision is currently On Hold under committee review.';
  } else if (isInterviewAttendedAndEvaluated) {
    stage3StatusBadge = 'Completed';
    stage3Description = 'Interview conducted and panel evaluation submitted.';
    stage3ActionUrl = interviewBooking ? '/candidate/interviews' : undefined;
    stage3ActionLabel = interviewBooking ? 'View Interview Details' : undefined;
  } else if (isAbsent) {
    stage3StatusBadge = 'No-Show';
    stage3Description = 'Recorded as absent for scheduled interview. You may submit an appeal within 15 calendar days.';
    stage3ActionUrl = '/candidate/interviews';
    stage3ActionLabel = 'Appeal No-Show';
  } else if (!interviewBooking || attendance === 'rescheduled' || attendance === 'cancelled') {
    if (bookingGate.mode === 'hr_screening' && !bookingGate.unlocked) {
      if (bookingGate.screeningStatus === 'more_info_requested') {
        stage3StatusBadge = 'Info Requested';
        stage3Description = app.more_info_request_note
          ? `HR requested additional information: ${app.more_info_request_note}`
          : 'HR has requested additional information before shortlisting your application for interview.';
        stage3ActionUrl = '/candidate/dashboard#more-info';
        stage3ActionLabel = 'Respond to HR Request';
      } else if (bookingGate.screeningStatus === 'info_submitted') {
        stage3StatusBadge = 'Clarification Submitted';
        stage3Description = 'Your response to HR has been submitted and is currently under screening review.';
      } else if (bookingGate.screeningStatus === 'shortlisted' && (bookingGate.isExpired || bookingGate.invitationStatus === 'expired')) {
        stage3StatusBadge = 'Invitation Expired';
        stage3Description = bookingGate.reason || 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.';
      } else if (bookingGate.screeningStatus === 'shortlisted') {
        stage3StatusBadge = 'Shortlisted';
        stage3Description = bookingGate.reason || 'Shortlisted by HR. Your official WhatsApp interview invitation is being prepared.';
      } else {
        stage3StatusBadge = 'Under HR Screening';
        stage3Description = bookingGate.reason || 'Your application is currently under HR Application Screening. Interview booking unlocks after HR shortlisting and invitation delivery.';
      }
    } else {
      stage3StatusBadge = 'Booking Open';
      stage3Description = 'Interview slot booking is open. Please choose an available date and time.';
      stage3ActionUrl = '/candidate/interviews';
      stage3ActionLabel = 'Book Interview Slot';
    }
  } else if (isAbsent) {
    stage3StatusBadge = 'No-Show';
    stage3Description = 'Recorded as absent for scheduled interview. You may submit an appeal or reschedule request.';
    stage3ActionUrl = '/candidate/interviews';
    stage3ActionLabel = 'Appeal No-Show';
  } else if (isPresent || intvResult?.isPresentAwaiting) {
    stage3StatusBadge = 'Review in Progress';
    stage3Description = 'Interview attended. Panel evaluation is currently being recorded.';
    stage3ActionUrl = '/candidate/interviews';
    stage3ActionLabel = 'View Interview Details';
  } else if (isSlotPast) {
    stage3StatusBadge = 'Attendance Pending';
    stage3Description = `Scheduled interview on ${formatRecruitmentDate(slotDate)} has concluded. Attendance verification is in progress.`;
    stage3ActionUrl = '/candidate/interviews';
    stage3ActionLabel = 'View Interview Details';
  } else {
    stage3StatusBadge = 'Scheduled';
    stage3Description = `Interview scheduled for ${formatRecruitmentDate(slotDate)} at ${formatRecruitmentTime12h(slotTime)} IST (${formatRecruitmentMode(interviewBooking?.slot?.mode)}).`;
    stage3ActionUrl = '/candidate/interviews';
    stage3ActionLabel = 'View Interview Details';
  }

  const stage3: RecruitmentStageInfo = {
    id: 'interview_process',
    order: 3,
    title: 'Interview Process',
    shortTitle: 'Interview',
    description: stage3Description,
    state: stage3State,
    statusBadge: stage3StatusBadge,
    isLocked: stage3IsLocked,
    lockReason: stage3LockReason,
    prerequisiteId: 'application_payment',
    actionUrl: stage3ActionUrl,
    actionLabel: stage3ActionLabel,
    relevantDate: slotDate || undefined,
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 4: Selection Result (Official HR Decision)
  // ─────────────────────────────────────────────────────────────────────────────
  let stage4State: StageProgressState = 'pending';
  let stage4LockReason: string | undefined;

  if (stage3State === 'rejected') {
    stage4State = 'locked';
    stage4LockReason = 'Application was not shortlisted during HR application screening.';
  } else if (stage3State !== 'completed') {
    stage4State = 'locked';
    stage4LockReason = PREREQUISITE_LOCK_MESSAGES.selection_result;
  } else if (isFinalSelected) {
    stage4State = 'completed';
  } else if (isFinalRejected) {
    stage4State = 'rejected';
  } else if (isFinalWaitlisted || isFinalOnHold) {
    stage4State = 'on_hold';
  } else {
    stage4State = 'in_progress';
  }

  const stage4IsLocked = stage4State === 'locked';
  const stage4StatusBadge = stage4IsLocked
    ? 'Locked'
    : stage4State === 'completed'
    ? 'Selected'
    : stage4State === 'rejected'
    ? 'Not Selected'
    : isFinalWaitlisted
    ? 'Waitlisted'
    : isFinalOnHold
    ? 'On Hold'
    : isFinalFurtherEval
    ? 'Further Evaluation Required'
    : 'Decision Pending';

  const stage4Description = stage4IsLocked
    ? (stage4LockReason || PREREQUISITE_LOCK_MESSAGES.selection_result)
    : stage4State === 'completed'
    ? 'Congratulations! You have been officially selected for appointment by the hiring committee.'
    : stage4State === 'rejected'
    ? 'Following interview evaluation, your application was not selected for this position.'
    : isFinalWaitlisted
    ? 'Your application has been placed on the official candidate waitlist.'
    : isFinalOnHold
    ? 'Interview completed. Final selection decision is currently on hold / under committee review.'
    : isFinalFurtherEval
    ? 'Interview completed. Further committee evaluation is required before a final selection decision is issued.'
    : 'Interview completed and evaluated. Official HR selection result is pending committee review.';

  const stage4: RecruitmentStageInfo = {
    id: 'selection_result',
    order: 4,
    title: 'Selection Result',
    shortTitle: 'Selection',
    description: stage4Description,
    state: stage4State,
    statusBadge: stage4StatusBadge,
    isLocked: stage4IsLocked,
    lockReason: stage4LockReason,
    prerequisiteId: 'interview_process',
    actionUrl: stage4State === 'in_progress' ? '/candidate/interviews' : undefined,
    actionLabel: stage4State === 'in_progress' ? 'View Interview Status' : undefined,
    relevantDate: (app as any).final_selection_at || undefined,
  };

  const isTerminalFailure = stage3State === 'rejected' || stage4State === 'rejected';

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 5: Document Verification
  // ─────────────────────────────────────────────────────────────────────────────
  let stage5State: StageProgressState = 'pending';
  let stage5LockReason: string | undefined;

  if (isTerminalFailure) {
    stage5State = 'locked';
    stage5LockReason = 'Application has been closed following selection decision.';
  } else if (stage4State !== 'completed') {
    stage5State = 'locked';
    stage5LockReason = PREREQUISITE_LOCK_MESSAGES.document_verification;
  } else {
    const mandatoryTypes = ['aadhaar', 'qualification'];
    const uploadedMap = new Map(appDocs.map(d => [d.document_type, d.status]));

    const hasRejectedOrCorrection = appDocs.some(d => d.status === 'correction_required' || d.status === 'rejected');
    const allMandatoryVerified = mandatoryTypes.every(t => uploadedMap.get(t) === 'verified') && appDocs.length > 0;
    const allMandatoryUploaded = mandatoryTypes.every(t => uploadedMap.has(t));

    if (allMandatoryVerified && !hasRejectedOrCorrection) {
      stage5State = 'completed';
    } else if (hasRejectedOrCorrection) {
      stage5State = 'action_required';
    } else if (allMandatoryUploaded) {
      stage5State = 'in_progress'; // Uploaded, waiting for HR review
    } else {
      stage5State = 'action_required'; // Need to upload
    }
  }

  const stage5IsLocked = stage5State === 'locked';
  const stage5: RecruitmentStageInfo = {
    id: 'document_verification',
    order: 5,
    title: 'Document Verification',
    shortTitle: 'Documents',
    description: stage5IsLocked
      ? (stage5LockReason || PREREQUISITE_LOCK_MESSAGES.document_verification)
      : stage5State === 'completed'
      ? 'All submitted verification documents verified by HR.'
      : stage5State === 'action_required'
      ? 'Mandatory documents (Aadhaar, Educational Certificates) require your upload or correction.'
      : 'Documents submitted. Awaiting verification by HR team.',
    state: stage5State,
    statusBadge: stage5IsLocked
      ? 'Locked'
      : stage5State === 'completed'
      ? 'Verified'
      : stage5State === 'action_required'
      ? 'Upload Required'
      : 'Under Review',
    isLocked: stage5IsLocked,
    lockReason: stage5LockReason,
    prerequisiteId: 'selection_result',
    actionUrl: stage5State === 'action_required' ? '/candidate/documents' : undefined,
    actionLabel: stage5State === 'action_required' ? 'Upload Documents' : undefined,
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 6: Provisional Call Letter
  // ─────────────────────────────────────────────────────────────────────────────
  let stage6State: StageProgressState = 'pending';
  let stage6LockReason: string | undefined;

  if (isTerminalFailure) {
    stage6State = 'locked';
    stage6LockReason = 'Application closed.';
  } else if (stage5State !== 'completed') {
    stage6State = 'locked';
    stage6LockReason = PREREQUISITE_LOCK_MESSAGES.provisional_call_letter;
  } else {
    if (provisionalLetter) {
      if (provisionalLetter.signature_status === 'signed') {
        stage6State = 'completed';
      } else if (provisionalLetter.signature_status === 'expired') {
        stage6State = 'action_required';
      } else {
        stage6State = 'action_required'; // Letter issued, candidate must sign!
      }
    } else {
      stage6State = 'in_progress'; // Documents verified, awaiting HR to issue provisional letter
    }
  }

  const stage6IsLocked = stage6State === 'locked';
  const stage6: RecruitmentStageInfo = {
    id: 'provisional_call_letter',
    order: 6,
    title: 'Provisional Call Letter',
    shortTitle: 'Provisional Letter',
    description: stage6IsLocked
      ? (stage6LockReason || PREREQUISITE_LOCK_MESSAGES.provisional_call_letter)
      : stage6State === 'completed'
      ? `Provisional Call Letter #${provisionalLetter?.letter_number} signed and accepted.`
      : stage6State === 'action_required'
      ? `Provisional Call Letter issued! Please review and sign before ${provisionalLetter?.signing_deadline_at ? formatRecruitmentDate(provisionalLetter.signing_deadline_at) : 'deadline'}.`
      : 'Documents verified. HR administration is preparing your Provisional Call Letter.',
    state: stage6State,
    statusBadge: stage6IsLocked
      ? 'Locked'
      : stage6State === 'completed'
      ? 'Signed'
      : stage6State === 'action_required'
      ? 'Sign Required'
      : 'Preparing',
    isLocked: stage6IsLocked,
    lockReason: stage6LockReason,
    prerequisiteId: 'document_verification',
    actionUrl: stage6State === 'action_required' ? '/candidate/letters' : undefined,
    actionLabel: stage6State === 'action_required' ? 'Sign Provisional Letter' : undefined,
    relevantDate: provisionalLetter?.issued_at,
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 7: Onboarding Process (Includes Onboarding Fee Sub-Process)
  // ─────────────────────────────────────────────────────────────────────────────
  let stage7State: StageProgressState = 'pending';
  let stage7LockReason: string | undefined;

  // Check onboarding fee status
  const letterPayStatus = provisionalLetter?.onboarding_payment_status;
  const onboardingPayStatus = (onboardingFeePayment as any)?.payment_status || onboardingFeePayment?.status;
  const isActualPaidSuccess = onboardingPayStatus === 'success' || onboardingPayStatus === 'completed' || letterPayStatus === 'completed';
  const isActualWaived = onboardingPayStatus === 'waived' || letterPayStatus === 'waived';
  const isLetterNotApplicable = letterPayStatus === 'not_applicable';
  const hasOnboardingFee = (onboardingFeePayment && onboardingFeePayment.amount > 0) ||
    (letterPayStatus !== undefined && letterPayStatus !== 'not_applicable');

  if (isTerminalFailure) {
    stage7State = 'locked';
    stage7LockReason = 'Application closed.';
  } else if (stage6State !== 'completed') {
    stage7State = 'locked';
    stage7LockReason = PREREQUISITE_LOCK_MESSAGES.onboarding_process;
  } else if (isActualPaidSuccess) {
    stage7State = 'completed';
  } else if (isActualWaived) {
    stage7State = 'completed';
  } else if (isLetterNotApplicable || !hasOnboardingFee) {
    stage7State = 'completed';
  } else {
    stage7State = 'action_required';
  }

  const isStage7Waived = !isActualPaidSuccess && isActualWaived;
  const isStage7NotApplicable = isLetterNotApplicable || !hasOnboardingFee;
  const stage7IsLocked = stage7State === 'locked';

  const stage7StatusBadge = stage7IsLocked
    ? 'Locked'
    : isStage7NotApplicable
    ? 'Completed'
    : isStage7Waived
    ? 'Fee Waived'
    : stage7State === 'completed'
    ? 'Completed'
    : 'Payment Required';

  const stage7Description = stage7IsLocked
    ? (stage7LockReason || PREREQUISITE_LOCK_MESSAGES.onboarding_process)
    : isStage7NotApplicable
    ? 'Provisional terms accepted. Candidate onboarding profile and credentials active.'
    : isStage7Waived
    ? 'Onboarding process completed. Onboarding fee waived by administrative authorization.'
    : stage7State === 'completed'
    ? 'Onboarding process completed and onboarding fee successfully reconciled.'
    : 'Under MAHA-AGRI regulations, onboarding fee payment is required before training allocation.';

  const stage7: RecruitmentStageInfo = {
    id: 'onboarding_process',
    order: 7,
    title: 'Onboarding Process',
    shortTitle: 'Onboarding',
    description: stage7Description,
    state: stage7State,
    statusBadge: stage7StatusBadge,
    isLocked: stage7IsLocked,
    lockReason: stage7LockReason,
    prerequisiteId: 'provisional_call_letter',
    actionUrl: stage7State === 'action_required' ? '/candidate/payments' : undefined,
    actionLabel: stage7State === 'action_required' ? 'Pay Onboarding Fee' : undefined,
  };

  const isStage7Satisfied = stage7State === 'completed';

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 8: Training & Induction (Batch-Based Allocation)
  // ─────────────────────────────────────────────────────────────────────────────
  let stage8State: StageProgressState = 'pending';
  let stage8LockReason: string | undefined;

  if (isTerminalFailure) {
    stage8State = 'locked';
    stage8LockReason = 'Application closed.';
  } else if (!isStage7Satisfied) {
    stage8State = 'locked';
    stage8LockReason = PREREQUISITE_LOCK_MESSAGES.training;
  } else {
    // A candidate only appears as allocated if there is an explicit training allocation for this application
    if (trainingAllocation && (trainingAllocation.batch_id || trainingAllocation.batch)) {
      if (trainingAllocation.completion_status === 'completed') {
        stage8State = 'completed';
      } else if (trainingAllocation.completion_status === 'in_progress') {
        stage8State = 'in_progress';
      } else {
        stage8State = 'in_progress'; // Batch allocated, pending start / attendance
      }
    } else {
      stage8State = 'pending'; // Awaiting batch allocation by HR
    }
  }

  const stage8IsLocked = stage8State === 'locked';
  const stage8: RecruitmentStageInfo = {
    id: 'training',
    order: 8,
    title: 'Training & Induction',
    shortTitle: 'Training',
    description: stage8IsLocked
      ? (stage8LockReason || PREREQUISITE_LOCK_MESSAGES.training)
      : stage8State === 'completed'
      ? `Training completed successfully for batch "${trainingAllocation?.batch?.batch_code || trainingAllocation?.batch?.title || 'Assigned Batch'}".`
      : trainingAllocation?.batch
      ? `Allocated to batch "${trainingAllocation.batch.batch_code || trainingAllocation.batch.title}" (${trainingAllocation.batch.mode || 'Scheduled'}). Starts on ${trainingAllocation.batch.start_date || 'TBD'}.`
      : 'Onboarding complete. Awaiting official training batch allocation from HR training wing.',
    state: stage8State,
    statusBadge: stage8IsLocked
      ? 'Locked'
      : stage8State === 'completed'
      ? 'Completed'
      : trainingAllocation?.batch
      ? 'Batch Assigned'
      : 'Awaiting Batch',
    isLocked: stage8IsLocked,
    lockReason: stage8LockReason,
    prerequisiteId: 'onboarding_process',
    actionUrl: stage8State === 'in_progress' ? '/candidate/training' : undefined,
    actionLabel: stage8State === 'in_progress' ? 'View Training Schedule' : undefined,
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // STAGE 9: Final Joining Letter (Issued vs Pending vs Actually Joined)
  // ─────────────────────────────────────────────────────────────────────────────
  let stage9State: StageProgressState = 'pending';
  let stage9LockReason: string | undefined;

  const isActuallyJoined = app.status === 'completed' || finalLetter?.signature_status === 'signed' || Boolean((app as any).joining_confirmed);
  const isJoiningPending = !isActuallyJoined && Boolean(finalLetter?.joining_date);

  if (isTerminalFailure) {
    stage9State = 'locked';
    stage9LockReason = 'Application closed.';
  } else if (stage8State !== 'completed') {
    stage9State = 'locked';
    stage9LockReason = PREREQUISITE_LOCK_MESSAGES.final_joining_letter;
  } else {
    if (finalLetter) {
      if (isActuallyJoined) {
        stage9State = 'completed';
      } else {
        // Final Joining Letter Issued, joining is pending
        stage9State = 'action_required';
      }
    } else {
      stage9State = 'in_progress'; // Training completed, awaiting final letter generation
    }
  }

  const stage9IsLocked = stage9State === 'locked';
  const stage9StatusBadge = stage9IsLocked
    ? 'Locked'
    : isActuallyJoined
    ? 'Joined'
    : isJoiningPending
    ? 'Joining Pending'
    : finalLetter
    ? 'Letter Issued'
    : 'Under Final Approval';

  const stage9Description = stage9IsLocked
    ? (stage9LockReason || PREREQUISITE_LOCK_MESSAGES.final_joining_letter)
    : isActuallyJoined
    ? `Officially joined on ${formatRecruitmentDate(finalLetter?.joining_date || finalLetter?.signed_at || finalLetter?.issued_at)}. Induction completed.`
    : isJoiningPending
    ? `Final Joining Letter #${finalLetter?.letter_number} issued. Reporting scheduled for ${formatRecruitmentDate(finalLetter?.joining_date)} at ${finalLetter?.joining_venue || 'designated office'}.`
    : finalLetter
    ? `Official Final Appointment Letter #${finalLetter?.letter_number} issued. Ready for download.`
    : 'Training successfully verified. HR is generating your final official Joining Letter.';

  const stage9: RecruitmentStageInfo = {
    id: 'final_joining_letter',
    order: 9,
    title: 'Final Joining Letter',
    shortTitle: 'Joining Letter',
    description: stage9Description,
    state: stage9State,
    statusBadge: stage9StatusBadge,
    isLocked: stage9IsLocked,
    lockReason: stage9LockReason,
    prerequisiteId: 'training',
    actionUrl: finalLetter ? '/candidate/letters' : undefined,
    actionLabel: isActuallyJoined ? 'View Joining Letter' : (finalLetter ? 'Download Joining Letter' : undefined),
    relevantDate: finalLetter?.issued_at,
  };

  const allStages = [stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8, stage9];

  // Resolve Primary Action Required
  const actionRequiredStage = allStages.find(s => s.state === 'action_required');

  let nextAction: ApplicationRecruitmentJourney['nextAction'] = null;
  if (actionRequiredStage) {
    nextAction = {
      stageId: actionRequiredStage.id,
      title: `Action Required: ${actionRequiredStage.title}`,
      description: actionRequiredStage.description,
      buttonLabel: actionRequiredStage.actionLabel || 'Take Action',
      targetUrl: actionRequiredStage.actionUrl || '/candidate/dashboard',
      priority: actionRequiredStage.id === 'application_payment' || actionRequiredStage.id === 'provisional_call_letter' || actionRequiredStage.id === 'temporary_call_letter' ? 'urgent' : 'high',
    };
  } else if (isTerminalFailure) {
    nextAction = null;
  } else {
    const inProgressStage = allStages.find(s => s.state === 'in_progress');
    if (inProgressStage) {
      nextAction = {
        stageId: inProgressStage.id,
        title: `In Progress: ${inProgressStage.title}`,
        description: inProgressStage.description,
        buttonLabel: inProgressStage.actionLabel || 'View Status',
        targetUrl: inProgressStage.actionUrl || '/candidate/dashboard',
        priority: 'normal',
      };
    }
  }

  // Calculate Progress: The recruitment journey denominator is ALWAYS 9 stages
  // Waived and not_applicable stages count as satisfied prerequisites in progress calculations
  const completedStages = allStages.filter(s => s.state === 'completed' || s.state === 'not_applicable');
  const totalStagesCount = 9;
  const progressPercentage = Math.min(100, Math.round((completedStages.length / totalStagesCount) * 100));

  // Overall Status
  let overallStatus: ApplicationRecruitmentJourney['overallStatus'] = 'active';
  let overallStatusLabel = 'Application Active';

  if (isTerminalFailure) {
    overallStatus = 'rejected';
    overallStatusLabel = stage3State === 'rejected' ? 'Application Closed (Not Shortlisted)' : 'Application Closed (Not Selected)';
  } else if (stage9.state === 'completed' && stage9.statusBadge === 'Joined') {
    overallStatus = 'completed';
    overallStatusLabel = 'Recruitment Process Completed (Joined)';
  } else if (stage3.state === 'on_hold' || stage4.state === 'on_hold') {
    overallStatus = 'on_hold';
    overallStatusLabel = stage4.statusBadge === 'Waitlisted' ? 'Application Waitlisted' : 'Application On Hold';
  } else if (actionRequiredStage) {
    overallStatus = 'action_required';
    overallStatusLabel = 'Action Required';
  }

  // Current active stage (never fall through to locked Stage 9 on rejected/on_hold applications)
  const currentStage =
    allStages.find(s => s.state === 'rejected' || s.state === 'on_hold') ||
    allStages.find(s => s.state === 'action_required' || s.state === 'in_progress') ||
    allStages.find(s => s.state === 'pending') ||
    allStages[allStages.length - 1];

  return {
    applicationId: app.id,
    applicationNumber: app.application_number,
    jobTitle: job?.title || 'Job Position',
    currentStageId: currentStage.id,
    currentStageOrder: currentStage.order,
    currentStageTitle: currentStage.title,
    overallStatus,
    overallStatusLabel,
    stages: allStages,
    nextAction,
    completedStagesCount: completedStages.length,
    totalApplicableStagesCount: totalStagesCount,
    progressPercentage,
    effectiveWorkflowMode: bookingGate.mode,
    canBookInterviewSlot: isStage2Satisfied && bookingGate.unlocked,
  };
}

/**
 * Route Guard Helper: Validates whether a candidate can access a protected URL
 * based on whether they have at least one application where that stage is unlocked.
 */
export function validateCandidateStageAccess(
  stageId: RecruitmentStageId,
  journeys: ApplicationRecruitmentJourney[],
  activeApplicationId?: string
): { allowed: boolean; blockingReason: string; eligibleApplicationId?: string } {
  if (!journeys || journeys.length === 0) {
    return {
      allowed: false,
      blockingReason: 'No applications found. Please submit a job application first.',
    };
  }

  // If specific application targeted, evaluate it
  if (activeApplicationId) {
    const targetJourney = journeys.find(j => j.applicationId === activeApplicationId);
    if (!targetJourney) {
      return { allowed: false, blockingReason: 'Target application not found.' };
    }
    const stage = targetJourney.stages.find(s => s.id === stageId);
    if (!stage || stage.isLocked) {
      return {
        allowed: false,
        blockingReason: stage?.lockReason || PREREQUISITE_LOCK_MESSAGES[stageId] || 'This stage is currently locked.',
        eligibleApplicationId: undefined,
      };
    }
    return { allowed: true, blockingReason: '', eligibleApplicationId: targetJourney.applicationId };
  }

  // Check across all applications: Is stage unlocked in ANY application?
  const eligibleJourney = journeys.find(j => {
    const stage = j.stages.find(s => s.id === stageId);
    return stage && !stage.isLocked;
  });

  if (!eligibleJourney) {
    const defaultLockMsg = PREREQUISITE_LOCK_MESSAGES[stageId] || 'This stage is currently locked. Complete prerequisite stages first.';
    return {
      allowed: false,
      blockingReason: defaultLockMsg,
    };
  }

  return {
    allowed: true,
    blockingReason: '',
    eligibleApplicationId: eligibleJourney.applicationId,
  };
}

/**
 * Excludes uncharged checkout order-creation attempts ('initiated' / 'pending')
 * from candidate Payment Transaction History & Total Records counts so retries
 * or closed checkouts do not leave duplicate 'Initiated' rows next to 'Paid'.
 */
export function filterVisibleCandidatePayments<
  T extends { status?: string | null; payment_status?: string | null },
>(payments: T[]): T[] {
  if (!Array.isArray(payments)) return [];
  return payments.filter(p => {
    const rawStatus = String(p?.status || p?.payment_status || '').toLowerCase();
    return rawStatus !== 'initiated' && rawStatus !== 'pending';
  });
}
