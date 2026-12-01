-- =============================================================================
-- Migration: 20261129000000_exclusive_district_business_partner_module.sql
-- Description: Isolated database schema for Exclusive District Business Partner (EDBP)
-- Module: MAHA-AGRI Exclusive District Business Partner Application & Management Module
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn) ONLY
-- Security: Strict Row-Level Security (RLS) on all tables, Strict user_id = auth.uid() ownership,
--           Atomic RPC for Meeting Booking with caller ownership check, Server-Side Webhook
--           Verification for Razorpay (service_role only), Server-controlled consent integrity trigger,
--           Database-level application submission validation trigger, Role-based separation.
-- Safety: Fully isolated; ZERO modification to RMS, Careers, or Farmer schemas.
-- =============================================================================

BEGIN;

-- ── 0. Core Roles & Security Helper Functions ────────────────────────────────
-- Define specialized roles for EDBP if not already present
CREATE OR REPLACE FUNCTION public.is_edbp_management()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_users
    WHERE auth_user_id = auth.uid()
      AND status = 'active'
      AND role IN ('super_admin', 'state_admin', 'director')
  );
$$;

REVOKE ALL ON FUNCTION public.is_edbp_management() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_edbp_management() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_edbp_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_users
    WHERE auth_user_id = auth.uid()
      AND status = 'active'
      AND role IN ('super_admin', 'state_admin', 'director', 'admin', 'hr', 'field_officer', 'evaluator')
  );
$$;

REVOKE ALL ON FUNCTION public.is_edbp_staff() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_edbp_staff() TO authenticated;

