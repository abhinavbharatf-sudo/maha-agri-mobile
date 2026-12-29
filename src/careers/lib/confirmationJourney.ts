import { isInterviewBookingUnlockedForApplication } from './recruitmentLifecycle.ts';
import type {
  InterviewWorkflowMode,
  RmsApplication,
  RmsInterviewBooking,
  RmsInterviewSlot,
  RmsJobPosting,
  RmsPayment,
} from './types';

export type JourneyStepVisualState =
  | 'completed'
  | 'current'
  | 'action_required'
  | 'upcoming'
  | 'on_hold'
  | 'expired'
  | 'closed';

export interface JourneyStepItem {
  id:
    | 'application_submitted'
    | 'payment_verification'
    | 'application_evaluation'
    | 'interview_invitation'
    | 'interview_scheduling'
    | 'interview_booking_available'
    | 'interview_confirmed'
    | 'final_evaluation';
  title: string;
  description: string;
  badgeText: string;
  state: JourneyStepVisualState;
}

export interface ConfirmationJourneySummary {
  mode: InterviewWorkflowMode;
  steps: JourneyStepItem[];
  hasApplicableFee: boolean;
  isFreeApplication?: boolean;
  isFeeExempted?: boolean;
  isPaymentVerified: boolean;
  isPaymentPending: boolean;
  isVerificationPending?: boolean;
  isPaymentFailed?: boolean;
  paymentTransactionRef?: string | null;
  paymentDate?: string | null;
  isBooked: boolean;
  canBookInterview: boolean;
  headerBadgeText: string;
  referenceStatusText: string;
  referenceStatusTone: 'emerald' | 'amber' | 'sky' | 'rose' | 'slate';
  guidanceTitle: string;
  guidanceMessage: string;
  guidanceTone: 'info' | 'action' | 'warning' | 'danger' | 'success';
  showPortalUpdateNotice?: boolean;
  portalUpdateSubheading?: string;
  portalUpdatePrimaryCopy?: string;
  portalUpdateResponsibilityCopy?: string;
  portalUpdateSecondaryCopy?: string;
  primaryActionKind: 'book_slot' | 'pay_fee' | 'dashboard';
  invitationExpiresAt: string | null;
}

export interface BuildConfirmationJourneyInput {
  application: Partial<
    Pick<
      RmsApplication,
      | 'status'
      | 'effective_workflow_mode'
      | 'screening_status'
      | 'interview_invitation_status'
      | 'interview_invitation_expires_at'
      | 'more_info_request_note'
      | 'fee_exempted'
      | 'fee_exemption_reason'
      | 'fee_exempted_at'
      | 'application_type_snapshot'
      | 'final_selection_status'
      | 'final_selection_remarks'
    >
  >;
  job?: Partial<
    Pick<
      RmsJobPosting,
      'interview_workflow_mode' | 'application_fee_amount' | 'title' | 'invitation_validity_days'
    >
  > | null;
  isPaymentVerified: boolean;
  latestFeePayment?: Partial<RmsPayment> | null;
  interviewBooking?: (RmsInterviewBooking & { slot?: RmsInterviewSlot }) | null;
  nowMs?: number;
}

function formatDisplayDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  try {
    const clean = String(dateStr).split('T')[0];
    const parts = clean.split('-');
    const d =
      parts.length === 3
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
        : new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return String(dateStr);
  }
}

function formatTime12h(timeStr?: string | null): string {
  if (!timeStr) return '';
  const clean = timeStr.trim().slice(0, 5);
  const [hStr, mStr] = clean.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (isNaN(h)) return clean;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 || 12;
  return `${displayH}:${m} ${ampm}`;
}

/**
 * Pure backend-driven state builder for Candidate Application Success & Selection Journey.
 * Ensures zero internal HR screening terminology or private remarks are exposed to candidates.
 */
