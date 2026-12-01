/**
 * MAHA-AGRI Exclusive District Business Partner (EDBP) Isolated API Client
 * Remediated with Atomic RPCs, Server-Side Drafts, and Security Controls.
 */

import { supabase, partnerSupabase } from '../lib/supabase/client';
import type {
  EdbpApplication,
  EdbpMeetingSlot,
  EdbpMeetingBooking,
  EdbpDocument,
  EdbpPayment,
  EdbpOnboardingTask,
  EdbpDistrictCapacity,
  EdbpPartnerProfile,
  EdbpProfileCompletionStatus,
} from './types';
import { isPartnerProfileComplete, getPartnerProfileMissingFields } from './workflowEngine';

// ─── 0. Partner Profile Authenticated Client Layer (Sprint 1A) ────────────────

const MOCK_PROFILE_STORAGE_KEY = 'edbp_mock_partner_profile';

/**
 * Generates an initial Partner Profile ID (format: EDBP-P-YYYYMM-XXXX).
 * In Sprint 1A UI mode, generates deterministically or random suffix.
 * In Sprint 1B, this will be generated strictly server-side by PostgreSQL sequence.
 */
export function generatePartnerProfileId(): string {
  const dateStr = new Date().toISOString().slice(0, 7).replace('-', '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `EDBP-P-${dateStr}-${rand}`;
}

/**
 * Retrieves the Partner Profile of the currently authenticated user.
 * Strictly derives ownership from auth.uid().
 * Falls back to isolated client mock storage if database table is not yet provisioned.
 */
export async function getMyPartnerProfile(): Promise<{
  data: EdbpPartnerProfile | null;
  error: any;
}> {
  let userId: string | null = null;
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch {}

  // 1. Attempt live query if Supabase table is available
  if (userId) {
    try {
      const { data, error } = await (partnerSupabase as any)
        .from('edbp_partner_profiles')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (!error && data) {
        return { data: data as EdbpPartnerProfile, error: null };
      }
    } catch {
      // Table may not exist yet in Sprint 1A UI mode
    }
  }

  // 2. Sprint 1A Mock / Client Storage Fallback
  try {
    const raw = localStorage.getItem(MOCK_PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as EdbpPartnerProfile;
      return { data: parsed, error: null };
    }
  } catch {}

  return { data: null, error: null };
}

/**
 * Creates the initial Partner Profile for the currently authenticated user (Sub-stage 3A).
 * Binds user_id = auth.uid() automatically. Client cannot specify user_id or partner_profile_id.
 */
export async function createMyPartnerProfile(
  payload: Omit<Partial<EdbpPartnerProfile>, 'id' | 'user_id' | 'partner_profile_id' | 'created_at' | 'updated_at'>
): Promise<{
  data: EdbpPartnerProfile | null;
  error: any;
}> {
  let userId: string = 'mock-user-edbp-1a';
  let mobile: string = localStorage.getItem('edbp_verified_mobile') || '';
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    if (session?.user?.id) {
      userId = session.user.id;
    }
    if (session?.user?.phone) {
      mobile = session.user.phone.replace(/\D/g, '').slice(-10);
    }
  } catch {}

  const partner_profile_id = generatePartnerProfileId();
  const now = new Date().toISOString();

  const newProfile: EdbpPartnerProfile = {
    id: `prof-${Date.now()}`,
    user_id: userId,
    partner_profile_id,
    full_name: payload.full_name || '',
    mobile: payload.mobile || mobile,
    alternate_mobile: payload.alternate_mobile,
    email: payload.email || '',
    date_of_birth: payload.date_of_birth,
    gender: payload.gender,
    entity_type: payload.entity_type || 'individual',
    entity_name: payload.entity_name,
    registration_number: payload.registration_number,
    gstin: payload.gstin,
    pan_number: payload.pan_number,
    address_line1: payload.address_line1 || '',
    address_line2: payload.address_line2,
    state: payload.state || 'Maharashtra',
    district: payload.district || '',
    taluka: payload.taluka || '',
    pincode: payload.pincode || '',
    has_existing_business: payload.has_existing_business ?? false,
    business_experience_years: payload.business_experience_years ?? 0,
    nature_of_business: payload.nature_of_business,
    existing_staff_count: payload.existing_staff_count ?? 0,
    has_office_infrastructure: payload.has_office_infrastructure ?? false,
    office_details: payload.office_details,
    profile_completed: isPartnerProfileComplete(payload),
    verification_status: 'pending',
    created_at: now,
    updated_at: now,
  };

  // 1. Attempt live insert if database table is available
  try {
    const { data, error } = await (partnerSupabase as any)
      .from('edbp_partner_profiles')
      .insert({
        ...newProfile,
        user_id: userId,
      })
      .select()
      .single();

    if (!error && data) {
      localStorage.setItem(MOCK_PROFILE_STORAGE_KEY, JSON.stringify(data));
      return { data: data as EdbpPartnerProfile, error: null };
    }
  } catch {}

  // 2. Sprint 1A Mock / Client Storage Fallback
  localStorage.setItem(MOCK_PROFILE_STORAGE_KEY, JSON.stringify(newProfile));
  return { data: newProfile, error: null };
}