-- ── 1. District Partner Seat Allocation / Capacity Table ─────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_district_capacities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_name text NOT NULL UNIQUE,
  allocated_seats integer NOT NULL DEFAULT 2 CHECK (allocated_seats >= 0),
  occupied_seats integer NOT NULL DEFAULT 0 CHECK (occupied_seats >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waitlist_only', 'closed')),
  remarks text,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.edbp_district_capacities ENABLE ROW LEVEL SECURITY;

CREATE POLICY "edbp_district_capacities_read_all"
ON public.edbp_district_capacities
FOR SELECT
TO authenticated, anon
USING (true);

CREATE POLICY "edbp_district_capacities_mgmt_write"
ON public.edbp_district_capacities
FOR ALL
TO authenticated
USING (public.is_edbp_management())
WITH CHECK (public.is_edbp_management());

-- ── 2. Partner Public Landing Page Acceptance Records ────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_information_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  mobile text NOT NULL,
  session_reference text NOT NULL,
  information_version text NOT NULL DEFAULT 'v1.0-20261129',
  ip_address text,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_edbp_info_acceptances_mobile ON public.edbp_information_acceptances(mobile);
CREATE INDEX IF NOT EXISTS idx_edbp_info_acceptances_user ON public.edbp_information_acceptances(user_id);

ALTER TABLE public.edbp_information_acceptances ENABLE ROW LEVEL SECURITY;

-- Server-controlled consent integrity enforcement trigger
CREATE OR REPLACE FUNCTION public.edbp_enforce_acceptance_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Consent acceptance records are immutable and cannot be updated';
  END IF;

  -- Force authoritative server timestamp and document version
  NEW.accepted_at := now();
  NEW.information_version := 'v1.0-20261129';

  -- Bind user_id safely: if authenticated, use auth.uid(); if anon, NULL; allow service_role
  IF auth.role() = 'service_role' THEN
    NULL; -- keep NEW.user_id as provided
  ELSIF auth.uid() IS NOT NULL THEN
    NEW.user_id := auth.uid();
  ELSE
    NEW.user_id := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_edbp_enforce_acceptance_integrity ON public.edbp_information_acceptances;
CREATE TRIGGER trg_edbp_enforce_acceptance_integrity
BEFORE INSERT OR UPDATE ON public.edbp_information_acceptances
FOR EACH ROW EXECUTE FUNCTION public.edbp_enforce_acceptance_integrity();

CREATE POLICY "edbp_info_acceptances_insert"
ON public.edbp_information_acceptances
FOR INSERT
TO authenticated, anon
WITH CHECK (true);

CREATE POLICY "edbp_info_acceptances_read"
ON public.edbp_information_acceptances
FOR SELECT
TO authenticated
USING (
  user_id = auth.uid()
  OR public.is_edbp_staff()
);

-- ── 3. Exclusive District Business Partner Applications Table ────────────────
CREATE TABLE IF NOT EXISTS public.edbp_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_number text NOT NULL UNIQUE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  mobile text NOT NULL,
  whatsapp_verified boolean NOT NULL DEFAULT true,
  
  -- Section 1: Personal Info
  full_name text NOT NULL,
  email text NOT NULL,
  residential_address text NOT NULL,
  
  -- Section 2: Entity Type
  entity_type text NOT NULL CHECK (entity_type IN ('individual', 'proprietorship', 'partnership', 'llp', 'pvt_ltd', 'other')),
  entity_name text,
  registration_number text,
  
  -- Section 3: Business Profile
  has_existing_business boolean NOT NULL DEFAULT false,
  business_experience_years integer NOT NULL DEFAULT 0,
  nature_of_business text,
  business_registration_status text,
  existing_staff_count integer NOT NULL DEFAULT 0,
  has_office_infrastructure boolean NOT NULL DEFAULT false,
  office_details text,
  
  -- Section 4: Location Details
  state text NOT NULL DEFAULT 'Maharashtra',
  district text NOT NULL,
  taluka text NOT NULL,
  preferred_district text NOT NULL,
  
  -- Section 5: Financial and Infrastructure Capacity
  investment_capacity text NOT NULL,
  has_local_manpower boolean NOT NULL DEFAULT false,
  has_transport_vehicle boolean NOT NULL DEFAULT false,
  vehicle_details text,
  operational_infrastructure_notes text,
  
  -- Section 6: Agricultural and Local Network
  agri_experience_years integer NOT NULL DEFAULT 0,
  farmer_network_reach text,
  has_fpo_cooperative_network boolean NOT NULL DEFAULT false,
  fpo_network_details text,
  has_govt_scheme_experience boolean NOT NULL DEFAULT false,
  govt_scheme_details text,
  ngo_rural_dev_experience text,
  
  -- Section 7: District Business Plan
  business_approach text NOT NULL,
  market_development_strategy text NOT NULL,
  farmer_outreach_strategy text NOT NULL,
  twelve_month_goals text NOT NULL,
  
  -- Section 8: Declaration and Workflow State Machine
  declaration_accepted boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'submitted',
      'under_screening',
      'eligible_for_meeting',
      'clarification_required',
      'not_eligible',
      'meeting_scheduled',
      'meeting_completed',
      'evaluation_completed',
      'provisionally_selected',
      'documents_pending',
      'documents_submitted',
      'under_document_verification',
      'correction_required',
      'documents_verified',
      'finally_selected',
      'waitlisted',
      'rejected',
      'payment_pending',
      'payment_initiated',
      'payment_verification_pending',
      'payment_verified',
      'onboarding_initiated',
      'agreement_pending',
      'training_scheduled',
      'training_in_progress',
      'training_completed',
      'onboarding_completed',
      'official_district_partner'
    )
  ),
  
  -- Admin Screening & Review Notes
  screening_status text NOT NULL DEFAULT 'pending' CHECK (screening_status IN ('pending', 'under_review', 'eligible', 'clarification_required', 'not_eligible')),
  screening_remarks text,
  screened_by uuid,
  screened_at timestamptz,
  
  -- Final Recommendations
  evaluation_score integer,
  evaluation_band text,
  evaluation_remarks text,
  evaluated_by uuid,
  evaluated_at timestamptz,
  
  -- Provisional & Final Selection
  provisional_selection_at timestamptz,
  provisional_letter_url text,
  final_selection_status text CHECK (final_selection_status IN ('selected', 'waitlisted', 'rejected')),
  final_selection_at timestamptz,
  final_selection_by uuid,
  final_selection_remarks text,
  
  -- Official Partner Credentials
  partner_id text UNIQUE,
  official_partner_activated_at timestamptz,
  official_partner_activated_by uuid,
  appointment_letter_url text,
  
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_edbp_applications_user_id ON public.edbp_applications(user_id);
CREATE INDEX IF NOT EXISTS idx_edbp_applications_mobile ON public.edbp_applications(mobile);
CREATE INDEX IF NOT EXISTS idx_edbp_applications_status ON public.edbp_applications(status);
CREATE INDEX IF NOT EXISTS idx_edbp_applications_district ON public.edbp_applications(preferred_district);