export function buildCandidateConfirmationJourney(
  input: BuildConfirmationJourneyInput
): ConfirmationJourneySummary {
  const { application, job, interviewBooking, latestFeePayment } = input;
  const nowMs = input.nowMs ?? Date.now();
  const rawJobFee = Number(job?.application_fee_amount ?? 0);
  const payStatus = latestFeePayment?.status || null;
  const isFeeExempted = Boolean(application.fee_exempted) || payStatus === 'waived';
  const snapshotPaidAmount =
    application.application_type_snapshot === 'paid' && Number(latestFeePayment?.amount ?? 0) > 0
      ? Number(latestFeePayment?.amount ?? 0)
      : 0;
  const feeAmount = rawJobFee > 0 ? rawJobFee : snapshotPaidAmount;
  const isHistoricalPaidPending =
    application.application_type_snapshot === 'paid' &&
    (application.status === 'payment_pending' || application.status === 'payment_failed' || payStatus === 'pending' || payStatus === 'initiated' || payStatus === 'failed');
  const isFreeApplication =
    !isFeeExempted &&
    (application.application_type_snapshot === 'free' || (feeAmount <= 0 && !isHistoricalPaidPending));
  const hasApplicableFee = !isFreeApplication && !isFeeExempted && (feeAmount > 0 || isHistoricalPaidPending);
  const isVerificationPending = hasApplicableFee && payStatus === 'initiated';
  const isPaymentFailed = hasApplicableFee && (payStatus === 'failed' || application.status === 'payment_failed');
  const isPaymentVerified =
    isFreeApplication ||
    isFeeExempted ||
    payStatus === 'success' ||
    (!isHistoricalPaidPending && Boolean(input.isPaymentVerified));
  const isPaymentPending = hasApplicableFee && !isPaymentVerified && !isVerificationPending;
  const paymentTransactionRef = latestFeePayment?.gateway_payment_id ?? null;
  const paymentDate = latestFeePayment?.completed_at ?? application.fee_exempted_at ?? null;

  const paymentStep: JourneyStepItem = (() => {
    if (isFeeExempted) {
      return {
        id: 'payment_verification',
        title: 'Application Fee Payment',
        description: application.fee_exemption_reason
          ? `Application Fee Waived (${application.fee_exemption_reason}).`
          : 'Application fee has been waived under authorized exemption.',
        badgeText: 'Application Fee Waived',
        state: 'completed',
      };
    }
    if (isFreeApplication) {
      return {
        id: 'payment_verification',
        title: 'Application Fee Payment',
        description: 'No application fee applies for this recruitment position.',
        badgeText: 'No Application Fee',
        state: 'completed',
      };
    }
    if (isPaymentVerified) {
      const refText = paymentTransactionRef ? ` (Ref: ${paymentTransactionRef})` : '';
      const dateText = paymentDate ? ` on ${formatDisplayDate(paymentDate)}` : '';
      return {
        id: 'payment_verification',
        title: 'Application Fee Payment',
        description: `Payment of ₹${feeAmount.toLocaleString('en-IN')} completed${refText}${dateText}.`,
        badgeText: 'Payment Successful',
        state: 'completed',
      };
    }
    if (isVerificationPending) {
      return {
        id: 'payment_verification',
        title: 'Application Fee Payment',
        description: `Payment transaction of ₹${feeAmount.toLocaleString('en-IN')} is awaiting gateway verification.`,
        badgeText: 'Verification Pending',
        state: 'current',
      };
    }
    if (isPaymentFailed) {
      return {
        id: 'payment_verification',
        title: 'Application Fee Payment',
        description: `Last payment attempt of ₹${feeAmount.toLocaleString('en-IN')} failed. Please retry payment to proceed.`,
        badgeText: 'Payment Failed',
        state: 'action_required',
      };
    }
    return {
      id: 'payment_verification',
      title: 'Application Fee Payment',
      description: `Complete the applicable fee payment of ₹${feeAmount.toLocaleString('en-IN')} to unlock the next stage.`,
      badgeText: 'Payment Pending',
      state: 'action_required',
    };
  })();

  const gate = isInterviewBookingUnlockedForApplication(
    application,
    job || undefined,
    'hr_screening',
    nowMs,
  );

  // Re-evaluate expiry deterministically if caller passed custom nowMs
  const parsedExp = gate.expiresAt ? Date.parse(gate.expiresAt) : NaN;
  const isExpired =
    gate.invitationStatus === 'expired' ||
    (gate.invitationStatus === 'sent' && Number.isFinite(parsedExp) && parsedExp <= nowMs);

  const postInterviewStatuses = new Set([
    'interview_scheduled',
    'interview_completed',
    'documents_pending',
    'documents_verified',
    'selected',
    'wait_list',
    'appointment_issued',
    'onboarding_pending',
    'completed',
  ]);

  const isBooked =
    Boolean(interviewBooking) ||
    postInterviewStatuses.has(application.status || '') ||
    gate.invitationStatus === 'accepted_booked';

  const bookedDateText = formatDisplayDate(
    interviewBooking?.slot?.slot_date || interviewBooking?.booked_at
  );
  const bookedTimeText = formatTime12h(interviewBooking?.slot?.slot_time);
  const bookedSummary =
    bookedDateText && bookedTimeText
      ? `Your interview is confirmed for ${bookedDateText} at ${bookedTimeText}.`
      : 'Your interview slot has been confirmed.';

  const paymentFields = {
    hasApplicableFee,
    isFreeApplication,
    isFeeExempted,
    isPaymentVerified,
    isPaymentPending,
    isVerificationPending,
    isPaymentFailed,
    paymentTransactionRef,
    paymentDate,
  };

  // ── MODE A: Direct Interview Booking ────────────────────────────────────────
  if (gate.mode === 'direct_interview') {
    const canBook = !isPaymentPending && !isVerificationPending && !isBooked && gate.unlocked;
    const isRejectedOrWithdrawn =
      application.status === 'rejected' || application.status === 'withdrawn';

    const steps: JourneyStepItem[] = [
      {
        id: 'application_submitted',
        title: 'Application Submitted',
        description: 'Your application has been successfully registered.',
        badgeText: 'Completed',
        state: 'completed',
      },
      paymentStep,
    ];

    steps.push({
      id: 'interview_booking_available',
      title: 'Interview Slot Booked',
      description: isBooked
        ? 'You have completed your interview slot selection.'
        : isRejectedOrWithdrawn
        ? 'Interview booking is currently closed for this application.'
        : isPaymentPending || isVerificationPending
        ? 'Interview slot booking opens immediately once payment verification is complete.'
        : 'Your application qualifies for direct scheduling. Select an available interview slot to proceed.',
      badgeText: isBooked
        ? 'Completed'
        : isRejectedOrWithdrawn
        ? 'Closed'
        : isPaymentPending || isVerificationPending
        ? 'Upcoming'
        : 'Ready to Book',
      state: isBooked
        ? 'completed'
        : isRejectedOrWithdrawn
        ? 'closed'
        : isPaymentPending || isVerificationPending
        ? 'upcoming'
        : 'current',
    });

    steps.push({
      id: 'interview_confirmed',
      title: 'Interview',
      description: isBooked
        ? bookedSummary
        : 'Once you confirm a slot, your interview schedule details will appear here.',
      badgeText: isBooked ? 'Confirmed' : 'Upcoming',
      state: isBooked ? 'completed' : 'upcoming',
    });

    if (isVerificationPending) {
      return {
        mode: gate.mode,
        steps,
        ...paymentFields,
        isBooked,
        canBookInterview: false,
        headerBadgeText: 'PAYMENT VERIFICATION PENDING',
        referenceStatusText: 'Verification Pending',
        referenceStatusTone: 'amber',
        guidanceTitle: 'Payment Verification In Progress',
        guidanceMessage: `Your payment of ₹${feeAmount.toLocaleString('en-IN')} is awaiting gateway verification. Please wait for confirmation before retrying.`,
        guidanceTone: 'warning',
        primaryActionKind: 'dashboard',
        invitationExpiresAt: null,
      };
    }

    if (isPaymentPending) {
      return {
        mode: gate.mode,
        steps,
        ...paymentFields,
        isBooked,
        canBookInterview: false,
        headerBadgeText: isPaymentFailed ? 'PAYMENT FAILED' : 'APPLICATION RECEIVED',
        referenceStatusText: isPaymentFailed ? 'Payment Failed' : 'Payment Pending',
        referenceStatusTone: isPaymentFailed ? 'rose' : 'amber',
        guidanceTitle: 'What Should You Do Now?',
        guidanceMessage: isPaymentFailed
          ? `Your previous payment attempt of ₹${feeAmount.toLocaleString('en-IN')} could not be completed. Retry payment below to unlock direct interview slot booking.`
          : `Please complete your application fee of ₹${feeAmount.toLocaleString('en-IN')} using secure online checkout to unlock interview slot booking immediately.`,
        guidanceTone: isPaymentFailed ? 'danger' : 'warning',
        primaryActionKind: 'pay_fee',
        invitationExpiresAt: null,
      };
    }

    if (isBooked) {
      return {
        mode: gate.mode,
        steps,
        ...paymentFields,
        isBooked,
        canBookInterview: false,
        headerBadgeText: 'INTERVIEW CONFIRMED',
        referenceStatusText: 'Interview Confirmed',
        referenceStatusTone: 'emerald',
        guidanceTitle: 'Interview Scheduled',
        guidanceMessage: bookedSummary,
        guidanceTone: 'success',
        primaryActionKind: 'dashboard',
        invitationExpiresAt: null,
      };
    }

    if (canBook) {
      return {
        mode: gate.mode,
        steps,
        ...paymentFields,
        isBooked,
        canBookInterview: true,
        headerBadgeText: 'APPLICATION RECEIVED',
        referenceStatusText: 'Submitted',
        referenceStatusTone: 'emerald',
        guidanceTitle: 'What Should You Do Now?',
        guidanceMessage:
          'You can now book an available online interview slot using the action button below. Slots are confirmed instantly.',
        guidanceTone: 'action',
        primaryActionKind: 'book_slot',
        invitationExpiresAt: null,
      };
    }

    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION RECEIVED',
      referenceStatusText: 'Closed',
      referenceStatusTone: 'slate',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'You can review your application status, interview schedule, and further instructions anytime by signing in to the Official ABHINAV BHARAT FOUNDATION Recruitment Portal using your registered mobile number.',
      guidanceTone: 'info',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  // ── MODE B: Controlled Application Screening & 7-Stage Final Selection Flow ───
  const scr = gate.screeningStatus;
  const finalSel = application.final_selection_status || null;
  const isScreeningRejected = scr === 'rejected';
  const isFinalSelected =
    finalSel === 'selected' ||
    ['selected', 'appointment_issued', 'completed'].includes(application.status || '');
  const isFinalRejected =
    !isScreeningRejected &&
    (finalSel === 'rejected' ||
      (application.status === 'rejected' &&
        (Boolean(interviewBooking) ||
          scr === 'shortlisted' ||
          gate.invitationStatus === 'accepted_booked')));
  const isFinalOnHold =
    finalSel === 'on_hold' ||
    finalSel === 'wait_list' ||
    finalSel === 'waitlisted' ||
    application.status === 'wait_list';
  const isInterviewDone =
    isFinalSelected ||
    isFinalRejected ||
    isFinalOnHold ||
    finalSel === 'further_evaluation' ||
    application.status === 'interview_completed' ||
    interviewBooking?.attendance_status === 'present';
  const isFurtherEvalRequired =
    finalSel === 'further_evaluation' ||
    (isInterviewDone && !isFinalSelected && !isFinalRejected && !isFinalOnHold);
  const isPreScreeningRejected =
    isScreeningRejected ||
    (application.status === 'rejected' && !isFinalRejected && !isBooked && !isInterviewDone);
  const isPreScreeningOnHold = scr === 'on_hold' && !isInterviewDone && !isBooked;
  const isMoreInfo = scr === 'more_info_requested';
  const isInfoSubmitted = scr === 'info_submitted';
  const isShortlisted = scr === 'shortlisted' || isBooked || isInterviewDone;
  const isEffectiveBooked = isBooked || isInterviewDone;
  const invitationSentValid =
    isShortlisted &&
    (isEffectiveBooked || (gate.invitationStatus === 'sent' && !isExpired));
  const invitationPendingDelivery =
    isShortlisted && !invitationSentValid && !isExpired && !isEffectiveBooked;
  const canBookModeB =
    !isPaymentPending &&
    !isVerificationPending &&
    !isEffectiveBooked &&
    invitationSentValid &&
    !isExpired &&
    !isPreScreeningRejected &&
    !isPreScreeningOnHold;
  const validityDays = Number(job?.invitation_validity_days ?? 5) || 5;

  const portalUpdateFields = {
    showPortalUpdateNotice: true,
    portalUpdateSubheading: 'Stay Updated on the Recruitment Portal',
    portalUpdatePrimaryCopy:
      'Please visit the Official ABHINAV BHARAT FOUNDATION Recruitment Portal regularly and sign in using the mobile number registered with your application to check your application status, interview schedule, and further instructions.',
    portalUpdateResponsibilityCopy:
      'Important: Candidates are responsible for regularly checking the Recruitment Portal for updates related to their applications.',
    portalUpdateSecondaryCopy:
      'WhatsApp notifications may also be sent as additional updates. However, you are advised to check the Recruitment Portal regularly, even if you do not receive a WhatsApp message.',
  };

  const evalStep: JourneyStepItem = (() => {
    if (isPaymentPending || isVerificationPending) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          'Your application screening will begin as soon as the applicable application fee payment is completed.',
        badgeText: 'Upcoming',
        state: 'upcoming',
      };
    }
    if (isPreScreeningRejected) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          'Your application screening is complete. Your profile was not shortlisted for the interview stage.',
        badgeText: 'Not Shortlisted',
        state: 'closed',
      };
    }
    if (isPreScreeningOnHold) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          'Your application is currently On Hold under screening review. Please check the Recruitment Portal for updates.',
        badgeText: 'On Hold',
        state: 'on_hold',
      };
    }
    if (isShortlisted) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          'Your application screening has been completed and shortlisted.',
        badgeText: 'Completed',
        state: 'completed',
      };
    }
    if (isMoreInfo) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          application.more_info_request_note ||
          'Additional information has been requested to complete your application screening.',
        badgeText: 'Action Required',
        state: 'action_required',
      };
    }
    if (isInfoSubmitted) {
      return {
        id: 'application_evaluation',
        title: 'Application Screening',
        description:
          'Your updated details have been received and are under screening review.',
        badgeText: 'In Progress',
        state: 'current',
      };
    }
    return {
      id: 'application_evaluation',
      title: 'Application Screening',
      description:
        'Your application is being reviewed for eligibility and shortlisting.',
      badgeText: 'Awaiting Evaluation',
      state: 'current',
    };
  })();

  const inviteStep: JourneyStepItem = (() => {
    if (isPreScreeningRejected) {
      return {
        id: 'interview_invitation',
        title: 'Interview Slot Booking Invitation',
        description: 'Selection process closed prior to interview invitation.',
        badgeText: 'Closed',
        state: 'closed',
      };
    }
    if (isPreScreeningOnHold) {
      return {
        id: 'interview_invitation',
        title: 'Interview Slot Booking Invitation',
        description: 'Slot booking invitation will follow if shortlisted after screening review.',
        badgeText: 'Upcoming',
        state: 'upcoming',
      };
    }
    if (isExpired && !isEffectiveBooked) {
      return {
        id: 'interview_invitation',
        title: 'Interview Slot Booking Invitation',
        description:
          `Your ${validityDays}-day interview slot booking invitation window has expired.`,
        badgeText: 'Invitation Expired',
        state: 'expired',
      };
    }
    if (invitationSentValid || isEffectiveBooked) {
      const expLabel = gate.expiresAt ? formatDisplayDate(gate.expiresAt) : '';
      return {
        id: 'interview_invitation',
        title: 'Interview Slot Booking Invitation',
        description: expLabel
          ? `Interview slot booking invitation unlocked on the portal (booking window valid until ${expLabel}).`
          : 'Interview slot booking invitation has been unlocked on the Recruitment Portal.',
        badgeText: 'Completed',
        state: 'completed',
      };
    }
    if (invitationPendingDelivery) {
      return {
        id: 'interview_invitation',
        title: 'Interview Slot Booking Invitation',
        description:
          'Your profile is shortlisted. Your interview slot booking invitation is being prepared on the Recruitment Portal.',
        badgeText: 'Preparing Invitation',
        state: 'current',
      };
    }
    return {
      id: 'interview_invitation',
      title: 'Interview Slot Booking Invitation',
      description:
        'If shortlisted, interview slot booking access and updates will appear on the Recruitment Portal.',
      badgeText: 'Upcoming',
      state: 'upcoming',
    };
  })();

  const schedulingStep: JourneyStepItem = (() => {
    if (isEffectiveBooked) {
      return {
        id: 'interview_scheduling',
        title: 'Interview Slot Booked',
        description: 'You have completed selecting your interview slot.',
        badgeText: 'Completed',
        state: 'completed',
      };
    }
    if (isPreScreeningRejected || isExpired) {
      return {
        id: 'interview_scheduling',
        title: 'Interview Slot Booked',
        description:
          'You can select an available interview slot after receiving an active invitation.',
        badgeText: 'Unavailable',
        state: 'closed',
      };
    }
    if (canBookModeB) {
      return {
        id: 'interview_scheduling',
        title: 'Interview Slot Booked',
        description:
          'Your booking window is active. Select an available interview slot now.',
        badgeText: 'In Progress',
        state: 'current',
      };
    }
    return {
      id: 'interview_scheduling',
      title: 'Interview Slot Booked',
      description:
        'You can select an available interview slot once your invitation is active.',
      badgeText: 'Upcoming',
      state: 'upcoming',
    };
  })();

  const interviewStep: JourneyStepItem = (() => {
    if (isPreScreeningRejected || isExpired) {
      return {
        id: 'interview_confirmed',
        title: 'Interview',
        description: 'Interview stage closed.',
        badgeText: 'Closed',
        state: 'closed',
      };
    }
    if (isInterviewDone) {
      return {
        id: 'interview_confirmed',
        title: 'Interview',
        description: 'Interview conducted and assessment submitted for final evaluation.',
        badgeText: 'Completed',
        state: 'completed',
      };
    }
    if (isEffectiveBooked) {
      return {
        id: 'interview_confirmed',
        title: 'Interview',
        description: bookedSummary,
        badgeText: 'Scheduled',
        state: 'current',
      };
    }
    return {
      id: 'interview_confirmed',
      title: 'Interview',
      description: 'Your scheduled interview date, time, and attendance details will appear here.',
      badgeText: 'Upcoming',
      state: 'upcoming',
    };
  })();

  const finalEvaluationStep: JourneyStepItem = (() => {
    if (isPreScreeningRejected || isExpired) {
      return {
        id: 'final_evaluation',
        title: 'Final Evaluation & Selection',
        description: 'Selection process closed prior to final evaluation.',
        badgeText: 'Closed',
        state: 'closed',
      };
    }
    if (isFinalSelected) {
      return {
        id: 'final_evaluation',
        title: 'Final Evaluation & Selection',
        description:
          'Congratulations! Your application has been approved in the Final Evaluation & Selection stage.',
        badgeText: 'Selected',
        state: 'completed',
      };
    }
    if (isFinalRejected) {
      return {
        id: 'final_evaluation',
        title: 'Final Evaluation & Selection',
        description:
          'Following final committee evaluation, your application was not selected for this position.',
        badgeText: 'Rejected',
        state: 'closed',
      };
    }
    if (isFinalOnHold) {
      return {
        id: 'final_evaluation',
        title: 'Final Evaluation & Selection',
        description:
          'Your application is currently On Hold under final selection review. Please check the Recruitment Portal regularly for updates.',
        badgeText: 'On Hold',
        state: 'on_hold',
      };
    }
    if (isFurtherEvalRequired) {
      return {
        id: 'final_evaluation',
        title: 'Final Evaluation & Selection',
        description:
          'Interview completed. Further committee evaluation is required before a final selection decision is issued.',
        badgeText: 'Further Evaluation Required',
        state: 'current',
      };
    }
    return {
      id: 'final_evaluation',
      title: 'Final Evaluation & Selection',
      description:
        'Final selection decision (Selected, On Hold, Further Evaluation, or Rejected) will be published here by authorized HR administration.',
      badgeText: 'Upcoming',
      state: 'upcoming',
    };
  })();

  const steps: JourneyStepItem[] = [
    {
      id: 'application_submitted',
      title: 'Application Submitted',
      description: 'Your application has been successfully registered.',
      badgeText: 'Completed',
      state: 'completed',
    },
    paymentStep,
    evalStep,
    inviteStep,
    schedulingStep,
    interviewStep,
    finalEvaluationStep,
  ];

  if (isVerificationPending) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: 'PAYMENT VERIFICATION PENDING',
      referenceStatusText: 'Verification Pending',
      referenceStatusTone: 'amber',
      guidanceTitle: 'Payment Verification In Progress',
      guidanceMessage: `Your payment of ₹${feeAmount.toLocaleString('en-IN')} is awaiting gateway confirmation before application evaluation begins.`,
      guidanceTone: 'warning',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isPaymentPending) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: isPaymentFailed ? 'PAYMENT FAILED' : 'APPLICATION RECEIVED',
      referenceStatusText: isPaymentFailed ? 'Payment Failed' : 'Payment Pending',
      referenceStatusTone: isPaymentFailed ? 'rose' : 'amber',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage: isPaymentFailed
        ? `Your previous fee payment attempt of ₹${feeAmount.toLocaleString('en-IN')} failed. Retry payment below to move forward to application evaluation.`
        : `Please complete the application processing fee of ₹${feeAmount.toLocaleString('en-IN')} so your application can move forward to evaluation.`,
      guidanceTone: isPaymentFailed ? 'danger' : 'warning',
      primaryActionKind: 'pay_fee',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isFinalSelected) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: 'SELECTED',
      referenceStatusText: 'Selected',
      referenceStatusTone: 'emerald',
      guidanceTitle: 'Selection Confirmed',
      guidanceMessage:
        'Congratulations! You have been selected in the Final Evaluation & Selection stage. Sign in to the Official ABHINAV BHARAT FOUNDATION Recruitment Portal using your registered mobile number to complete document verification and onboarding steps.',
      guidanceTone: 'success',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isFinalRejected) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: 'EVALUATION COMPLETE',
      referenceStatusText: 'Rejected',
      referenceStatusTone: 'rose',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'Following final committee evaluation, your application was not selected for this role. You may review your application history on the Official ABHINAV BHARAT FOUNDATION Recruitment Portal.',
      guidanceTone: 'danger',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  if (isFinalOnHold) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: 'FINAL EVALUATION ON HOLD',
      referenceStatusText: 'On Hold',
      referenceStatusTone: 'amber',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'Your application is currently On Hold pending final committee review.',
      guidanceTone: 'info',
      ...portalUpdateFields,
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isFurtherEvalRequired) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked: isEffectiveBooked,
      canBookInterview: false,
      headerBadgeText: 'FURTHER EVALUATION REQUIRED',
      referenceStatusText: 'Further Evaluation Required',
      referenceStatusTone: 'sky',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'Your interview has been completed and further committee evaluation is in progress.',
      guidanceTone: 'info',
      ...portalUpdateFields,
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isBooked) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'INTERVIEW CONFIRMED',
      referenceStatusText: 'Interview Confirmed',
      referenceStatusTone: 'emerald',
      guidanceTitle: 'Interview Scheduled',
      guidanceMessage: bookedSummary,
      guidanceTone: 'success',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (canBookModeB) {
    const expLabel = gate.expiresAt ? formatDisplayDate(gate.expiresAt) : '';
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: true,
      headerBadgeText: 'INVITATION ACTIVE',
      referenceStatusText: 'Invitation Issued',
      referenceStatusTone: 'emerald',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage: expLabel
        ? `You have been shortlisted and your slot booking window is active on the Recruitment Portal until ${expLabel}. Please book your interview slot below.`
        : 'You have been shortlisted and your slot booking window is active on the Recruitment Portal. Please book your interview slot below.',
      guidanceTone: 'action',
      primaryActionKind: 'book_slot',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isExpired) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION RECEIVED',
      referenceStatusText: 'Invitation Expired',
      referenceStatusTone: 'rose',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        `Your ${validityDays}-day interview invitation window has expired. Please sign in to the Official ABHINAV BHARAT FOUNDATION Recruitment Portal using your registered mobile number to check your status or any re-invitation updates.`,
      guidanceTone: 'danger',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: gate.expiresAt ?? null,
    };
  }

  if (isPreScreeningRejected) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION RECEIVED',
      referenceStatusText: 'Not Shortlisted',
      referenceStatusTone: 'rose',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'No further action is needed for this position. You can check your application history or explore other opportunities from the Official ABHINAV BHARAT FOUNDATION Recruitment Portal.',
      guidanceTone: 'danger',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  if (isPreScreeningOnHold) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION ON HOLD',
      referenceStatusText: 'On Hold',
      referenceStatusTone: 'amber',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'Your application screening is currently On Hold under review.',
      guidanceTone: 'info',
      ...portalUpdateFields,
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  if (isMoreInfo) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION RECEIVED',
      referenceStatusText: 'Additional Details Needed',
      referenceStatusTone: 'amber',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        application.more_info_request_note ||
        'Please sign in to the Official ABHINAV BHARAT FOUNDATION Recruitment Portal with your registered mobile number and submit the requested details so your application evaluation can continue.',
      guidanceTone: 'warning',
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  if (invitationPendingDelivery) {
    return {
      mode: gate.mode,
      steps,
      ...paymentFields,
      isBooked,
      canBookInterview: false,
      headerBadgeText: 'APPLICATION RECEIVED',
      referenceStatusText: 'Shortlisted',
      referenceStatusTone: 'emerald',
      guidanceTitle: 'What Should You Do Now?',
      guidanceMessage:
        'Your application has been shortlisted and your interview slot booking invitation is being prepared.',
      guidanceTone: 'info',
      ...portalUpdateFields,
      primaryActionKind: 'dashboard',
      invitationExpiresAt: null,
    };
  }

  return {
    mode: gate.mode,
    steps,
    ...paymentFields,
    isBooked,
    canBookInterview: false,
    headerBadgeText: 'APPLICATION RECEIVED',
    referenceStatusText: isInfoSubmitted ? 'In Evaluation' : 'Submitted',
    referenceStatusTone: 'emerald',
    guidanceTitle: 'What Should You Do Now?',
    guidanceMessage:
      'Your application has been successfully submitted. No immediate action is required at this stage.',
    guidanceTone: 'info',
    ...portalUpdateFields,
    primaryActionKind: 'dashboard',
    invitationExpiresAt: null,
  };
}
