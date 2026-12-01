/**
 * MAHA-AGRI Exclusive District Business Partner (EDBP)
 * Centralized Server & Client Sequential Workflow Engine
 *
 * Strict Canonical 16-Step Enterprise Lifecycle:
 * 1.  Partnership Information & Acceptance
 * 2.  WhatsApp OTP Authentication
 * 3.  Application Form (Drafting & Validation)
 * 4.  Application Submission
 * 5.  Admin Screening
 * 6.  Online Meeting Slot Booking
 * 7.  Online Meeting
 * 8.  Final Evaluation
 * 9.  Provisional Selection
 * 10. Document Upload
 * 11. Document Verification
 * 12. Final Selection
 * 13. Partner Onboarding Payment
 * 14. Payment Verification
 * 15. Partner Onboarding & Training
 * 16. Official District Business Partner
 */

import type {
  EdbpApplication,
  EdbpStageKey,
  EdbpWorkflowStatus,
  EdbpStageDefinition,
  EdbpPartnerProfile,
  EdbpApplicationSubStage,
} from './types';

export const EDBP_STAGES: EdbpStageDefinition[] = [
  {
    order: 1,
    key: 'information_acceptance',
    label: 'Information & Acceptance',
    description: 'Project introduction, role expectations, and acceptance',
    prerequisiteKey: null,
    actorRole: 'applicant',
  },
  {
    order: 2,
    key: 'whatsapp_auth',
    label: 'WhatsApp Authentication',
    description: 'Verified mobile session via WhatsApp OTP',
    prerequisiteKey: 'information_acceptance',
    actorRole: 'applicant',
  },
  {
    order: 3,
    key: 'application_form',
    label: 'Application Form',
    description: 'Comprehensive 8-section partnership draft preparation',
    prerequisiteKey: 'whatsapp_auth',
    actorRole: 'applicant',
  },
  {
    order: 4,
    key: 'application_submission',
    label: 'Application Submission',
    description: 'Final submission and application number generation',
    prerequisiteKey: 'application_form',
    actorRole: 'applicant',
  },
  {
    order: 5,
    key: 'admin_screening',
    label: 'Admin Screening',
    description: 'Initial eligibility verification by Screening Staff',
    prerequisiteKey: 'application_submission',
    actorRole: 'screening_staff',
  },
  {
    order: 6,
    key: 'meeting_booking',
    label: 'Online Meeting Slot Booking',
    description: 'Atomic slot reservation by eligible applicant',
    prerequisiteKey: 'admin_screening',
    actorRole: 'applicant',
  },
  {
    order: 7,
    key: 'online_meeting',
    label: 'Online Meeting',
    description: 'Video interview and mutual expectation alignment',
    prerequisiteKey: 'meeting_booking',
    actorRole: 'evaluation_staff',
  },
  {
    order: 8,
    key: 'final_evaluation',
    label: 'Final Evaluation',
    description: '100-point multi-parameter scoring and recommendation',
    prerequisiteKey: 'online_meeting',
    actorRole: 'evaluation_staff',
  },
  {
    order: 9,
    key: 'provisional_selection',
    label: 'Provisional Selection',
    description: 'Management Provisional Selection issuance',
    prerequisiteKey: 'final_evaluation',
    actorRole: 'executive_management',
  },
  {
    order: 10,
    key: 'document_upload',
    label: 'Document Upload',
    description: 'Entity-specific legal and registration KYC upload',
    prerequisiteKey: 'provisional_selection',
    actorRole: 'applicant',
  },
  {
    order: 11,
    key: 'document_verification',
    label: 'Document Verification',
    description: 'Inspection and verification of uploaded documents',
    prerequisiteKey: 'document_upload',
    actorRole: 'screening_staff',
  },
  {
    order: 12,
    key: 'final_selection',
    label: 'Final Selection',
    description: 'Executive Management Final Selection approval',
    prerequisiteKey: 'document_verification',
    actorRole: 'executive_management',
  },
  {
    order: 13,
    key: 'onboarding_payment',
    label: 'Partner Onboarding Payment',
    description: 'Initiation of onboarding payment via approved Razorpay adapter',
    prerequisiteKey: 'final_selection',
    actorRole: 'applicant',
  },
  {
    order: 14,
    key: 'payment_verification',
    label: 'Payment Verification',
    description: 'Server-side cryptographic verification and receipt generation',
    prerequisiteKey: 'onboarding_payment',
    actorRole: 'system',
  },
  {
    order: 15,
    key: 'onboarding_training',
    label: 'Partner Onboarding & Training',
    description: 'Agreement signing, platform orientation, and induction',
    prerequisiteKey: 'payment_verification',
    actorRole: 'screening_staff',
  },
  {
    order: 16,
    key: 'official_partner',
    label: 'Official District Business Partner',
    description: 'Authorized District Partner credential generation and activation',
    prerequisiteKey: 'onboarding_training',
    actorRole: 'executive_management',
  },
];