ALTER TABLE public.edbp_applications ENABLE ROW LEVEL SECURITY;

-- Strict applicant ownership: user_id = auth.uid() ONLY
CREATE POLICY "edbp_applications_select"
ON public.edbp_applications
FOR SELECT
TO authenticated
USING (
  user_id = auth.uid()
  OR public.is_edbp_staff()
);

-- Applicants can only insert their own application with status draft or submitted
CREATE POLICY "edbp_applications_applicant_insert"
ON public.edbp_applications
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND status IN ('draft', 'submitted')
);

-- Applicants can only update drafts; Staff can update based on workflow
CREATE POLICY "edbp_applications_applicant_update"
ON public.edbp_applications
FOR UPDATE
TO authenticated
USING (
  user_id = auth.uid() AND status = 'draft'
)
WITH CHECK (
  user_id = auth.uid() AND status IN ('draft', 'submitted')
);

CREATE POLICY "edbp_applications_staff_update"
ON public.edbp_applications
FOR UPDATE
TO authenticated
USING (
  public.is_edbp_staff()
)
WITH CHECK (
  public.is_edbp_staff()
);

-- Delete restricted to executive management
CREATE POLICY "edbp_applications_delete"
ON public.edbp_applications
FOR DELETE
TO authenticated
USING (
  public.is_edbp_management()
);

-- Database-level application submission validation trigger
CREATE OR REPLACE FUNCTION public.edbp_validate_application_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- 1. NULL-Safe Ownership Guard:
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Unauthorized: Application ownership (user_id) cannot be modified';
  END IF;

  IF OLD.user_id IS NULL AND NEW.user_id IS NOT NULL THEN
    IF NOT (NEW.user_id = auth.uid() OR public.is_edbp_staff()) THEN
      RAISE EXCEPTION 'Unauthorized: Cannot assign application to a foreign user_id';
    END IF;
  END IF;

  -- 2. Role-Based Workflow Guard: Non-staff applicants can only handle draft/submitted
  IF NOT public.is_edbp_staff() THEN
    IF NEW.status NOT IN ('draft', 'submitted') THEN
      RAISE EXCEPTION 'Unauthorized: Applicants cannot transition status to %', NEW.status;
    END IF;

    -- Validate mandatory initial application sections upon transition from draft to submitted
    -- CRITICAL BUSINESS RULE: PAN, Aadhaar, and bank statements are NOT required at initial submission!
    IF (OLD.status = 'draft' AND NEW.status = 'submitted') OR (TG_OP = 'INSERT' AND NEW.status = 'submitted') THEN
      IF coalesce(trim(NEW.full_name), '') = '' OR
         coalesce(trim(NEW.email), '') = '' OR
         coalesce(trim(NEW.residential_address), '') = '' OR
         NEW.entity_type IS NULL OR
         coalesce(trim(NEW.district), '') = '' OR
         coalesce(trim(NEW.preferred_district), '') = '' OR
         coalesce(trim(NEW.investment_capacity), '') = '' OR
         coalesce(trim(NEW.business_approach), '') = '' OR
         coalesce(trim(NEW.market_development_strategy), '') = '' OR
         NEW.declaration_accepted != true THEN
        RAISE EXCEPTION 'Validation Failed: All mandatory initial application sections must be completed before submission';
      END IF;

      NEW.submitted_at := now();
      NEW.screening_status := 'pending';
    END IF;
  END IF;

  -- 3. Management-Only Activation Guard:
  IF NEW.status = 'official_district_partner' AND (OLD.status IS DISTINCT FROM 'official_district_partner') THEN
    IF NOT public.is_edbp_management() THEN
      RAISE EXCEPTION 'Unauthorized: Only Executive Management can activate an Official District Partner';
    END IF;
  END IF;

  -- 4. Audit Log Entry
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.edbp_workflow_audit_logs (
      application_id, previous_status, new_status, action_name, actor_id, actor_role
    ) VALUES (
      NEW.id, OLD.status, NEW.status, 'status_transition', auth.uid(),
      CASE WHEN public.is_edbp_management() THEN 'executive_management'
           WHEN public.is_edbp_staff() THEN 'screening_staff'
           ELSE 'applicant' END
    );
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_edbp_validate_application_submission ON public.edbp_applications;
CREATE TRIGGER trg_edbp_validate_application_submission
BEFORE INSERT OR UPDATE ON public.edbp_applications
FOR EACH ROW EXECUTE FUNCTION public.edbp_validate_application_submission();