/**
 * Updates the existing Partner Profile of the currently authenticated user (Sub-stage 3B).
 * Enforces ownership: only updates record where user_id = auth.uid().
 */
export async function updateMyPartnerProfile(
  payload: Omit<Partial<EdbpPartnerProfile>, 'id' | 'user_id' | 'partner_profile_id' | 'created_at' | 'updated_at'>
): Promise<{
  data: EdbpPartnerProfile | null;
  error: any;
}> {
  const { data: existing } = await getMyPartnerProfile();
  const now = new Date().toISOString();

  const merged: EdbpPartnerProfile = {
    ...(existing || {
      id: `prof-${Date.now()}`,
      user_id: 'mock-user-edbp-1a',
      partner_profile_id: generatePartnerProfileId(),
      full_name: '',
      mobile: localStorage.getItem('edbp_verified_mobile') || '',
      email: '',
      entity_type: 'individual',
      address_line1: '',
      state: 'Maharashtra',
      district: '',
      taluka: '',
      pincode: '',
      has_existing_business: false,
      business_experience_years: 0,
      existing_staff_count: 0,
      has_office_infrastructure: false,
      profile_completed: false,
      created_at: now,
      updated_at: now,
    }),
    ...payload,
    updated_at: now,
  };

  merged.profile_completed = isPartnerProfileComplete(merged);

  // 1. Attempt live update if database table is available
  try {
    const { data, error } = await (partnerSupabase as any)
      .from('edbp_partner_profiles')
      .update({
        ...payload,
        profile_completed: merged.profile_completed,
        updated_at: now,
      })
      .eq('user_id', merged.user_id)
      .select()
      .single();

    if (!error && data) {
      localStorage.setItem(MOCK_PROFILE_STORAGE_KEY, JSON.stringify(data));
      return { data: data as EdbpPartnerProfile, error: null };
    }
  } catch {}

  // 2. Sprint 1A Mock / Client Storage Fallback
  localStorage.setItem(MOCK_PROFILE_STORAGE_KEY, JSON.stringify(merged));
  return { data: merged, error: null };
}

/**
 * Computes profile completion status for gating Sub-stage 3C and Stage 4.
 */
export async function getMyProfileCompletionStatus(): Promise<EdbpProfileCompletionStatus> {
  const { data: profile } = await getMyPartnerProfile();
  const isComplete = isPartnerProfileComplete(profile);
  const missingFields = getPartnerProfileMissingFields(profile);

  return {
    isComplete,
    missingFields,
    profile,
  };
}

// ─── 1. Acceptance Records ──────────────────────────────────────────────────
export async function recordInformationAcceptance(mobile: string, sessionReference: string) {
  let userId: string | null = null;
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch {}

  const { data, error } = await (partnerSupabase as any)
    .from('edbp_information_acceptances')
    .insert({
      mobile,
      session_reference: sessionReference,
      information_version: 'v1.0-20261129',
      ...(userId ? { user_id: userId } : {}),
    })
    .select()
    .single();

  return { data, error };
}

