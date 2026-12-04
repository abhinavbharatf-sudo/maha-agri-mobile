/**
 * MAHA-AGRI Exclusive District Business Partner (EDBP) Types
 * Strict Canonical 16-Step Enterprise Lifecycle Model
 */

export type EdbpEntityType =
  | 'individual'
  | 'proprietorship'
  | 'partnership'
  | 'llp'
  | 'pvt_ltd'
  | 'other';

export type EdbpWorkflowStatus =
  | 'draft'
  | 'submitted'
  | 'under_screening'
  | 'eligible_for_meeting'
  | 'clarification_required'
  | 'not_eligible'
  | 'meeting_scheduled'
  | 'meeting_completed'
  | 'evaluation_completed'
  | 'provisionally_selected'
  | 'documents_pending'
  | 'documents_submitted'
  | 'under_document_verification'
  | 'correction_required'
  | 'documents_verified'
  | 'finally_selected'
  | 'waitlisted'
  | 'rejected'
  | 'payment_pending'
  | 'payment_initiated'
  | 'payment_verification_pending'
  | 'payment_verified'
  | 'onboarding_initiated'
  | 'agreement_pending'
  | 'training_scheduled'
  | 'training_in_progress'
  | 'training_completed'
  | 'onboarding_completed'
  | 'official_district_partner';

export type EdbpStageKey =
  | 'information_acceptance'
  | 'whatsapp_auth'
  | 'application_form'
  | 'application_submission'
  | 'admin_screening'
  | 'meeting_booking'
  | 'online_meeting'
  | 'final_evaluation'
  | 'provisional_selection'
  | 'document_upload'
  | 'document_verification'
  | 'final_selection'
  | 'onboarding_payment'
  | 'payment_verification'
  | 'onboarding_training'
  | 'official_partner';

export interface EdbpStageDefinition {
  order: number;
  key: EdbpStageKey;
  label: string;
  description: string;
  prerequisiteKey: EdbpStageKey | null;
  actorRole: 'applicant' | 'screening_staff' | 'evaluation_staff' | 'executive_management' | 'system';
}

/**
 * Partner Profile Sub-stages encapsulated strictly within Stage 3 (application_form).
 */
export type EdbpApplicationSubStage =
  | 'substage_3a_profile_creation'
  | 'substage_3b_profile_completion'
  | 'substage_3c_district_application';

export interface EdbpPartnerProfile {
  id: string;
  user_id: string;
  partner_profile_id: string; // Format: EDBP-P-YYYYMM-XXXX

  // Section A: Primary Contact & Identity
  full_name: string;
  mobile: string;
  alternate_mobile?: string;
  email: string;
  date_of_birth?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';

  // Section B: Commercial Entity
  entity_type: EdbpEntityType;
  entity_name?: string;
  registration_number?: string;
  gstin?: string;
  pan_number?: string;

  // Section C: Registered Office Address
  address_line1: string;
  address_line2?: string;
  state: string;
  district: string;
  taluka: string;
  pincode: string;

  // Section D: Business Background & Infrastructure
  has_existing_business: boolean;
  business_experience_years: number;
  nature_of_business?: string;
  existing_staff_count: number;
  has_office_infrastructure: boolean;
  office_details?: string;

  // Completion & Status
  profile_completed: boolean;
  verification_status?: 'pending' | 'under_review' | 'verified' | 'correction_required' | 'rejected';
  created_at: string;
  updated_at: string;
}

export interface EdbpProfileCompletionStatus {
  isComplete: boolean;
  missingFields: string[];
  profile: EdbpPartnerProfile | null;
}

export interface EdbpApplication {
  id: string;
  application_number: string;
  partner_profile_id?: string;
  user_id?: string | null;
  mobile: string;
  whatsapp_verified: boolean;
  profile_snapshot?: Partial<EdbpPartnerProfile>;
  
  // Section 1: Personal
  full_name: string;
  email: string;
  residential_address: string;
  
  // Section 2: Entity
  entity_type: EdbpEntityType;
  entity_name?: string;
  registration_number?: string;
  
  // Section 3: Business Profile
  has_existing_business: boolean;
  business_experience_years: number;
  nature_of_business?: string;
  business_registration_status?: string;
  existing_staff_count: number;
  has_office_infrastructure: boolean;
  office_details?: string;
  
  // Section 4: Location
  state: string;
  district: string;
  taluka: string;
  preferred_district: string;
  
  // Section 5: Capacity
  investment_capacity: string;
  has_local_manpower: boolean;
  has_transport_vehicle: boolean;
  vehicle_details?: string;
  operational_infrastructure_notes?: string;
  
  // Section 6: Agri Network
  agri_experience_years: number;
  farmer_network_reach?: string;
  has_fpo_cooperative_network: boolean;
  fpo_network_details?: string;
  has_govt_scheme_experience: boolean;
  govt_scheme_details?: string;
  ngo_rural_dev_experience?: string;
  
  // Section 7: Plan
  business_approach: string;
  market_development_strategy: string;
  farmer_outreach_strategy: string;
  twelve_month_goals: string;
  
  // Section 8: Status & Auditing
  declaration_accepted: boolean;
  status: EdbpWorkflowStatus;
  
  screening_status: 'pending' | 'under_review' | 'eligible' | 'clarification_required' | 'not_eligible';
  screening_remarks?: string;
  screened_by?: string;
  screened_at?: string;
  
  evaluation_score?: number;
  evaluation_band?: string;
  evaluation_remarks?: string;
  evaluated_by?: string;
  evaluated_at?: string;
  
  provisional_selection_at?: string;
  provisional_letter_url?: string;
  final_selection_status?: 'selected' | 'waitlisted' | 'rejected';
  final_selection_at?: string;
  final_selection_by?: string;
  final_selection_remarks?: string;
  
  partner_id?: string;
  official_partner_activated_at?: string;
  official_partner_activated_by?: string;
  appointment_letter_url?: string;
  
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

export interface EdbpMeetingSlot {
  id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  max_capacity: number;
  booked_count: number;
  meeting_mode: 'online' | 'in_person';
  meeting_link: string;
  status: 'available' | 'booked' | 'disabled' | 'cancelled';
}

export interface EdbpMeetingBooking {
  id: string;
  application_id: string;
  slot_id: string;
  applicant_mobile: string;
  booking_status: 'confirmed' | 'completed' | 'rescheduled' | 'cancelled' | 'no_show';
  reschedule_count: number;
  admin_remarks?: string;
  slot?: EdbpMeetingSlot;
  created_at: string;
}

export interface EdbpDocument {
  id: string;
  application_id: string;
  document_type: string;
  document_name: string;
  file_url: string;
  file_size_bytes?: number;
  mime_type?: string;
  verification_status: 'pending' | 'verified' | 'rejected' | 'correction_requested';
  rejection_reason?: string;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
}

export interface EdbpPayment {
  id: string;
  application_id: string;
  payment_reference: string;
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  amount: number;
  currency: string;
  purpose_description: string;
  payment_status: 'pending' | 'initiated' | 'verification_pending' | 'verified' | 'failed' | 'refunded';
  receipt_number?: string;
  verified_at?: string;
  created_at: string;
}

export interface EdbpOnboardingTask {
  id: string;
  application_id: string;
  task_key: string;
  title: string;
  description?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'verified';
  completed_at?: string;
  verified_by?: string;
  verified_at?: string;
}

export interface EdbpDistrictCapacity {
  id: string;
  district_name: string;
  allocated_seats: number;
  occupied_seats: number;
  status: 'open' | 'waitlist_only' | 'closed';
  remarks?: string;
}