-- ── 4. Online Meeting Slots Table ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_meeting_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 30,
  max_capacity integer NOT NULL DEFAULT 1,
  booked_count integer NOT NULL DEFAULT 0 CHECK (booked_count >= 0 AND booked_count <= max_capacity),
  meeting_mode text NOT NULL DEFAULT 'online' CHECK (meeting_mode IN ('online', 'in_person')),
  meeting_link text NOT NULL DEFAULT 'https://meet.google.com/abf-maha-agri-edbp',
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'booked', 'disabled', 'cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_edbp_meeting_slots_date ON public.edbp_meeting_slots(slot_date);

ALTER TABLE public.edbp_meeting_slots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "edbp_meeting_slots_select_all"
ON public.edbp_meeting_slots
FOR SELECT
TO authenticated
USING (true);

CREATE POLICY "edbp_meeting_slots_staff_write"
ON public.edbp_meeting_slots
FOR ALL
TO authenticated
USING (public.is_edbp_staff())
WITH CHECK (public.is_edbp_staff());

-- ── 5. Online Meeting Bookings Table ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_meeting_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  slot_id uuid NOT NULL REFERENCES public.edbp_meeting_slots(id) ON DELETE CASCADE,
  applicant_mobile text NOT NULL,
  booking_status text NOT NULL DEFAULT 'confirmed' CHECK (booking_status IN ('confirmed', 'completed', 'rescheduled', 'cancelled', 'no_show')),
  reschedule_count integer NOT NULL DEFAULT 0,
  admin_remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_edbp_meeting_bookings_app_slot ON public.edbp_meeting_bookings(application_id, slot_id);

ALTER TABLE public.edbp_meeting_bookings ENABLE ROW LEVEL SECURITY;

-- Strict applicant ownership: parent application user_id = auth.uid()
CREATE POLICY "edbp_meeting_bookings_select"
ON public.edbp_meeting_bookings
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.edbp_applications a
    WHERE a.id = application_id AND a.user_id = auth.uid()
  )
  OR public.is_edbp_staff()
);