export interface EdbpJourneyStageState {
  order: number;
  key: EdbpStageKey;
  label: string;
  description: string;
  state: 'locked' | 'current' | 'completed' | 'rejected' | 'action_required';
  actorRole: string;
  unlockedAt?: string;
  completedAt?: string;
  blockingReason?: string;
}

export function evaluateEdbpWorkflow(app: EdbpApplication | null): {
  stages: EdbpJourneyStageState[];
  currentStage: EdbpJourneyStageState;
  overallStatus: 'draft' | 'in_progress' | 'action_required' | 'completed' | 'rejected';
  nextAction?: { label: string; url: string };
} {
  if (!app) {
    const defaultStages: EdbpJourneyStageState[] = EDBP_STAGES.map((s, idx) => ({
      order: s.order,
      key: s.key,
      label: s.label,
      description: s.description,
      state: idx === 0 ? 'current' : 'locked',
      actorRole: s.actorRole,
      blockingReason: idx === 0 ? undefined : 'Complete previous stage first',
    }));
    return {
      stages: defaultStages,
      currentStage: defaultStages[0],
      overallStatus: 'in_progress',
      nextAction: { label: 'Review Guidelines', url: '/district-partner/info' },
    };
  }

  const s = app.status;
  const isRejected = s === 'rejected' || s === 'not_eligible';

  const stages: EdbpJourneyStageState[] = EDBP_STAGES.map((def) => {
    let state: 'locked' | 'current' | 'completed' | 'rejected' | 'action_required' = 'locked';
    let blockingReason: string | undefined;

    switch (def.key) {
      case 'information_acceptance':
      case 'whatsapp_auth':
        state = 'completed';
        break;

      case 'application_form':
        if (s === 'draft') {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'application_submission':
        if (s === 'draft') {
          state = 'action_required';
          blockingReason = 'Submit your completed application form';
        } else {
          state = 'completed';
        }
        break;

      case 'admin_screening':
        if (['draft'].includes(s)) {
          state = 'locked';
          blockingReason = 'Submit your application to enter screening queue';
        } else if (['submitted', 'under_screening'].includes(s)) {
          state = 'current';
        } else if (s === 'clarification_required') {
          state = 'action_required';
        } else if (s === 'not_eligible') {
          state = 'rejected';
        } else {
          state = 'completed';
        }
        break;

      case 'meeting_booking':
        if (['draft', 'submitted', 'under_screening', 'clarification_required', 'not_eligible'].includes(s)) {
          state = 'locked';
          blockingReason = 'Requires Screening approval by Admin first';
        } else if (s === 'eligible_for_meeting') {
          state = 'action_required';
        } else {
          state = 'completed';
        }
        break;

      case 'online_meeting':
        if (['draft', 'submitted', 'under_screening', 'eligible_for_meeting', 'clarification_required', 'not_eligible'].includes(s)) {
          state = 'locked';
          blockingReason = 'Book an online meeting slot first';
        } else if (s === 'meeting_scheduled') {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'final_evaluation':
        if (['draft', 'submitted', 'under_screening', 'eligible_for_meeting', 'meeting_scheduled'].includes(s)) {
          state = 'locked';
          blockingReason = 'Online meeting must be conducted before evaluation';
        } else if (s === 'meeting_completed') {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'provisional_selection':
        if (['draft', 'submitted', 'under_screening', 'eligible_for_meeting', 'meeting_scheduled', 'meeting_completed'].includes(s)) {
          state = 'locked';
          blockingReason = 'Final Evaluation must be submitted by Staff';
        } else if (s === 'evaluation_completed') {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'document_upload':
        if (![
          'provisionally_selected', 'documents_pending', 'documents_submitted',
          'under_document_verification', 'correction_required', 'documents_verified',
          'finally_selected', 'waitlisted', 'rejected', 'payment_pending', 'payment_initiated',
          'payment_verification_pending', 'payment_verified', 'onboarding_initiated',
          'training_scheduled', 'training_in_progress', 'training_completed',
          'onboarding_completed', 'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'Document upload unlocks ONLY after Provisional Selection by Management';
        } else if (s === 'provisionally_selected' || s === 'documents_pending' || s === 'correction_required') {
          state = 'action_required';
        } else {
          state = 'completed';
        }
        break;

      case 'document_verification':
        if (![
          'documents_submitted', 'under_document_verification', 'correction_required',
          'documents_verified', 'finally_selected', 'waitlisted', 'rejected',
          'payment_pending', 'payment_initiated', 'payment_verification_pending',
          'payment_verified', 'onboarding_initiated', 'training_scheduled',
          'training_in_progress', 'training_completed', 'onboarding_completed',
          'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'Upload required KYC documents for verification';
        } else if (s === 'documents_submitted' || s === 'under_document_verification') {
          state = 'current';
        } else if (s === 'correction_required') {
          state = 'action_required';
        } else {
          state = 'completed';
        }
        break;

      case 'final_selection':
        if (![
          'documents_verified', 'finally_selected', 'waitlisted', 'rejected',
          'payment_pending', 'payment_initiated', 'payment_verification_pending',
          'payment_verified', 'onboarding_initiated', 'training_scheduled',
          'training_in_progress', 'training_completed', 'onboarding_completed',
          'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'All mandatory documents must be verified by Admin';
        } else if (s === 'documents_verified') {
          state = 'current';
        } else if (s === 'waitlisted') {
          state = 'action_required';
        } else if (s === 'rejected') {
          state = 'rejected';
        } else {
          state = 'completed';
        }
        break;

      case 'onboarding_payment':
        if (![
          'finally_selected', 'payment_pending', 'payment_initiated',
          'payment_verification_pending', 'payment_verified', 'onboarding_initiated',
          'training_scheduled', 'training_in_progress', 'training_completed',
          'onboarding_completed', 'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'Unlocks ONLY after Final Selection approval by Management';
        } else if (['finally_selected', 'payment_pending'].includes(s)) {
          state = 'action_required';
        } else {
          state = 'completed';
        }
        break;

      case 'payment_verification':
        if (![
          'payment_initiated', 'payment_verification_pending', 'payment_verified',
          'onboarding_initiated', 'training_scheduled', 'training_in_progress',
          'training_completed', 'onboarding_completed', 'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'Requires initiated onboarding payment';
        } else if (['payment_initiated', 'payment_verification_pending'].includes(s)) {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'onboarding_training':
        if (![
          'payment_verified', 'onboarding_initiated', 'agreement_pending', 'training_scheduled',
          'training_in_progress', 'training_completed', 'onboarding_completed',
          'official_district_partner'
        ].includes(s)) {
          state = 'locked';
          blockingReason = 'Requires verified onboarding payment';
        } else if (['payment_verified', 'onboarding_initiated', 'agreement_pending'].includes(s)) {
          state = 'action_required';
        } else if (['training_scheduled', 'training_in_progress'].includes(s)) {
          state = 'current';
        } else {
          state = 'completed';
        }
        break;

      case 'official_partner':
        if (s === 'official_district_partner') {
          state = 'completed';
        } else if (s === 'onboarding_completed') {
          state = 'current';
        } else {
          state = 'locked';
          blockingReason = 'Requires full onboarding, training completion, and Management authorization';
        }
        break;
    }

    if (isRejected && state !== 'completed') {
      state = 'rejected';
      blockingReason = 'Application process halted due to non-selection/rejection';
    }

    return {
      order: def.order,
      key: def.key,
      label: def.label,
      description: def.description,
      state,
      actorRole: def.actorRole,
      blockingReason,
    };
  });

  const currentStage = stages.find((st) => st.state === 'action_required' || st.state === 'current') || stages[stages.length - 1];

  let nextAction: { label: string; url: string } | undefined;
  if (currentStage.key === 'meeting_booking' && currentStage.state === 'action_required') {
    nextAction = { label: 'Schedule Online Meeting', url: '/district-partner/dashboard?tab=meeting' };
  } else if (currentStage.key === 'document_upload' && currentStage.state === 'action_required') {
    nextAction = { label: 'Upload Mandatory Documents', url: '/district-partner/dashboard?tab=documents' };
  } else if (currentStage.key === 'onboarding_payment' && currentStage.state === 'action_required') {
    nextAction = { label: 'Complete Onboarding Payment', url: '/district-partner/dashboard?tab=payment' };
  } else if (currentStage.key === 'onboarding_training' && currentStage.state === 'action_required') {
    nextAction = { label: 'Begin Onboarding Orientation', url: '/district-partner/dashboard?tab=onboarding' };
  }

  return {
    stages,
    currentStage,
    overallStatus: isRejected ? 'rejected' : s === 'official_district_partner' ? 'completed' : currentStage.state === 'action_required' ? 'action_required' : 'in_progress',
    nextAction,
  };
}

/**
 * Validates whether a Partner Profile satisfies all mandatory fields for completion.
 * Used to gate progression from Sub-stage 3B into Sub-stage 3C and Stage 4.
 */
export function isPartnerProfileComplete(profile: Partial<EdbpPartnerProfile> | null | undefined): boolean {
  if (!profile) return false;

  const hasName = Boolean(profile.full_name && profile.full_name.trim().length >= 2);
  const hasMobile = Boolean(profile.mobile && profile.mobile.replace(/\D/g, '').length === 10);
  const hasEmail = Boolean(profile.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim()));
  const hasEntity = Boolean(profile.entity_type);
  const hasAddress = Boolean(profile.address_line1 && profile.address_line1.trim().length >= 5);
  const hasDistrict = Boolean(profile.district && profile.district.trim().length >= 2);
  const hasTaluka = Boolean(profile.taluka && profile.taluka.trim().length >= 2);
  const hasPincode = Boolean(profile.pincode && /^[1-9][0-9]{5}$/.test(profile.pincode.trim()));

  return (
    hasName &&
    hasMobile &&
    hasEmail &&
    hasEntity &&
    hasAddress &&
    hasDistrict &&
    hasTaluka &&
    hasPincode
  );
}

/**
 * Returns missing mandatory field keys for a given partner profile.
 */
export function getPartnerProfileMissingFields(profile: Partial<EdbpPartnerProfile> | null | undefined): string[] {
  if (!profile) {
    return ['full_name', 'mobile', 'email', 'entity_type', 'address_line1', 'district', 'taluka', 'pincode'];
  }
  const missing: string[] = [];
  if (!profile.full_name || profile.full_name.trim().length < 2) missing.push('full_name');
  if (!profile.mobile || profile.mobile.replace(/\D/g, '').length !== 10) missing.push('mobile');
  if (!profile.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) missing.push('email');
  if (!profile.entity_type) missing.push('entity_type');
  if (!profile.address_line1 || profile.address_line1.trim().length < 5) missing.push('address_line1');
  if (!profile.district || profile.district.trim().length < 2) missing.push('district');
  if (!profile.taluka || profile.taluka.trim().length < 2) missing.push('taluka');
  if (!profile.pincode || !/^[1-9][0-9]{5}$/.test(profile.pincode.trim())) missing.push('pincode');
  return missing;
}

/**
 * Evaluates internal sub-stages within Stage 3 (Application Form).
 */
export function evaluateApplicationSubStages(
  profile: Partial<EdbpPartnerProfile> | null | undefined,
  app: Partial<EdbpApplication> | null | undefined
): {
  activeSubStage: EdbpApplicationSubStage;
  is3AComplete: boolean;
  is3BComplete: boolean;
  is3CComplete: boolean;
  canSubmit: boolean;
  missingProfileFields: string[];
} {
  const missingProfileFields = getPartnerProfileMissingFields(profile);

  // Sub-stage 3A: Legal Name, Mobile, Email, Entity
  const is3AComplete = Boolean(
    profile?.full_name &&
    profile?.email &&
    profile?.mobile &&
    profile?.entity_type
  );

  // Sub-stage 3B: Address, Taluka, District, PIN
  const is3BComplete = isPartnerProfileComplete(profile);

  // Sub-stage 3C: District, Capacity, Goals, Declaration
  const is3CComplete = Boolean(
    app?.preferred_district &&
    app?.investment_capacity &&
    app?.business_approach &&
    app?.twelve_month_goals &&
    app?.declaration_accepted
  );

  let activeSubStage: EdbpApplicationSubStage = 'substage_3a_profile_creation';
  if (!is3AComplete) {
    activeSubStage = 'substage_3a_profile_creation';
  } else if (!is3BComplete) {
    activeSubStage = 'substage_3b_profile_completion';
  } else {
    activeSubStage = 'substage_3c_district_application';
  }

  const canSubmit = is3AComplete && is3BComplete && is3CComplete;

  return {
    activeSubStage,
    is3AComplete,
    is3BComplete,
    is3CComplete,
    canSubmit,
    missingProfileFields,
  };
}