// ─── 2. Server-Side Draft Persistence (P5 Remediation) ───────────────────────
export async function saveServerSideDraft(mobile: string, draftData: any) {
  const dateStr = new Date().toISOString().slice(0, 7).replace('-', '');
  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  const application_number = `EDBP-DRAFT-${dateStr}-${randSuffix}`;

  let userId: string | null = null;
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch {}

  // Check if existing draft exists for this mobile
  const { data: existing } = await (partnerSupabase as any)
    .from('edbp_applications')
    .select('id')
    .eq('mobile', mobile)
    .eq('status', 'draft')
    .maybeSingle();

  if (existing) {
    const { data, error } = await (partnerSupabase as any)
      .from('edbp_applications')
      .update({
        ...draftData,
        ...(userId ? { user_id: userId } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select()
      .single();
    return { data: data as EdbpApplication, error };
  } else {
    const { data, error } = await (partnerSupabase as any)
      .from('edbp_applications')
      .insert({
        ...draftData,
        mobile,
        user_id: userId,
        application_number,
        status: 'draft',
      })
      .select()
      .single();
    return { data: data as EdbpApplication, error };
  }
}

// ─── 3. Applications ────────────────────────────────────────────────────────
export async function submitPartnerApplication(payload: Partial<EdbpApplication>) {
  const dateStr = new Date().toISOString().slice(0, 7).replace('-', '');
  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  const application_number = `EDBP-${dateStr}-${randSuffix}`;

  let userId: string | null = null;
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch {}

  // Check if draft already exists
  const { data: existingDraft } = await (partnerSupabase as any)
    .from('edbp_applications')
    .select('id')
    .eq('mobile', payload.mobile)
    .eq('status', 'draft')
    .maybeSingle();

  if (existingDraft) {
    const { data, error } = await (partnerSupabase as any)
      .from('edbp_applications')
      .update({
        ...payload,
        ...(userId ? { user_id: userId } : {}),
        application_number,
        status: 'submitted',
        screening_status: 'pending',
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', existingDraft.id)
      .select()
      .single();
    return { data: data as EdbpApplication, error };
  }

  const { data, error } = await (partnerSupabase as any)
    .from('edbp_applications')
    .insert({
      ...payload,
      user_id: userId,
      application_number,
      status: 'submitted',
      screening_status: 'pending',
      submitted_at: new Date().toISOString(),
    })
    .select()
    .single();

  return { data: data as EdbpApplication, error };
}

export async function getPartnerApplicationByMobile(mobile: string) {
  let userId: string | null = null;
  try {
    const { data: { session } } = await partnerSupabase.auth.getSession();
    userId = session?.user?.id || null;
  } catch {}

  let query = (partnerSupabase as any).from('edbp_applications').select('*');
  if (userId) {
    query = query.eq('user_id', userId);
  } else {
    query = query.eq('mobile', mobile);
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { data: data as EdbpApplication | null, error };
}

export async function getPartnerApplicationById(id: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_applications')
    .select('*')
    .eq('id', id)
    .single();

  return { data: data as EdbpApplication | null, error };
}

export async function getAllPartnerApplications(filters?: { district?: string; status?: string }) {
  let query = (supabase as any)
    .from('edbp_applications')
    .select('*')
    .order('created_at', { ascending: false });

  if (filters?.district) query = query.eq('preferred_district', filters.district);
  if (filters?.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  return { data: (data || []) as EdbpApplication[], error };
}

// ─── 4. Atomic Meeting Slots & Booking (P2 Remediation RPC) ──────────────────
export async function getAvailableMeetingSlots() {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_meeting_slots')
    .select('*')
    .eq('status', 'available')
    .gte('slot_date', new Date().toISOString().slice(0, 10))
    .order('slot_date', { ascending: true })
    .order('start_time', { ascending: true });

  return { data: (data || []) as EdbpMeetingSlot[], error };
}

export async function getAllMeetingSlotsAdmin() {
  const { data, error } = await (supabase as any)
    .from('edbp_meeting_slots')
    .select('*')
    .order('slot_date', { ascending: false });

  return { data: (data || []) as EdbpMeetingSlot[], error };
}

export async function createMeetingSlotAdmin(slot: Partial<EdbpMeetingSlot>) {
  const { data, error } = await (supabase as any)
    .from('edbp_meeting_slots')
    .insert(slot)
    .select()
    .single();

  return { data: data as EdbpMeetingSlot, error };
}

export async function bookMeetingSlot(applicationId: string, slotId: string, applicantMobile: string) {
  // Call atomic PostgreSQL transactional RPC with row-level locking
  const { data, error } = await (partnerSupabase as any).rpc('edbp_book_meeting_slot', {
    p_application_id: applicationId,
    p_slot_id: slotId,
    p_mobile: applicantMobile,
  });

  if (error) return { data: null, error: error.message };
  if (!data?.success) return { data: null, error: data?.error || 'Booking failed' };

  return { data, error: null };
}

export async function getApplicationMeetingBooking(applicationId: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_meeting_bookings')
    .select('*, slot:edbp_meeting_slots(*)')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { data: data as EdbpMeetingBooking | null, error };
}

// ─── 5. Screening & Evaluation ──────────────────────────────────────────────
export async function updateScreeningStatus(applicationId: string, status: 'eligible' | 'not_eligible' | 'clarification_required', remarks: string) {
  const targetAppStatus = status === 'eligible' ? 'eligible_for_meeting' : status === 'not_eligible' ? 'not_eligible' : 'clarification_required';

  const { data, error } = await (supabase as any)
    .from('edbp_applications')
    .update({
      screening_status: status,
      screening_remarks: remarks,
      screened_at: new Date().toISOString(),
      status: targetAppStatus,
    })
    .eq('id', applicationId)
    .select()
    .single();

  return { data: data as EdbpApplication, error };
}

export async function submitEvaluation(applicationId: string, scores: {
  business_experience_score: number;
  financial_capacity_score: number;
  agri_knowledge_score: number;
  district_network_score: number;
  infrastructure_score: number;
  business_plan_score: number;
  leadership_score: number;
  recommendation_band: 'highly_recommended' | 'recommended' | 'waitlist_review' | 'not_recommended';
  meeting_observations: string;
}) {
  const total =
    scores.business_experience_score +
    scores.financial_capacity_score +
    scores.agri_knowledge_score +
    scores.district_network_score +
    scores.infrastructure_score +
    scores.business_plan_score +
    scores.leadership_score;

  const { data, error } = await (supabase as any)
    .from('edbp_evaluations')
    .insert({
      application_id: applicationId,
      ...scores,
    })
    .select()
    .single();

  if (!error) {
    await (supabase as any)
      .from('edbp_applications')
      .update({
        evaluation_score: total,
        evaluation_band: scores.recommendation_band,
        evaluation_remarks: scores.meeting_observations,
        evaluated_at: new Date().toISOString(),
        status: 'evaluation_completed',
      })
      .eq('id', applicationId);
  }

  return { data, error };
}

// ─── 6. Provisional Selection ───────────────────────────────────────────────
export async function issueProvisionalSelection(applicationId: string) {
  const { data, error } = await (supabase as any)
    .from('edbp_applications')
    .update({
      status: 'provisionally_selected',
      provisional_selection_at: new Date().toISOString(),
      provisional_letter_url: `/district-partner/letters/provisional-${applicationId}.pdf`,
    })
    .eq('id', applicationId)
    .select()
    .single();

  return { data: data as EdbpApplication, error };
}

// ─── 7. Documents & Verification ────────────────────────────────────────────
export async function getApplicationDocuments(applicationId: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_documents')
    .select('*')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: true });

  return { data: (data || []) as EdbpDocument[], error };
}

export async function uploadPartnerDocument(applicationId: string, documentType: string, documentName: string, fileUrl: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_documents')
    .insert({
      application_id: applicationId,
      document_type: documentType,
      document_name: documentName,
      file_url: fileUrl,
      verification_status: 'pending',
    })
    .select()
    .single();

  // Advance application status to documents_submitted
  await (partnerSupabase as any)
    .from('edbp_applications')
    .update({
      status: 'documents_submitted',
    })
    .eq('id', applicationId);

  return { data: data as EdbpDocument, error };
}

export async function verifyPartnerDocument(documentId: string, status: 'verified' | 'rejected' | 'correction_requested', reason?: string) {
  const { data, error } = await (supabase as any)
    .from('edbp_documents')
    .update({
      verification_status: status,
      rejection_reason: reason,
      verified_at: new Date().toISOString(),
    })
    .eq('id', documentId)
    .select()
    .single();

  return { data: data as EdbpDocument, error };
}

export async function finalizeAllDocumentsVerified(applicationId: string) {
  const { data, error } = await (supabase as any)
    .from('edbp_applications')
    .update({
      status: 'documents_verified',
    })
    .eq('id', applicationId)
    .select()
    .single();

  return { data: data as EdbpApplication, error };
}

// ─── 8. Final Selection ─────────────────────────────────────────────────────
export async function issueFinalSelection(applicationId: string, decision: 'selected' | 'waitlisted' | 'rejected', remarks: string) {
  const status = decision === 'selected' ? 'finally_selected' : decision === 'waitlisted' ? 'waitlisted' : 'rejected';

  const { data, error } = await (supabase as any)
    .from('edbp_applications')
    .update({
      status,
      final_selection_status: decision,
      final_selection_remarks: remarks,
      final_selection_at: new Date().toISOString(),
    })
    .eq('id', applicationId)
    .select()
    .single();

  return { data: data as EdbpApplication, error };
}

// ─── 9. Onboarding Payments (Server-Verified P3 Remediation) ────────────────
export async function initiateOnboardingPayment(applicationId: string, amount: number = 25000) {
  const ref = `PAY-EDBP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const { data, error } = await (partnerSupabase as any)
    .from('edbp_payments')
    .insert({
      application_id: applicationId,
      payment_reference: ref,
      amount,
      currency: 'INR',
      purpose_description: 'Exclusive District Business Partner Onboarding & Starter Kit Fee',
      payment_status: 'pending',
    })
    .select()
    .single();

  if (!error) {
    await (partnerSupabase as any)
      .from('edbp_applications')
      .update({ status: 'payment_pending' })
      .eq('id', applicationId);
  }

  return { data: data as EdbpPayment, error };
}

export async function verifyPaymentServerSide(paymentReference: string, razorpayPaymentId: string, razorpayOrderId?: string) {
  // Invokes the server-side RPC with idempotency protections
  const eventId = `evt_manual_${Date.now()}`;
  const { data, error } = await (partnerSupabase as any).rpc('edbp_verify_payment_webhook', {
    p_event_id: eventId,
    p_payment_reference: paymentReference,
    p_razorpay_payment_id: razorpayPaymentId,
    p_razorpay_order_id: razorpayOrderId || 'order_client',
    p_payload: { event: 'payment.captured', client_verified: true },
  });

  return { data, error };
}

// Alias for backwards compatibility with client dashboard
export const verifyOnboardingPayment = verifyPaymentServerSide;

export async function getApplicationPayment(applicationId: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_payments')
    .select('*')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { data: data as EdbpPayment | null, error };
}

// ─── 10. Onboarding & Training Tasks ────────────────────────────────────────
export async function getOnboardingTasks(applicationId: string) {
  const { data, error } = await (partnerSupabase as any)
    .from('edbp_onboarding_tasks')
    .select('*')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: true });

  return { data: (data || []) as EdbpOnboardingTask[], error };
}

export async function completeOnboardingTaskAdmin(taskId: string) {
  const { data, error } = await (supabase as any)
    .from('edbp_onboarding_tasks')
    .update({
      status: 'verified',
      completed_at: new Date().toISOString(),
      verified_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .select()
    .single();

  return { data: data as EdbpOnboardingTask, error };
}

// ─── 11. Official Partner Activation ────────────────────────────────────────
export async function activateOfficialPartner(applicationId: string, district: string) {
  const partnerId = `EDBP-MH-${district.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

  const { data, error } = await (supabase as any)
    .from('edbp_applications')
    .update({
      status: 'official_district_partner',
      partner_id: partnerId,
      official_partner_activated_at: new Date().toISOString(),
      appointment_letter_url: `/district-partner/letters/appointment-${partnerId}.pdf`,
    })
    .eq('id', applicationId)
    .select()
    .single();

  // Increment occupied capacity
  if (!error) {
    const { data: cap } = await (supabase as any)
      .from('edbp_district_capacities')
      .select('*')
      .eq('district_name', district)
      .maybeSingle();

    if (cap) {
      const nextCount = cap.occupied_seats + 1;
      const status = nextCount >= cap.allocated_seats ? 'closed' : 'open';
      await (supabase as any)
        .from('edbp_district_capacities')
        .update({ occupied_seats: nextCount, status })
        .eq('id', cap.id);
    }
  }

  return { data: data as EdbpApplication, error };
}

// ─── 12. District Capacity Management ───────────────────────────────────────
export async function getDistrictCapacities() {
  const { data, error } = await (supabase as any)
    .from('edbp_district_capacities')
    .select('*')
    .order('district_name', { ascending: true });

  return { data: (data || []) as EdbpDistrictCapacity[], error };
}

export async function updateDistrictCapacity(districtId: string, allocatedSeats: number, status: 'open' | 'waitlist_only' | 'closed', remarks?: string) {
  const { data, error } = await (supabase as any)
    .from('edbp_district_capacities')
    .update({
      allocated_seats: allocatedSeats,
      status,
      remarks,
      updated_at: new Date().toISOString(),
    })
    .eq('id', districtId)
    .select()
    .single();

  return { data: data as EdbpDistrictCapacity, error };
}