-- ── 6. Atomic Concurrency Stored Procedure for Slot Booking ──────────────────
CREATE OR REPLACE FUNCTION public.edbp_book_meeting_slot(
  p_application_id uuid,
  p_slot_id uuid,
  p_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_slot record;
  v_app record;
  v_booking_id uuid;
BEGIN
  -- 1. Validate application eligibility and ownership
  SELECT * INTO v_app FROM public.edbp_applications WHERE id = p_application_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found');
  END IF;

  -- CRITICAL SECURITY FIX: NULL-safe applicant ownership enforcement
  -- Anonymous users must be strictly rejected
  IF auth.uid() IS NULL AND NOT public.is_edbp_staff() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Authentication required');
  END IF;

  -- Non-staff applicant must own the application (NULL-safe IS DISTINCT FROM check)
  IF NOT public.is_edbp_staff() THEN
    IF v_app.user_id IS NULL OR v_app.user_id IS DISTINCT FROM auth.uid() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You do not own this application');
    END IF;
  END IF;

  IF v_app.status != 'eligible_for_meeting' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application is not eligible for meeting booking');
  END IF;

  -- 2. Lock the target slot with FOR UPDATE to prevent race conditions
  SELECT * INTO v_slot FROM public.edbp_meeting_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Meeting slot not found');
  END IF;

  IF v_slot.status != 'available' OR v_slot.booked_count >= v_slot.max_capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Slot is already fully booked. Please select another slot.');
  END IF;

  -- 3. Insert confirmed booking record
  INSERT INTO public.edbp_meeting_bookings (
    application_id, slot_id, applicant_mobile, booking_status
  ) VALUES (
    p_application_id, p_slot_id, p_mobile, 'confirmed'
  ) RETURNING id INTO v_booking_id;

  -- 4. Increment slot capacity atomically
  UPDATE public.edbp_meeting_slots
  SET booked_count = booked_count + 1,
      status = CASE WHEN booked_count + 1 >= max_capacity THEN 'booked' ELSE 'available' END,
      updated_at = now()
  WHERE id = p_slot_id;

  -- 5. Transition application status
  UPDATE public.edbp_applications
  SET status = 'meeting_scheduled',
      updated_at = now()
  WHERE id = p_application_id;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'message', 'Meeting successfully scheduled'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.edbp_book_meeting_slot(uuid, uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.edbp_book_meeting_slot(uuid, uuid, text) TO authenticated;

-- ── 7. Meeting Evaluations (100-Point Framework) ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  evaluator_id uuid,
  
  business_experience_score integer NOT NULL DEFAULT 0 CHECK (business_experience_score BETWEEN 0 AND 15),
  financial_capacity_score integer NOT NULL DEFAULT 0 CHECK (financial_capacity_score BETWEEN 0 AND 20),
  agri_knowledge_score integer NOT NULL DEFAULT 0 CHECK (agri_knowledge_score BETWEEN 0 AND 15),
  district_network_score integer NOT NULL DEFAULT 0 CHECK (district_network_score BETWEEN 0 AND 15),
  infrastructure_score integer NOT NULL DEFAULT 0 CHECK (infrastructure_score BETWEEN 0 AND 10),
  business_plan_score integer NOT NULL DEFAULT 0 CHECK (business_plan_score BETWEEN 0 AND 15),
  leadership_score integer NOT NULL DEFAULT 0 CHECK (leadership_score BETWEEN 0 AND 10),
  
  total_score integer NOT NULL GENERATED ALWAYS AS (
    business_experience_score + financial_capacity_score + agri_knowledge_score +
    district_network_score + infrastructure_score + business_plan_score + leadership_score
  ) STORED,
  
  recommendation_band text NOT NULL CHECK (recommendation_band IN ('highly_recommended', 'recommended', 'waitlist_review', 'not_recommended')),
  meeting_observations text NOT NULL,
  internal_notes text,
  submitted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.edbp_evaluations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "edbp_evaluations_staff_only"
ON public.edbp_evaluations
FOR ALL
TO authenticated
USING (public.is_edbp_staff())
WITH CHECK (public.is_edbp_staff());

-- ── 8. Partner Uploaded Documents Table ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  document_type text NOT NULL,
  document_name text NOT NULL,
  file_url text NOT NULL,
  file_size_bytes bigint,
  mime_type text,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected', 'correction_requested')),
  rejection_reason text,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_edbp_documents_app_id ON public.edbp_documents(application_id);

ALTER TABLE public.edbp_documents ENABLE ROW LEVEL SECURITY;

-- Strict applicant ownership: parent application user_id = auth.uid()
CREATE POLICY "edbp_documents_select"
ON public.edbp_documents
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.edbp_applications a
    WHERE a.id = application_id AND a.user_id = auth.uid()
  )
  OR public.is_edbp_staff()
);

CREATE POLICY "edbp_documents_insert"
ON public.edbp_documents
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.edbp_applications a
    WHERE a.id = application_id AND a.user_id = auth.uid()
  )
  OR public.is_edbp_staff()
);

CREATE POLICY "edbp_documents_staff_update"
ON public.edbp_documents
FOR UPDATE
TO authenticated
USING (public.is_edbp_staff())
WITH CHECK (public.is_edbp_staff());

-- ── 9. Partner Onboarding Payments & Webhook Table ───────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  payment_reference text NOT NULL UNIQUE,
  razorpay_order_id text,
  razorpay_payment_id text,
  razorpay_signature text,
  amount numeric(12,2) NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  purpose_description text NOT NULL DEFAULT 'Exclusive District Business Partner Onboarding & Starter Kit Fee',
  payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'initiated', 'verification_pending', 'verified', 'failed', 'refunded')),
  commercial_terms_accepted boolean NOT NULL DEFAULT true,
  receipt_number text UNIQUE,
  verified_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.edbp_payments ENABLE ROW LEVEL SECURITY;

-- Strict applicant ownership: parent application user_id = auth.uid()
CREATE POLICY "edbp_payments_select"
ON public.edbp_payments
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.edbp_applications a
    WHERE a.id = application_id AND a.user_id = auth.uid()
  )
  OR public.is_edbp_staff()
);

-- Webhook Idempotency Table
CREATE TABLE IF NOT EXISTS public.edbp_payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  payment_reference text,
  raw_payload jsonb NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.edbp_payment_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "edbp_webhook_events_staff_only"
ON public.edbp_payment_webhook_events
FOR ALL
TO authenticated
USING (public.is_edbp_staff());

-- ── 10. Server-Side Payment Verification RPC ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.edbp_verify_payment_webhook(
  p_event_id text,
  p_payment_reference text,
  p_razorpay_payment_id text,
  p_razorpay_order_id text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment record;
  v_receipt text;
BEGIN
  -- Idempotency check: prevent replay attacks
  IF EXISTS (SELECT 1 FROM public.edbp_payment_webhook_events WHERE event_id = p_event_id) THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'message', 'Event already processed');
  END IF;

  -- Record event idempotently
  INSERT INTO public.edbp_payment_webhook_events (event_id, event_type, payment_reference, raw_payload)
  VALUES (p_event_id, 'payment.captured', p_payment_reference, p_payload);

  -- Fetch payment record
  SELECT * INTO v_payment FROM public.edbp_payments WHERE payment_reference = p_payment_reference FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Payment record not found');
  END IF;

  IF v_payment.payment_status = 'verified' THEN
    RETURN jsonb_build_object('success', true, 'message', 'Payment already verified');
  END IF;

  v_receipt := 'RCP-EDBP-' || floor(extract(epoch from now()))::text;

  -- Update payment record
  UPDATE public.edbp_payments
  SET payment_status = 'verified',
      razorpay_payment_id = p_razorpay_payment_id,
      razorpay_order_id = p_razorpay_order_id,
      receipt_number = v_receipt,
      verified_at = now(),
      updated_at = now()
  WHERE id = v_payment.id;

  -- Transition application
  UPDATE public.edbp_applications
  SET status = 'payment_verified',
      updated_at = now()
  WHERE id = v_payment.application_id;

  -- Initialize standard onboarding checklist
  INSERT INTO public.edbp_onboarding_tasks (application_id, task_key, title)
  VALUES
    (v_payment.application_id, 'agreement_signing', 'District Partnership Agreement Signing'),
    (v_payment.application_id, 'orientation', 'MAHA-AGRI Executive Project Orientation'),
    (v_payment.application_id, 'platform_training', 'Operations Dashboard & ERP Training'),
    (v_payment.application_id, 'kit_delivery', 'Partner Certificate & Field Kit Dispatch')
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object('success', true, 'receipt_number', v_receipt);
END;
$$;

-- CRITICAL SECURITY FIX: Restrict to service_role ONLY. Authenticated applicants CANNOT execute this RPC.
REVOKE ALL ON FUNCTION public.edbp_verify_payment_webhook(text, text, text, text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edbp_verify_payment_webhook(text, text, text, text, jsonb) TO service_role;

-- ── 11. Partner Onboarding & Training Progress Table ─────────────────────────
CREATE TABLE IF NOT EXISTS public.edbp_onboarding_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  task_key text NOT NULL,
  title text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'verified')),
  completed_at timestamptz,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, task_key)
);

ALTER TABLE public.edbp_onboarding_tasks ENABLE ROW LEVEL SECURITY;

-- Strict applicant ownership: parent application user_id = auth.uid()
CREATE POLICY "edbp_onboarding_tasks_select"
ON public.edbp_onboarding_tasks
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.edbp_applications a
    WHERE a.id = application_id AND a.user_id = auth.uid()
  )
  OR public.is_edbp_staff()
);

CREATE POLICY "edbp_onboarding_tasks_staff_update"
ON public.edbp_onboarding_tasks
FOR ALL
TO authenticated
USING (public.is_edbp_staff())
WITH CHECK (public.is_edbp_staff());

-- ── 12. Audit History Log for Partner Workflow Transitions ───────────────────
CREATE TABLE IF NOT EXISTS public.edbp_workflow_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.edbp_applications(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  action_name text NOT NULL,
  actor_id uuid,
  actor_role text,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_edbp_audit_app_id ON public.edbp_workflow_audit_logs(application_id);

ALTER TABLE public.edbp_workflow_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "edbp_workflow_audit_logs_staff_select"
ON public.edbp_workflow_audit_logs
FOR SELECT
TO authenticated
USING (public.is_edbp_staff());

-- ── 13. Initial Seed of District Capacities (All 36 Districts) ───────────────
INSERT INTO public.edbp_district_capacities (district_name, allocated_seats, status)
VALUES
  ('Ahilyanagar (Ahmednagar)', 2, 'open'),
  ('Akola', 1, 'open'),
  ('Amravati', 2, 'open'),
  ('Beed', 2, 'open'),
  ('Bhandara', 1, 'open'),
  ('Buldhana', 2, 'open'),
  ('Chandrapur', 2, 'open'),
  ('Chhatrapati Sambhajinagar (Aurangabad)', 3, 'open'),
  ('Dharashiv (Osmanabad)', 1, 'open'),
  ('Dhule', 2, 'open'),
  ('Gadchiroli', 1, 'open'),
  ('Gondia', 1, 'open'),
  ('Hingoli', 1, 'open'),
  ('Jalgaon', 2, 'open'),
  ('Jalna', 2, 'open'),
  ('Kolhapur', 2, 'open'),
  ('Latur', 2, 'open'),
  ('Mumbai City', 3, 'open'),
  ('Mumbai Suburban', 3, 'open'),
  ('Nagpur', 3, 'open'),
  ('Nanded', 2, 'open'),
  ('Nandurbar', 1, 'open'),
  ('Nashik', 3, 'open'),
  ('Palghar', 2, 'open'),
  ('Parbhani', 2, 'open'),
  ('Pune', 3, 'open'),
  ('Raigad', 2, 'open'),
  ('Ratnagiri', 2, 'open'),
  ('Sangli', 2, 'open'),
  ('Satara', 2, 'open'),
  ('Sindhudurg', 1, 'open'),
  ('Solapur', 2, 'open'),
  ('Thane', 3, 'open'),
  ('Wardha', 1, 'open'),
  ('Washim', 1, 'open'),
  ('Yavatmal', 2, 'open')
ON CONFLICT (district_name) DO NOTHING;

COMMIT;
