-- ============================================================================
-- Migration: 20261205010000_hr_workflow_master_integration.sql
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn) ONLY — DO NOT RUN ON PRODUCTION
--
-- Scope:
--   1. Independent dimensions: application_type (free/paid), payment status &
--      authorized fee exemption/waiver + immutable audit trail + payment RLS trigger.
--   2. Job configuration: booking_start_date, booking_end_date, invitation_validity_days,
--      fee_exemption_enabled, fee_exemption_categories, application_type.
--   3. Individual candidate workflow override + Hybrid Mode A->B bulk migration
--      preview & atomic batch execution (preserving payment/free/exempt/bookings).
--   4. Payment gates inside HR screening & interview invitation + screening 'on_hold'.
--   5. Unified Rescheduling & No-Show/Reattempt lifecycle reconciliation:
--      - Separate reattempt_reschedule_count so reattempt self-reschedule (max 1)
--        never collides with prior normal reschedule_count (max 2).
--      - Server-side 10-minute grace window enforcement on No-Show marking.
--      - 2nd No-Show restriction & Super Admin emergency exception override.
--      - Admin direct slot reassignment RPC (atomic, audited).
--   6. WhatsApp invitation lifecycle automation: approaching-expiry reminders,
--      auto-resend near/at expiry, retry backoff & Admin escalation, webhook status.
--   7. Append-only immutability triggers on audit tables.
-- ============================================================================

BEGIN;

-- ── 0. Helper: Super Admin check ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.rbac_roles r ON r.id = p.role_id
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND r.key = 'super_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- ── 1. Immutable Audit Trigger Helper ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rms_prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Audit records in % are immutable and cannot be modified or deleted.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

-- Apply immutability triggers cleanly to audit tables (never break existing append inserts)
DROP TRIGGER IF EXISTS trg_rms_app_status_log_immutable ON public.rms_application_status_log;
CREATE TRIGGER trg_rms_app_status_log_immutable
  BEFORE UPDATE OR DELETE ON public.rms_application_status_log
  FOR EACH ROW EXECUTE FUNCTION public.rms_prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_rms_screening_logs_immutable ON public.rms_application_screening_logs;
CREATE TRIGGER trg_rms_screening_logs_immutable
  BEFORE UPDATE OR DELETE ON public.rms_application_screening_logs
  FOR EACH ROW EXECUTE FUNCTION public.rms_prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_rms_interviewer_audit_immutable ON public.rms_interviewer_audit_log;
CREATE TRIGGER trg_rms_interviewer_audit_immutable
  BEFORE UPDATE OR DELETE ON public.rms_interviewer_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.rms_prevent_audit_log_mutation();

-- ── 2. Job Configuration Dimensions & Booking Window Columns ──────────────────
ALTER TABLE public.rms_job_postings
  ADD COLUMN IF NOT EXISTS application_type text CHECK (application_type IN ('free', 'paid')),
  ADD COLUMN IF NOT EXISTS fee_exemption_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fee_exemption_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS interview_booking_start_date date,
  ADD COLUMN IF NOT EXISTS interview_booking_end_date date,
  ADD COLUMN IF NOT EXISTS invitation_validity_days integer NOT NULL DEFAULT 5;

ALTER TABLE public.rms_job_postings
  DROP CONSTRAINT IF EXISTS rms_job_postings_invitation_validity_days_check;
ALTER TABLE public.rms_job_postings
  ADD CONSTRAINT rms_job_postings_invitation_validity_days_check
  CHECK (invitation_validity_days BETWEEN 1 AND 30);

-- Backfill application_type cleanly without disturbing existing fees
UPDATE public.rms_job_postings
SET application_type = CASE WHEN COALESCE(application_fee_amount, 0) > 0 THEN 'paid' ELSE 'free' END
WHERE application_type IS NULL;

-- Keep application_type aligned with application_fee_amount cleanly on INSERT/UPDATE
CREATE OR REPLACE FUNCTION public.rms_sync_job_application_type()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.application_type IS NULL THEN
    NEW.application_type := CASE WHEN COALESCE(NEW.application_fee_amount, 0) > 0 THEN 'paid' ELSE 'free' END;
  ELSIF NEW.application_type = 'free' THEN
    NEW.application_fee_amount := 0;
  ELSIF NEW.application_type = 'paid' AND COALESCE(NEW.application_fee_amount, 0) <= 0 THEN
    -- Respect explicit fee amount if caller passed 0 while keeping paid, or let backend validation check it
    NEW.application_type := CASE WHEN COALESCE(NEW.application_fee_amount, 0) > 0 THEN 'paid' ELSE 'free' END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_rms_job_application_type ON public.rms_job_postings;
CREATE TRIGGER trg_sync_rms_job_application_type
  BEFORE INSERT OR UPDATE ON public.rms_job_postings
  FOR EACH ROW EXECUTE FUNCTION public.rms_sync_job_application_type();

-- ── 3. Applications & Payments Schema Extensions + Constraints ────────────────
ALTER TABLE public.rms_applications
  ADD COLUMN IF NOT EXISTS application_type_snapshot text CHECK (application_type_snapshot IN ('free', 'paid')),
  ADD COLUMN IF NOT EXISTS fee_exempted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fee_exemption_reason text,
  ADD COLUMN IF NOT EXISTS fee_exempted_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS fee_exempted_at timestamptz;

UPDATE public.rms_applications a
SET application_type_snapshot = COALESCE(
  a.application_type_snapshot,
  CASE WHEN COALESCE(jp.application_fee_amount, 0) > 0 THEN 'paid' ELSE 'free' END
)
FROM public.rms_job_postings jp
WHERE jp.id = a.job_posting_id
  AND a.application_type_snapshot IS NULL;

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_status_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_status_check
  CHECK (status = ANY (ARRAY[
    'draft', 'submitted', 'payment_pending', 'payment_successful', 'payment_failed',
    'interview_slot_pending', 'interview_scheduled', 'interview_completed',
    'no_show', 'expired', 'under_review', 'selected', 'wait_list', 'rejected',
    'documents_pending', 'documents_uploaded', 'documents_verified',
    'onboarding_pending', 'training_pending', 'training_completed',
    'appointment_issued', 'completed', 'withdrawn'
  ]));

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_screening_status_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_screening_status_check
  CHECK (screening_status = ANY (ARRAY[
    'not_required', 'pending_review', 'shortlisted', 'on_hold',
    'rejected', 'more_info_requested', 'info_submitted'
  ]));

ALTER TABLE public.rms_application_screening_logs
  DROP CONSTRAINT IF EXISTS rms_application_screening_logs_action_check;
ALTER TABLE public.rms_application_screening_logs
  ADD CONSTRAINT rms_application_screening_logs_action_check
  CHECK (action = ANY (ARRAY[
    'shortlist', 'on_hold', 'reject', 'request_more_info', 'info_submitted',
    'invite_queued', 'invite_delivered', 'invite_failed', 'mode_switch',
    'individual_mode_override', 'bulk_migration', 'fee_waived',
    'reschedule_approved', 'reschedule_rejected', 'reschedule_admin_reassigned',
    'reattempt_approved', 'reattempt_rejected', 'emergency_exception', 'internal_remark'
  ]));

ALTER TABLE public.rms_payments
  ADD COLUMN IF NOT EXISTS waived_at timestamptz,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_reference text;

-- Security Trigger: prevent non-admin candidates from spoofing payment 'success', 'waived', or 'refunded' via PostgREST
CREATE OR REPLACE FUNCTION public.rms_protect_payments_privileged_mutations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_privileged boolean := false;
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    v_is_privileged := true;
  ELSIF public.is_admin() OR public.is_hr_or_admin() THEN
    v_is_privileged := COALESCE(public.check_staff_access_permitted(auth.uid()), false);
  END IF;

  IF v_is_privileged THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NOT NULL AND NEW.status NOT IN ('pending', 'initiated') THEN
      RAISE EXCEPTION 'Forbidden: Candidates cannot directly record verified, waived, or refunded payments.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.waived_by IS NOT NULL OR NEW.waived_reason IS NOT NULL OR NEW.waived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Forbidden: Only authorized Admins may grant fee exemptions.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('success', 'waived', 'refunded') THEN
    RAISE EXCEPTION 'Forbidden: Privileged payment status mutations require server verification.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_rms_payments_privileged_mutations ON public.rms_payments;
CREATE TRIGGER trg_protect_rms_payments_privileged_mutations
  BEFORE INSERT OR UPDATE ON public.rms_payments
  FOR EACH ROW EXECUTE FUNCTION public.rms_protect_payments_privileged_mutations();

-- Immutable Fee Waiver Audit Table
CREATE TABLE IF NOT EXISTS public.rms_fee_waiver_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.rms_applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.rms_candidate_profiles(id) ON DELETE CASCADE,
  job_posting_id uuid NOT NULL REFERENCES public.rms_job_postings(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.rms_payments(id) ON DELETE SET NULL,
  payment_type text NOT NULL CHECK (payment_type IN ('application_fee', 'onboarding_fee')),
  original_amount numeric(10,2) NOT NULL DEFAULT 0,
  old_status text,
  new_status text NOT NULL DEFAULT 'waived',
  waived_by uuid REFERENCES auth.users(id),
  waived_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rms_fee_waiver_audit_app ON public.rms_fee_waiver_audit (application_id, waived_at DESC);
ALTER TABLE public.rms_fee_waiver_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rms_fee_waiver_audit_hr_admin_select" ON public.rms_fee_waiver_audit;
CREATE POLICY "rms_fee_waiver_audit_hr_admin_select" ON public.rms_fee_waiver_audit
  FOR SELECT TO authenticated
  USING (
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(auth.uid()), false)
  );
REVOKE ALL ON public.rms_fee_waiver_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.rms_fee_waiver_audit TO authenticated;
GRANT ALL ON public.rms_fee_waiver_audit TO service_role;

DROP TRIGGER IF EXISTS trg_rms_fee_waiver_audit_immutable ON public.rms_fee_waiver_audit;
CREATE TRIGGER trg_rms_fee_waiver_audit_immutable
  BEFORE UPDATE OR DELETE ON public.rms_fee_waiver_audit
  FOR EACH ROW EXECUTE FUNCTION public.rms_prevent_audit_log_mutation();

-- ── 4. Fee Waiver RPC (Admin / Recruitment Manager Only) ──────────────────────
CREATE OR REPLACE FUNCTION public.rms_grant_fee_waiver(
  p_application_id uuid,
  p_payment_type text DEFAULT 'application_fee',
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_existing_pay record;
  v_fee_amt numeric(10,2);
  v_old_status text;
  v_payment_id uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_payment_type NOT IN ('application_fee', 'onboarding_fee') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid payment type for waiver.');
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'A non-empty authorization reason is required to grant a fee waiver.');
  END IF;

  SELECT a.*, COALESCE(jp.application_fee_amount, 0) AS job_app_fee,
         COALESCE(jp.onboarding_fee_amount, 0) AS job_onb_fee,
         cp.user_id AS candidate_user_id, jp.title AS job_title
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  v_fee_amt := CASE WHEN p_payment_type = 'application_fee' THEN v_app.job_app_fee ELSE v_app.job_onb_fee END;
  IF v_fee_amt <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'This position does not charge a fee for ' || p_payment_type || '. Free positions do not require a waiver.');
  END IF;

  SELECT id, status INTO v_existing_pay
  FROM public.rms_payments
  WHERE application_id = p_application_id
    AND payment_type = p_payment_type
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_pay.status = 'success' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Fee has already been paid and verified successfully.');
  END IF;
  IF v_existing_pay.status = 'waived' THEN
    RETURN jsonb_build_object('success', true, 'idempotent', true, 'payment_id', v_existing_pay.id, 'message', 'Application fee is already waived.');
  END IF;

  v_old_status := COALESCE(v_existing_pay.status, v_app.status);

  IF v_existing_pay.id IS NOT NULL THEN
    UPDATE public.rms_payments
    SET status = 'waived',
        waived_by = v_caller_id,
        waived_reason = trim(p_reason),
        waived_at = now(),
        completed_at = now(),
        gateway = 'manual'
    WHERE id = v_existing_pay.id
    RETURNING id INTO v_payment_id;
  ELSE
    INSERT INTO public.rms_payments (
      application_id, payment_type, amount, currency, fee_label, gateway,
      status, waived_by, waived_reason, waived_at, completed_at
    ) VALUES (
      p_application_id, p_payment_type, v_fee_amt, 'INR',
      CASE WHEN p_payment_type = 'application_fee' THEN 'Application Fee (Waived)' ELSE 'Onboarding Fee (Waived)' END,
      'manual', 'waived', v_caller_id, trim(p_reason), now(), now()
    )
    RETURNING id INTO v_payment_id;
  END IF;

  IF p_payment_type = 'application_fee' THEN
    UPDATE public.rms_applications
    SET fee_exempted = true,
        fee_exemption_reason = trim(p_reason),
        fee_exempted_by = v_caller_id,
        fee_exempted_at = now(),
        status = CASE WHEN status IN ('payment_pending', 'payment_failed') THEN 'submitted' ELSE status END,
        last_status_change_at = now(),
        updated_at = now()
    WHERE id = p_application_id;
  ELSE
    UPDATE public.rms_appointment_letters
    SET onboarding_payment_status = 'waived',
        onboarding_payment_id = v_payment_id
    WHERE application_id = p_application_id;
  END IF;

  INSERT INTO public.rms_fee_waiver_audit (
    application_id, candidate_id, job_posting_id, payment_id, payment_type,
    original_amount, old_status, new_status, waived_by, waived_at, reason
  ) VALUES (
    p_application_id, v_app.candidate_id, v_app.job_posting_id, v_payment_id, p_payment_type,
    v_fee_amt, v_old_status, 'waived', v_caller_id, now(), trim(p_reason)
  );

  INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, changed_by, notes)
  VALUES (p_application_id, v_app.status, CASE WHEN p_payment_type = 'application_fee' AND v_app.status IN ('payment_pending', 'payment_failed') THEN 'submitted' ELSE v_app.status END, v_caller_id, 'Fee waived (' || p_payment_type || '): ' || trim(p_reason));

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (p_application_id, v_caller_id, 'Admin', 'fee_waived', trim(p_reason), jsonb_build_object('payment_type', p_payment_type, 'amount', v_fee_amt, 'payment_id', v_payment_id));

  IF v_app.candidate_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, body, type, link)
    VALUES (
      v_app.candidate_user_id,
      'Application Fee Waived — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
      'Your applicable fee for application ' || COALESCE(v_app.application_number, '') || ' has been officially waived. You may proceed to the next stage.',
      'success',
      '/candidate/dashboard'
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'payment_type', p_payment_type,
    'status', 'waived',
    'message', 'Fee waiver granted and audited successfully.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_grant_fee_waiver(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_grant_fee_waiver(uuid, text, text) TO authenticated, service_role;

-- ── 5. Update rms_submit_application (Category Exemption + Snapshot) ───────────
CREATE OR REPLACE FUNCTION public.rms_submit_application(
  p_job_posting_id uuid,
  p_preferred_district text,
  p_preferred_taluka text,
  p_master_profile jsonb,
  p_job_specific jsonb,
  p_declaration jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_candidate record;
  v_job record;
  v_existing_app record;
  v_target_status text;
  v_fee numeric;
  v_app_type text;
  v_is_cat_exempt boolean := false;
  v_cand_category text;
  v_snapshot jsonb;
  v_app_data jsonb;
  v_new_id uuid;
  v_app_number text;
  v_final_status text;
  v_final_submitted_at timestamptz;
  v_is_dist_level boolean;
  v_dist_alloc jsonb;
  v_taluka_alloc jsonb;
  v_workflow_mode text;
  v_screening_status text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required: You must be authenticated to submit an application.'
      USING ERRCODE = '28000';
  END IF;

  SELECT id, full_name, mobile, district, taluka, date_of_birth, gender, caste_category
  INTO v_candidate
  FROM public.rms_candidate_profiles
  WHERE user_id = v_user_id;

  IF v_candidate.id IS NULL THEN
    RAISE EXCEPTION 'Candidate profile not found for authenticated account.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM id FROM public.rms_candidate_profiles WHERE id = v_candidate.id FOR UPDATE;

  SELECT id, title, department, status, is_trashed, publish_date, closing_date,
         application_close_date, never_close_applications, application_fee_amount,
         application_type, fee_exemption_enabled, fee_exemption_categories,
         location_districts, vacancy_allocations,
         COALESCE(interview_workflow_mode, 'hr_screening') AS interview_workflow_mode
  INTO v_job
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id;

  IF v_job.id IS NULL OR COALESCE(v_job.is_trashed, false) = true THEN
    RAISE EXCEPTION 'Selected position does not exist or has been archived.' USING ERRCODE = 'P0003';
  END IF;

  IF v_job.status <> 'published' THEN
    RAISE EXCEPTION 'Applications are closed for this position (Current status: %)', v_job.status USING ERRCODE = 'P0003';
  END IF;

  IF v_job.publish_date IS NOT NULL AND clock_timestamp() < v_job.publish_date THEN
    RAISE EXCEPTION 'Applications have not opened yet for this position.' USING ERRCODE = 'P0003';
  END IF;

  IF COALESCE(v_job.never_close_applications, false) = false THEN
    IF v_job.closing_date IS NOT NULL AND clock_timestamp() > v_job.closing_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.closing_date USING ERRCODE = 'P0004';
    END IF;
    IF v_job.application_close_date IS NOT NULL AND clock_timestamp() > v_job.application_close_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.application_close_date USING ERRCODE = 'P0004';
    END IF;
  END IF;

  IF v_job.location_districts IS NOT NULL
     AND jsonb_typeof(v_job.location_districts) = 'array'
     AND jsonb_array_length(v_job.location_districts) > 0 THEN
    IF NOT (v_job.location_districts ? p_preferred_district) THEN
      RAISE EXCEPTION 'The selected district (%) is not eligible for this position.', p_preferred_district USING ERRCODE = '22023';
    END IF;
  END IF;

  v_is_dist_level := COALESCE(v_job.vacancy_allocations->>'vacancy_level', '') = 'district';
  IF NOT v_is_dist_level AND p_preferred_taluka IS NOT NULL AND p_preferred_taluka <> '' THEN
    IF v_job.vacancy_allocations IS NOT NULL
       AND (v_job.vacancy_allocations ? 'district_allocations')
       AND (v_job.vacancy_allocations->'district_allocations') ? p_preferred_district THEN
      v_dist_alloc := v_job.vacancy_allocations->'district_allocations'->p_preferred_district;
      IF v_dist_alloc IS NOT NULL AND (v_dist_alloc ? 'taluka_allocations') THEN
        v_taluka_alloc := v_dist_alloc->'taluka_allocations';
        IF v_taluka_alloc IS NOT NULL AND v_taluka_alloc <> '{}'::jsonb THEN
          IF NOT (v_taluka_alloc ? p_preferred_taluka) OR (v_taluka_alloc->p_preferred_taluka->>'included')::boolean = false THEN
            RAISE EXCEPTION 'The selected taluka (%) has no allocated vacancies in % district.', p_preferred_taluka, p_preferred_district USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  SELECT id, application_number, status, submitted_at, created_at, application_data
  INTO v_existing_app
  FROM public.rms_applications
  WHERE candidate_id = v_candidate.id
    AND job_posting_id = p_job_posting_id
    AND COALESCE((to_jsonb(rms_applications)->>'is_trashed')::boolean, false) = false
  FOR UPDATE;

  IF v_existing_app.id IS NOT NULL AND v_existing_app.status <> 'draft' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_submitted', true,
      'application_id', v_existing_app.id,
      'application_number', v_existing_app.application_number,
      'status', v_existing_app.status,
      'submitted_at', COALESCE(v_existing_app.submitted_at, v_existing_app.created_at)
    );
  END IF;

  v_workflow_mode := COALESCE(v_job.interview_workflow_mode, 'hr_screening');
  v_screening_status := CASE WHEN v_workflow_mode = 'hr_screening' THEN 'pending_review' ELSE 'not_required' END;
  v_fee := COALESCE(v_job.application_fee_amount, 0);
  v_app_type := COALESCE(v_job.application_type, CASE WHEN v_fee > 0 THEN 'paid' ELSE 'free' END);

  -- Check authorized job-level category exemption when job is Paid
  v_cand_category := COALESCE(NULLIF(trim(p_master_profile->>'casteCategory'), ''), v_candidate.caste_category, '');
  IF v_fee > 0 AND COALESCE(v_job.fee_exemption_enabled, false) = true
     AND v_job.fee_exemption_categories IS NOT NULL
     AND jsonb_typeof(v_job.fee_exemption_categories) = 'array'
     AND jsonb_array_length(v_job.fee_exemption_categories) > 0
     AND v_cand_category <> '' THEN
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_job.fee_exemption_categories) AS elem
      WHERE lower(trim(elem)) = lower(trim(v_cand_category))
    ) INTO v_is_cat_exempt;
  END IF;

  IF v_fee > 0 AND NOT v_is_cat_exempt THEN
    v_target_status := 'payment_pending';
  ELSE
    v_target_status := 'submitted';
  END IF;

  v_snapshot := jsonb_build_object(
    'snapshot_version', 1,
    'snapshot_at', clock_timestamp(),
    'user_id', v_user_id,
    'candidate_id', v_candidate.id,
    'master_profile', COALESCE(p_master_profile, '{}'::jsonb),
    'job_specific', COALESCE(p_job_specific, '{}'::jsonb),
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'job_meta', jsonb_build_object(
      'title', v_job.title,
      'department', v_job.department,
      'application_type', v_app_type,
      'fee_amount', v_fee,
      'category_exempted', v_is_cat_exempt,
      'workflow_mode', v_workflow_mode
    )
  );

  v_app_data := COALESCE(p_job_specific, '{}'::jsonb) || jsonb_build_object(
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'submission_snapshot', v_snapshot
  );

  IF v_existing_app.id IS NOT NULL THEN
    UPDATE public.rms_applications
    SET status = v_target_status,
        preferred_district = COALESCE(p_preferred_district, preferred_district),
        preferred_location = COALESCE(NULLIF(p_preferred_taluka, ''), preferred_location),
        application_data = v_app_data,
        application_type_snapshot = v_app_type,
        fee_exempted = v_is_cat_exempt,
        fee_exemption_reason = CASE WHEN v_is_cat_exempt THEN 'Authorized category fee exemption (' || v_cand_category || ')' ELSE fee_exemption_reason END,
        fee_exempted_at = CASE WHEN v_is_cat_exempt THEN now() ELSE fee_exempted_at END,
        workflow_mode_at_submission = v_workflow_mode,
        effective_workflow_mode = v_workflow_mode,
        screening_status = v_screening_status,
        submitted_at = now(),
        last_status_change_at = now(),
        updated_at = now()
    WHERE id = v_existing_app.id
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  ELSE
    INSERT INTO public.rms_applications (
      candidate_id, job_posting_id, status, application_data,
      preferred_district, preferred_location,
      application_type_snapshot, fee_exempted, fee_exemption_reason, fee_exempted_at,
      workflow_mode_at_submission, effective_workflow_mode, screening_status,
      submitted_at, last_status_change_at, created_at, updated_at
    ) VALUES (
      v_candidate.id, p_job_posting_id, v_target_status, v_app_data,
      p_preferred_district, NULLIF(p_preferred_taluka, ''),
      v_app_type, v_is_cat_exempt,
      CASE WHEN v_is_cat_exempt THEN 'Authorized category fee exemption (' || v_cand_category || ')' ELSE NULL END,
      CASE WHEN v_is_cat_exempt THEN now() ELSE NULL END,
      v_workflow_mode, v_workflow_mode, v_screening_status,
      now(), now(), now(), now()
    )
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  END IF;

  -- Record authorized category waiver in rms_payments + audit if applicable
  IF v_is_cat_exempt THEN
    INSERT INTO public.rms_payments (
      application_id, payment_type, amount, currency, fee_label, gateway,
      status, waived_reason, waived_at, completed_at
    ) VALUES (
      v_new_id, 'application_fee', v_fee, 'INR', 'Application Fee (Category Exempted)', 'manual',
      'waived', 'Authorized category fee exemption (' || v_cand_category || ')', now(), now()
    );
    INSERT INTO public.rms_fee_waiver_audit (
      application_id, candidate_id, job_posting_id, payment_type, original_amount, old_status, new_status, reason
    ) VALUES (
      v_new_id, v_candidate.id, p_job_posting_id, 'application_fee', v_fee, 'not_charged', 'waived',
      'Authorized category fee exemption (' || v_cand_category || ')'
    );
  END IF;

  INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, changed_by, notes)
  VALUES (v_new_id, COALESCE(v_existing_app.status, 'draft'), v_final_status, v_user_id, 'Submitted via atomic portal RPC (' || v_workflow_mode || ', ' || v_app_type || ')');

  RETURN jsonb_build_object(
    'success', true,
    'already_submitted', false,
    'application_id', v_new_id,
    'application_number', v_app_number,
    'status', v_final_status,
    'submitted_at', v_final_submitted_at,
    'workflow_mode', v_workflow_mode,
    'fee_exempted', v_is_cat_exempt
  );
END;
$$;

-- ── 6. Hybrid Migration Audit Columns + Preview + Atomic Batch Execution ───────
ALTER TABLE public.rms_job_recruitment_mode_audit
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS scope_type text DEFAULT 'job_bulk',
  ADD COLUMN IF NOT EXISTS application_id uuid REFERENCES public.rms_applications(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS migration_metadata jsonb DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.rms_preview_recruitment_mode_migration(
  p_job_posting_id uuid,
  p_new_mode text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_job record;
  v_total integer := 0;
  v_eligible integer := 0;
  v_booked_excluded integer := 0;
  v_invited_unbooked integer := 0;
  v_pending_txn integer := 0;
  v_rejected_excluded integer := 0;
  v_on_hold integer := 0;
  v_free_cnt integer := 0;
  v_paid_verified_cnt integer := 0;
  v_payment_pending_cnt integer := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_new_mode NOT IN ('hr_screening', 'direct_interview') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid target workflow mode.');
  END IF;

  SELECT id, title, interview_workflow_mode INTO v_job
  FROM public.rms_job_postings WHERE id = p_job_posting_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Job posting not found.');
  END IF;

  SELECT
    count(*) FILTER (WHERE a.status <> 'draft'),
    count(*) FILTER (WHERE a.status <> 'draft' AND (
      a.status IN ('interview_scheduled', 'interview_completed', 'selected', 'wait_list', 'documents_pending', 'documents_uploaded', 'documents_verified', 'onboarding_pending', 'training_pending', 'training_completed', 'appointment_issued', 'completed')
      OR EXISTS (SELECT 1 FROM public.rms_interview_bookings b WHERE b.application_id = a.id AND b.attendance_status IN ('booked', 'present', 'completed'))
    )),
    count(*) FILTER (WHERE a.status <> 'draft'
      AND a.interview_invitation_status IN ('queued', 'sent')
      AND NOT EXISTS (SELECT 1 FROM public.rms_interview_bookings b WHERE b.application_id = a.id AND b.attendance_status IN ('booked', 'present', 'completed'))
      AND a.status NOT IN ('rejected', 'withdrawn', 'expired')
    ),
    count(*) FILTER (WHERE a.status <> 'draft'
      AND EXISTS (SELECT 1 FROM public.rms_payments p WHERE p.application_id = a.id AND p.status = 'initiated')
    ),
    count(*) FILTER (WHERE a.status = 'rejected' OR a.screening_status = 'rejected' OR a.final_selection_status = 'rejected'),
    count(*) FILTER (WHERE (a.screening_status = 'on_hold' OR a.final_selection_status = 'on_hold') AND a.status NOT IN ('rejected', 'draft')),
    count(*) FILTER (WHERE a.status IN ('submitted', 'payment_pending', 'payment_successful', 'interview_slot_pending', 'under_review')
      AND a.interview_invitation_status = 'not_sent'
      AND a.screening_status IN ('not_required', 'pending_review', 'more_info_requested', 'info_submitted')
      AND COALESCE(a.final_selection_status, 'pending') <> 'on_hold'
      AND NOT EXISTS (SELECT 1 FROM public.rms_interview_bookings b WHERE b.application_id = a.id AND b.attendance_status IN ('booked', 'present', 'completed'))
      AND NOT EXISTS (SELECT 1 FROM public.rms_payments p WHERE p.application_id = a.id AND p.status = 'initiated')
      AND COALESCE(a.effective_workflow_mode, 'hr_screening') IS DISTINCT FROM p_new_mode
    ),
    count(*) FILTER (WHERE a.status <> 'draft' AND COALESCE(a.application_type_snapshot, 'free') = 'free'),
    count(*) FILTER (WHERE a.status <> 'draft' AND EXISTS (SELECT 1 FROM public.rms_payments p WHERE p.application_id = a.id AND p.status IN ('success', 'waived'))),
    count(*) FILTER (WHERE a.status IN ('payment_pending', 'payment_failed'))
  INTO
    v_total, v_booked_excluded, v_invited_unbooked, v_pending_txn, v_rejected_excluded, v_on_hold,
    v_eligible, v_free_cnt, v_paid_verified_cnt, v_payment_pending_cnt
  FROM public.rms_applications a
  WHERE a.job_posting_id = p_job_posting_id
    AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false;

  RETURN jsonb_build_object(
    'success', true,
    'job_posting_id', p_job_posting_id,
    'current_mode', v_job.interview_workflow_mode,
    'target_mode', p_new_mode,
    'total_applicants', v_total,
    'eligible_unbooked', v_eligible,
    'already_booked_excluded', v_booked_excluded,
    'invited_unbooked', v_invited_unbooked,
    'pending_transactions', v_pending_txn,
    'rejected_excluded', v_rejected_excluded,
    'on_hold_excluded', v_on_hold,
    'payment_summary', jsonb_build_object(
      'free_applicants', v_free_cnt,
      'paid_or_waived', v_paid_verified_cnt,
      'payment_pending_or_failed', v_payment_pending_cnt
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_preview_recruitment_mode_migration(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_preview_recruitment_mode_migration(uuid, text) TO authenticated, service_role;

-- Update bulk mode switch RPC with batch_id, pending payment safety, and explicit invited-unbooked option
DROP FUNCTION IF EXISTS public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text);
CREATE OR REPLACE FUNCTION public.rms_change_job_recruitment_mode(
  p_job_posting_id uuid,
  p_new_mode text,
  p_apply_scope text,
  p_reason text DEFAULT NULL::text,
  p_reason_code text DEFAULT NULL::text,
  p_remarks text DEFAULT NULL::text,
  p_include_invited_unbooked boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_old_mode text;
  v_affected integer := 0;
  v_invited_migrated integer := 0;
  v_reason_label text;
  v_effective_reason text;
  v_batch_id uuid := gen_random_uuid();
  v_migrated_ids uuid[];
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_new_mode NOT IN ('hr_screening', 'direct_interview') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid recruitment mode.');
  END IF;
  IF p_apply_scope NOT IN ('new_only', 'new_and_eligible_unprocessed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid apply scope.');
  END IF;

  IF p_reason_code IS NOT NULL AND trim(p_reason_code) <> '' THEN
    v_reason_label := CASE trim(p_reason_code)
      WHEN 'management_decision' THEN 'Management Decision'
      WHEN 'recruitment_strategy_change' THEN 'Recruitment Strategy Change'
      WHEN 'high_application_volume' THEN 'High Application Volume'
      WHEN 'low_application_volume' THEN 'Low Application Volume'
      WHEN 'hr_screening_requirement' THEN 'HR Screening Requirement'
      WHEN 'interview_capacity_constraints' THEN 'Interview Capacity Constraints'
      WHEN 'urgent_recruitment_requirement' THEN 'Urgent Recruitment Requirement'
      WHEN 'job_role_eligibility_change' THEN 'Job Role / Eligibility Change'
      WHEN 'other' THEN 'Other'
      ELSE NULL
    END;
    IF v_reason_label IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Invalid reason code selected for audit log.');
    END IF;
    IF trim(p_reason_code) = 'other' AND (p_remarks IS NULL OR trim(p_remarks) = '') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Remarks are mandatory when Other is selected.');
    END IF;
    v_effective_reason := COALESCE(NULLIF(trim(p_reason), ''), v_reason_label);
  ELSE
    IF p_reason IS NULL OR trim(p_reason) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'A reason is mandatory when changing recruitment mode.');
    END IF;
    v_reason_label := trim(p_reason);
    v_effective_reason := v_reason_label;
  END IF;

  SELECT interview_workflow_mode INTO v_old_mode
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Job posting not found.');
  END IF;

  UPDATE public.rms_job_postings
  SET interview_workflow_mode = p_new_mode,
      mode_updated_at = now(),
      mode_updated_by = v_caller_id,
      updated_at = now()
  WHERE id = p_job_posting_id;

  IF p_apply_scope = 'new_and_eligible_unprocessed' THEN
    -- Eligible unbooked & unprocessed (never touches booked, rejected, on_hold, or in-flight payments)
    WITH target_apps AS (
      SELECT a.id, a.interview_invitation_status
      FROM public.rms_applications a
      WHERE a.job_posting_id = p_job_posting_id
        AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
        AND a.status IN ('submitted', 'payment_pending', 'payment_successful', 'interview_slot_pending', 'under_review')
        AND a.screening_status IN ('not_required', 'pending_review', 'more_info_requested', 'info_submitted')
        AND COALESCE(a.final_selection_status, 'pending') <> 'on_hold'
        AND (
          a.interview_invitation_status = 'not_sent'
          OR (p_include_invited_unbooked = true AND a.interview_invitation_status IN ('queued', 'sent'))
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.rms_interview_bookings b
          WHERE b.application_id = a.id
            AND b.attendance_status IN ('booked', 'present', 'completed')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.rms_payments p
          WHERE p.application_id = a.id
            AND p.status = 'initiated'
        )
        AND COALESCE(a.effective_workflow_mode, 'hr_screening') IS DISTINCT FROM p_new_mode
      FOR UPDATE OF a
    ),
    updated_apps AS (
      UPDATE public.rms_applications a
      SET effective_workflow_mode = p_new_mode,
          screening_status = CASE
            WHEN p_new_mode = 'hr_screening' AND a.screening_status = 'not_required' THEN 'pending_review'
            WHEN p_new_mode = 'direct_interview' AND a.screening_status = 'pending_review' THEN 'not_required'
            ELSE a.screening_status
          END,
          interview_invitation_status = CASE
            WHEN p_new_mode = 'hr_screening' AND t.interview_invitation_status IN ('queued', 'sent') THEN 'revoked'
            ELSE a.interview_invitation_status
          END,
          status = CASE
            WHEN p_new_mode = 'hr_screening' AND a.status = 'interview_slot_pending' THEN 'submitted'
            ELSE a.status
          END,
          updated_at = now()
      FROM target_apps t
      WHERE a.id = t.id
      RETURNING a.id, t.interview_invitation_status AS prev_invite_status
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]),
           count(*),
           count(*) FILTER (WHERE prev_invite_status IN ('queued', 'sent'))
    INTO v_migrated_ids, v_affected, v_invited_migrated
    FROM updated_apps;

    IF p_new_mode = 'hr_screening' AND v_invited_migrated > 0 THEN
      UPDATE public.rms_interview_invitations
      SET status = 'revoked',
          revoked_at = now(),
          revoke_reason = 'Bulk workflow migration to HR Screening (Batch ' || v_batch_id::text || ')',
          updated_at = now()
      WHERE application_id = ANY(v_migrated_ids)
        AND status IN ('queued', 'delivered', 'sent');
    END IF;

    IF array_length(v_migrated_ids, 1) > 0 THEN
      INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
      SELECT aid, v_caller_id, 'HR/Admin', 'bulk_migration', v_effective_reason,
             jsonb_build_object(
               'batch_id', v_batch_id,
               'old_mode', v_old_mode,
               'new_mode', p_new_mode,
               'scope', p_apply_scope,
               'include_invited_unbooked', p_include_invited_unbooked,
               'reason_code', COALESCE(NULLIF(trim(p_reason_code), ''), 'legacy_text'),
               'reason_label', v_reason_label,
               'remarks', NULLIF(trim(COALESCE(p_remarks, '')), '')
             )
      FROM unnest(v_migrated_ids) AS aid;
    END IF;
  END IF;

  INSERT INTO public.rms_job_recruitment_mode_audit (
    job_posting_id, changed_by, changed_at, old_mode, new_mode, apply_scope,
    reason, reason_code, reason_label, remarks, affected_count, batch_id, scope_type,
    migration_metadata
  ) VALUES (
    p_job_posting_id, v_caller_id, now(), v_old_mode, p_new_mode, p_apply_scope,
    v_effective_reason, COALESCE(NULLIF(trim(p_reason_code), ''), 'legacy_text'),
    v_reason_label, NULLIF(trim(COALESCE(p_remarks, '')), ''), v_affected,
    v_batch_id, 'job_bulk',
    jsonb_build_object('include_invited_unbooked', p_include_invited_unbooked, 'invited_unbooked_migrated', v_invited_migrated)
  );

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', v_batch_id,
    'old_mode', v_old_mode,
    'new_mode', p_new_mode,
    'apply_scope', p_apply_scope,
    'affected_applications', v_affected,
    'invited_unbooked_migrated', v_invited_migrated
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text, boolean) TO authenticated, service_role;

-- Individual Candidate Workflow Override RPC
CREATE OR REPLACE FUNCTION public.rms_switch_candidate_workflow_mode(
  p_application_id uuid,
  p_new_mode text,
  p_reason text,
  p_invitation_handling text DEFAULT 'keep' -- 'keep' | 'revoke'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_old_mode text;
  v_has_active_booking boolean := false;
  v_batch_id uuid := gen_random_uuid();
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_new_mode NOT IN ('hr_screening', 'direct_interview') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid workflow mode.');
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'An Admin reason is required when overriding candidate workflow mode.');
  END IF;

  SELECT * INTO v_app FROM public.rms_applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF v_app.status IN ('draft', 'withdrawn', 'rejected', 'expired') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot change workflow mode on a draft, rejected, expired, or withdrawn application.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.rms_interview_bookings
    WHERE application_id = p_application_id
      AND attendance_status IN ('booked', 'present', 'completed')
  ) INTO v_has_active_booking;

  IF v_has_active_booking THEN
    RETURN jsonb_build_object('success', false, 'error', 'Candidate already has a confirmed interview booking. Confirmed bookings are protected from workflow override.');
  END IF;

  v_old_mode := COALESCE(v_app.effective_workflow_mode, 'hr_screening');
  IF v_old_mode = p_new_mode THEN
    RETURN jsonb_build_object('success', true, 'idempotent', true, 'mode', p_new_mode, 'message', 'Candidate is already in ' || p_new_mode || ' mode.');
  END IF;

  IF p_new_mode = 'hr_screening' AND v_app.interview_invitation_status IN ('queued', 'sent') AND p_invitation_handling = 'revoke' THEN
    UPDATE public.rms_interview_invitations
    SET status = 'revoked', revoked_at = now(), revoke_reason = 'Individual candidate override: ' || trim(p_reason), updated_at = now()
    WHERE application_id = p_application_id AND status IN ('queued', 'delivered', 'sent');
  END IF;

  UPDATE public.rms_applications
  SET effective_workflow_mode = p_new_mode,
      screening_status = CASE
        WHEN p_new_mode = 'hr_screening' AND screening_status = 'not_required' THEN 'pending_review'
        WHEN p_new_mode = 'direct_interview' AND screening_status = 'pending_review' THEN 'not_required'
        ELSE screening_status
      END,
      interview_invitation_status = CASE
        WHEN p_new_mode = 'hr_screening' AND p_invitation_handling = 'revoke' AND interview_invitation_status IN ('queued', 'sent') THEN 'revoked'
        ELSE interview_invitation_status
      END,
      status = CASE
        WHEN p_new_mode = 'hr_screening' AND status = 'interview_slot_pending' AND p_invitation_handling = 'revoke' THEN 'submitted'
        ELSE status
      END,
      updated_at = now()
  WHERE id = p_application_id;

  -- Preserves status if payment_pending/payment_successful, application_type_snapshot, fee_exempted, and rms_payments!
  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (
    p_application_id, v_caller_id, 'Admin', 'individual_mode_override', trim(p_reason),
    jsonb_build_object('batch_id', v_batch_id, 'old_mode', v_old_mode, 'new_mode', p_new_mode, 'invitation_handling', p_invitation_handling)
  );

  INSERT INTO public.rms_job_recruitment_mode_audit (
    job_posting_id, changed_by, changed_at, old_mode, new_mode, apply_scope,
    reason, reason_code, reason_label, affected_count, batch_id, scope_type, application_id, migration_metadata
  ) VALUES (
    v_app.job_posting_id, v_caller_id, now(), v_old_mode, p_new_mode, 'new_and_eligible_unprocessed',
    trim(p_reason), 'individual_override', 'Individual Candidate Override', 1,
    v_batch_id, 'individual_candidate', p_application_id,
    jsonb_build_object('invitation_handling', p_invitation_handling)
  );

  RETURN jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'old_mode', v_old_mode,
    'new_mode', p_new_mode,
    'batch_id', v_batch_id,
    'message', 'Candidate workflow mode updated safely while preserving payment and application history.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_switch_candidate_workflow_mode(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_switch_candidate_workflow_mode(uuid, text, text, text) TO authenticated, service_role;

-- ── 7. Payment Gate in HR Screening & Invitations + On Hold Support ──────────
CREATE OR REPLACE FUNCTION public.rms_screen_application(
  p_application_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_new_screening text;
  v_new_status text;
  v_payment_settled boolean := false;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_action NOT IN ('shortlist', 'on_hold', 'reject', 'request_more_info', 'internal_remark') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid screening action.');
  END IF;

  SELECT a.*, cp.user_id AS candidate_user_id, jp.title AS job_title,
         COALESCE(jp.application_fee_amount, 0) AS job_fee
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF p_action = 'internal_remark' THEN
    IF p_remarks IS NULL OR trim(p_remarks) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Remark text is required.');
    END IF;
    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
    VALUES (p_application_id, v_caller_id, 'HR', 'internal_remark', trim(p_remarks));
    INSERT INTO public.rms_application_notes (application_id, content, created_by)
    VALUES (p_application_id, trim(p_remarks), v_caller_id);
    RETURN jsonb_build_object('success', true, 'action', p_action);
  END IF;

  -- Enforce Payment Gate on screening decisions for Paid jobs unless waived/exempted
  IF v_app.job_fee > 0 AND NOT COALESCE(v_app.fee_exempted, false) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.rms_payments p
      WHERE p.application_id = p_application_id
        AND p.payment_type = 'application_fee'
        AND p.status IN ('success', 'waived')
    ) INTO v_payment_settled;

    IF NOT v_payment_settled OR v_app.status IN ('payment_pending', 'payment_failed') THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'PAYMENT_REQUIRED',
        'error', 'Payment Gate Blocked: Application processing fee must be verified or officially waived before screening decisions.'
      );
    END IF;
  END IF;

  IF p_action IN ('reject', 'request_more_info', 'on_hold') AND (p_remarks IS NULL OR trim(p_remarks) = '') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Remarks/instructions are required for this screening decision.');
  END IF;

  IF p_action = 'shortlist' THEN
    v_new_screening := 'shortlisted';
    v_new_status := CASE WHEN v_app.status IN ('submitted', 'payment_successful', 'under_review') THEN 'under_review' ELSE v_app.status END;
  ELSIF p_action = 'on_hold' THEN
    v_new_screening := 'on_hold';
    v_new_status := 'under_review';
  ELSIF p_action = 'reject' THEN
    v_new_screening := 'rejected';
    v_new_status := 'rejected';
  ELSE
    v_new_screening := 'more_info_requested';
    v_new_status := 'under_review';
  END IF;

  UPDATE public.rms_applications
  SET screening_status = v_new_screening,
      screened_by = v_caller_id,
      screened_at = now(),
      screening_remarks = COALESCE(NULLIF(trim(p_remarks), ''), screening_remarks),
      more_info_request_note = CASE WHEN p_action = 'request_more_info' THEN trim(p_remarks) ELSE more_info_request_note END,
      status = v_new_status,
      final_selection_status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE final_selection_status END,
      interview_invitation_status = CASE
        WHEN p_action IN ('reject', 'on_hold') AND interview_invitation_status IN ('queued', 'sent') THEN 'revoked'
        ELSE interview_invitation_status
      END,
      last_status_change_at = now(),
      updated_at = now()
  WHERE id = p_application_id;

  IF p_action IN ('reject', 'on_hold') THEN
    UPDATE public.rms_interview_invitations
    SET status = 'revoked',
        revoked_at = now(),
        revoke_reason = CASE WHEN p_action = 'reject' THEN 'Application not shortlisted' ELSE 'Application placed on hold during screening' END,
        updated_at = now()
    WHERE application_id = p_application_id
      AND status IN ('queued', 'delivered', 'sent', 'retry_scheduled');
  END IF;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
  VALUES (p_application_id, v_caller_id, 'HR', p_action, trim(COALESCE(p_remarks, '')));

  IF v_app.candidate_user_id IS NOT NULL THEN
    IF p_action = 'shortlist' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Shortlisted — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Your application (' || COALESCE(v_app.application_number, '') || ') has been shortlisted. Interview slot booking will unlock once your official booking invitation is issued.',
        'success',
        '/candidate/dashboard'
      );
    ELSIF p_action = 'on_hold' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Update (On Hold) — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Your application (' || COALESCE(v_app.application_number, '') || ') is currently on hold pending further evaluation.',
        'info',
        '/candidate/dashboard'
      );
    ELSIF p_action = 'request_more_info' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Additional Information Requested — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Please review and submit requested details for ' || COALESCE(v_app.application_number, '') || ': ' || trim(p_remarks),
        'warning',
        '/candidate/dashboard#more-info'
      );
    ELSIF p_action = 'reject' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Status Update — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Thank you for applying for ' || COALESCE(v_app.job_title, 'this position') || '. Application ' || COALESCE(v_app.application_number, '') || ' was not shortlisted for the interview stage.',
        'error',
        '/candidate/dashboard'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'screening_status', v_new_screening,
    'status', v_new_status
  );
END;
$$;

-- ── 8. Invitation Schema, Payment Gate, Configurable Validity, Reminders ─────
ALTER TABLE public.rms_interview_invitations
  ADD COLUMN IF NOT EXISTS resend_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_resends integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_resend_at timestamptz,
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS escalated_to_admin_at timestamptz;

ALTER TABLE public.rms_interview_invitations
  DROP CONSTRAINT IF EXISTS rms_interview_invitations_status_check;
ALTER TABLE public.rms_interview_invitations
  ADD CONSTRAINT rms_interview_invitations_status_check
  CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'retry_scheduled', 'accepted_booked', 'expired', 'revoked'));

ALTER TABLE public.rms_notification_queue
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS delivery_status text DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

ALTER TABLE public.rms_notification_queue
  DROP CONSTRAINT IF EXISTS rms_notification_queue_delivery_status_check;
ALTER TABLE public.rms_notification_queue
  ADD CONSTRAINT rms_notification_queue_delivery_status_check
  CHECK (delivery_status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'retry_scheduled', 'expired'));

-- Update rms_send_interview_invitation with Payment Gate & configurable validity
CREATE OR REPLACE FUNCTION public.rms_send_interview_invitation(
  p_application_id uuid,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_invite record;
  v_payment_settled boolean := false;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  SELECT a.*, cp.mobile, cp.full_name, jp.title AS job_title,
         COALESCE(jp.application_fee_amount, 0) AS job_fee,
         COALESCE(jp.invitation_validity_days, 5) AS validity_days
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF v_app.status IN ('draft', 'withdrawn', 'rejected', 'expired') OR v_app.screening_status IN ('rejected', 'on_hold') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot invite a rejected, on-hold, withdrawn, expired, or draft application.');
  END IF;

  IF v_app.job_fee > 0 AND NOT COALESCE(v_app.fee_exempted, false) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.rms_payments p
      WHERE p.application_id = p_application_id
        AND p.payment_type = 'application_fee'
        AND p.status IN ('success', 'waived')
    ) INTO v_payment_settled;
    IF NOT v_payment_settled OR v_app.status IN ('payment_pending', 'payment_failed') THEN
      RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_REQUIRED', 'error', 'Application fee payment must be verified or waived before sending an interview slot booking invitation.');
    END IF;
  END IF;

  IF COALESCE(v_app.effective_workflow_mode, 'hr_screening') = 'hr_screening' AND v_app.screening_status <> 'shortlisted' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Candidate must be Shortlisted before sending an interview slot booking invitation.');
  END IF;

  UPDATE public.rms_interview_invitations
  SET status = 'revoked', revoked_at = now(), revoke_reason = 'Re-invited by HR/Admin', updated_at = now()
  WHERE application_id = p_application_id
    AND status IN ('queued', 'sent', 'delivered', 'read', 'retry_scheduled', 'expired');

  INSERT INTO public.rms_interview_invitations (
    application_id, job_posting_id, candidate_id, invited_by, status, queued_at, delivered_at, expires_at
  ) VALUES (
    p_application_id, v_app.job_posting_id, v_app.candidate_id, v_caller_id, 'queued', now(), NULL, NULL
  )
  RETURNING * INTO v_invite;

  UPDATE public.rms_applications
  SET interview_invitation_status = 'queued',
      interview_invited_at = now(),
      interview_invited_by = v_caller_id,
      interview_invitation_delivered_at = NULL,
      interview_invitation_expires_at = NULL,
      updated_at = now()
  WHERE id = p_application_id;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (
    p_application_id, v_caller_id, 'HR', 'invite_queued',
    COALESCE(NULLIF(trim(p_notes), ''), 'Interview slot booking invitation queued for WhatsApp delivery.'),
    jsonb_build_object('invitation_id', v_invite.id, 'validity_days', v_app.validity_days)
  );

  RETURN jsonb_build_object(
    'success', true,
    'invitation_id', v_invite.id,
    'invite_token', v_invite.invite_token,
    'candidate_name', v_app.full_name,
    'candidate_mobile', v_app.mobile,
    'job_title', v_app.job_title,
    'validity_days', v_app.validity_days,
    'status', 'queued'
  );
END;
$$;

-- Configurable validity in delivery confirmation + idempotent webhook status updates
CREATE OR REPLACE FUNCTION public.rms_confirm_interview_invitation_delivery(
  p_invitation_id uuid,
  p_whatsapp_message_id text DEFAULT NULL::text,
  p_delivered boolean DEFAULT true,
  p_error text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv record;
  v_validity_days integer := 5;
  v_expires timestamptz;
  v_app_info record;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Trusted server delivery context required.');
  END IF;

  SELECT * INTO v_inv FROM public.rms_interview_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation not found.');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked and cannot be confirmed.');
  END IF;

  IF p_delivered AND v_inv.status IN ('delivered', 'read', 'accepted_booked') THEN
    RETURN jsonb_build_object('success', true, 'status', v_inv.status, 'expires_at', v_inv.expires_at, 'idempotent', true);
  END IF;

  SELECT a.application_number, cp.user_id AS candidate_user_id, jp.title AS job_title,
         COALESCE(jp.invitation_validity_days, 5) AS validity_days
  INTO v_app_info
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_inv.application_id;

  v_validity_days := GREATEST(1, LEAST(30, COALESCE(v_app_info.validity_days, 5)));

  IF p_delivered THEN
    v_expires := now() + (v_validity_days * interval '1 day');
    UPDATE public.rms_interview_invitations
    SET status = 'delivered',
        whatsapp_message_id = COALESCE(NULLIF(trim(p_whatsapp_message_id), ''), whatsapp_message_id),
        delivered_at = now(),
        expires_at = v_expires,
        updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'sent',
        interview_invitation_delivered_at = now(),
        interview_invitation_expires_at = v_expires,
        status = CASE WHEN status IN ('submitted', 'payment_successful', 'under_review') THEN 'interview_slot_pending' ELSE status END,
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_delivered',
      'WhatsApp interview slot booking invitation sent; ' || v_validity_days || '-day window active.',
      jsonb_build_object('invitation_id', p_invitation_id, 'expires_at', v_expires, 'validity_days', v_validity_days, 'whatsapp_message_id', p_whatsapp_message_id)
    );

    IF v_app_info.candidate_user_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app_info.candidate_user_id,
        'Interview Slot Booking Invitation — ' || COALESCE(v_app_info.job_title, 'MAHA-AGRI Position'),
        'You are invited to book your interview slot for application ' || COALESCE(v_app_info.application_number, '') || '. Window valid for ' || v_validity_days || ' days.',
        'success',
        '/candidate/interviews'
      );
    END IF;

    RETURN jsonb_build_object('success', true, 'status', 'delivered', 'expires_at', v_expires, 'validity_days', v_validity_days);
  ELSE
    UPDATE public.rms_interview_invitations
    SET status = CASE WHEN retry_count < 3 THEN 'retry_scheduled' ELSE 'failed' END,
        retry_count = retry_count + 1,
        next_retry_at = CASE WHEN retry_count < 3 THEN now() + ((retry_count + 1) * interval '15 minutes') ELSE NULL END,
        delivery_error = p_error,
        updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'not_sent',
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_failed',
      COALESCE(p_error, 'WhatsApp delivery failed.'),
      jsonb_build_object('invitation_id', p_invitation_id)
    );

    RETURN jsonb_build_object('success', false, 'status', 'failed', 'error', COALESCE(p_error, 'Delivery failed'));
  END IF;
END;
$$;

-- Automated Invitation Reminder, Expiry, Auto-Resend & Retry Escalation Engine RPC
CREATE OR REPLACE FUNCTION public.rms_process_invitation_automation(
  p_reminder_hours_before integer DEFAULT 24,
  p_batch_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expired_count integer := 0;
  v_reminded_count integer := 0;
  v_resent_count integer := 0;
  v_escalated_count integer := 0;
  v_inv record;
  v_has_booking boolean;
  v_q record;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'
     AND NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized.');
  END IF;

  -- 1. Approaching-expiry reminders (still valid & unbooked, within p_reminder_hours_before of expiry)
  FOR v_inv IN
    SELECT i.*, a.application_number, a.status AS app_status, a.screening_status,
           a.effective_workflow_mode, cp.mobile, cp.full_name, jp.title AS job_title
    FROM public.rms_interview_invitations i
    JOIN public.rms_applications a ON a.id = i.application_id
    JOIN public.rms_candidate_profiles cp ON cp.id = i.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = i.job_posting_id
    WHERE i.status IN ('delivered', 'sent', 'read')
      AND i.expires_at IS NOT NULL
      AND i.expires_at > now()
      AND i.expires_at <= now() + (p_reminder_hours_before * interval '1 hour')
      AND i.reminder_sent_at IS NULL
      AND COALESCE((to_jsonb(jp)->>'is_trashed')::boolean, false) = false
      AND jp.status = 'published'
    LIMIT p_batch_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.rms_interview_bookings b
      WHERE b.application_id = v_inv.application_id
        AND b.attendance_status IN ('booked', 'present', 'completed')
    ) INTO v_has_booking;

    -- Revalidate candidate eligibility before queuing reminder
    IF v_has_booking OR v_inv.app_status IN ('rejected', 'withdrawn', 'expired', 'interview_scheduled', 'interview_completed', 'selected', 'completed')
       OR v_inv.screening_status IN ('rejected', 'on_hold') THEN
      UPDATE public.rms_interview_invitations
      SET status = CASE WHEN v_has_booking THEN 'accepted_booked' ELSE 'revoked' END,
          updated_at = now()
      WHERE id = v_inv.id;
      CONTINUE;
    END IF;

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_invitations', v_inv.id::text, 'interview_invitation_expiring_reminder', v_inv.mobile, 'interview_invitation',
      jsonb_build_object(
        'candidate_name', v_inv.full_name,
        'job_title', v_inv.job_title,
        'application_number', v_inv.application_number,
        'expires_at', v_inv.expires_at,
        'reminder', true
      ),
      now(),
      'inv_reminder_' || v_inv.id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    UPDATE public.rms_interview_invitations
    SET reminder_sent_at = now(), updated_at = now()
    WHERE id = v_inv.id;

    v_reminded_count := v_reminded_count + 1;
  END LOOP;

  -- 2. Reached expiry: mark expired; auto-queue controlled re-send if resend_count < max_resends & candidate still eligible
  FOR v_inv IN
    SELECT i.*, a.application_number, a.status AS app_status, a.screening_status,
           cp.mobile, cp.full_name, jp.title AS job_title, COALESCE(jp.invitation_validity_days, 5) AS validity_days
    FROM public.rms_interview_invitations i
    JOIN public.rms_applications a ON a.id = i.application_id
    JOIN public.rms_candidate_profiles cp ON cp.id = i.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = i.job_posting_id
    WHERE i.status IN ('delivered', 'sent', 'read')
      AND i.expires_at IS NOT NULL
      AND i.expires_at <= now()
    LIMIT p_batch_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.rms_interview_bookings b
      WHERE b.application_id = v_inv.application_id
        AND b.attendance_status IN ('booked', 'present', 'completed')
    ) INTO v_has_booking;

    IF v_has_booking THEN
      UPDATE public.rms_interview_invitations SET status = 'accepted_booked', accepted_at = now(), updated_at = now() WHERE id = v_inv.id;
      CONTINUE;
    END IF;

    IF v_inv.resend_count < v_inv.max_resends
       AND v_inv.app_status NOT IN ('rejected', 'withdrawn', 'expired', 'draft', 'interview_scheduled', 'interview_completed', 'selected', 'completed')
       AND v_inv.screening_status = 'shortlisted' THEN
      -- Automatic controlled re-send
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_interview_invitations', v_inv.id::text, 'interview_invitation_auto_resend', v_inv.mobile, 'interview_invitation',
        jsonb_build_object(
          'candidate_name', v_inv.full_name,
          'job_title', v_inv.job_title,
          'application_number', v_inv.application_number,
          'resend_number', v_inv.resend_count + 1,
          'expires_at', now() + (v_inv.validity_days * interval '1 day')
        ),
        now(),
        'inv_resend_' || v_inv.id::text || '_' || (v_inv.resend_count + 1)::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;

      UPDATE public.rms_interview_invitations
      SET resend_count = resend_count + 1,
          last_resend_at = now(),
          reminder_sent_at = NULL,
          expires_at = now() + (v_inv.validity_days * interval '1 day'),
          updated_at = now()
      WHERE id = v_inv.id;

      UPDATE public.rms_applications
      SET interview_invitation_expires_at = now() + (v_inv.validity_days * interval '1 day'),
          updated_at = now()
      WHERE id = v_inv.application_id;

      v_resent_count := v_resent_count + 1;
    ELSE
      UPDATE public.rms_interview_invitations SET status = 'expired', updated_at = now() WHERE id = v_inv.id;
      UPDATE public.rms_applications
      SET interview_invitation_status = 'expired', updated_at = now()
      WHERE id = v_inv.application_id AND interview_invitation_status = 'sent';
      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;

  -- 3. Escalate exhausted notification queue retries to Admin
  FOR v_q IN
    SELECT q.*
    FROM public.rms_notification_queue q
    WHERE q.status = 'failed'
      AND q.attempts >= q.max_attempts
      AND q.escalated_at IS NULL
    LIMIT p_batch_limit
    FOR UPDATE OF q SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (user_id, title, body, type, link)
    SELECT p.id,
           'WhatsApp Delivery Retries Exhausted (' || v_q.event_key || ')',
           'Automated delivery to ' || COALESCE(v_q.recipient_mobile, 'candidate') || ' exhausted ' || v_q.max_attempts || ' attempts. Last error: ' || COALESCE(v_q.last_error, 'Unknown'),
           'warning',
           '/admin/rms/applications'
    FROM public.profiles p
    JOIN public.rbac_roles r ON r.id = p.role_id
    WHERE p.is_active = true AND r.key IN ('admin', 'super_admin', 'hr', 'hr_manager');

    UPDATE public.rms_notification_queue SET escalated_at = now() WHERE id = v_q.id;
    v_escalated_count := v_escalated_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'reminded_count', v_reminded_count,
    'auto_resent_count', v_resent_count,
    'expired_count', v_expired_count,
    'escalated_count', v_escalated_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_process_invitation_automation(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_process_invitation_automation(integer, integer) TO authenticated, service_role;

-- ── 9. Rescheduling, Reattempt Counter Separation, Booking Window & No-Show Reconciliation ─
ALTER TABLE public.rms_interview_bookings
  ADD COLUMN IF NOT EXISTS reattempt_reschedule_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS no_show_count integer NOT NULL DEFAULT 0;

-- Ensure rms_no_show_requests schema & emergency columns exist cleanly in tracked migrations
CREATE TABLE IF NOT EXISTS public.rms_no_show_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.rms_interview_bookings(id) ON DELETE CASCADE,
  candidate_profile_id uuid REFERENCES public.rms_candidate_profiles(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.rms_applications(id) ON DELETE CASCADE,
  no_show_at timestamptz DEFAULT now(),
  reason text,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  review_notes text,
  expiry_date date,
  reattempt_booking_id uuid REFERENCES public.rms_interview_bookings(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.rms_no_show_requests
  ADD COLUMN IF NOT EXISTS no_show_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS emergency_exception boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_reason text,
  ADD COLUMN IF NOT EXISTS marked_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS grace_period_verified_at timestamptz;

ALTER TABLE public.rms_no_show_requests
  DROP CONSTRAINT IF EXISTS rms_no_show_requests_status_check;
ALTER TABLE public.rms_no_show_requests
  ADD CONSTRAINT rms_no_show_requests_status_check
  CHECK (status IN ('awaiting_appeal', 'pending', 'approved', 'rejected', 'expired'));

-- Update rms_book_interview_slot to enforce Booking Start/End dates + Reattempt Re-Booking cleanly
CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id text,
  p_slot_id uuid,
  p_candidate_mobile text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id          uuid;
  v_is_staff           boolean := false;
  v_is_hr_or_admin     boolean := false;
  v_app_uuid           uuid;
  v_app                record;
  v_existing_booking   record;
  v_slot_job_id        uuid;
  v_slot_status        text;
  v_slot_capacity      integer;
  v_slot_booked        integer;
  v_slot_date          date;
  v_slot_time          time;
  v_slot_mode          text;
  v_slot_location      text;
  v_slot_round         integer;
  v_allocated_intv_id  uuid;
  v_booking_id         uuid;
  v_payment_status     text;
  v_booking_record     record;
  v_slot_record        record;
  v_submitted_ist      date;
  v_job_interview_stat text;
  v_effective_mode     text;
  v_is_reattempt_book  boolean := false;
  v_reattempt_num      integer := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED', 'error', 'Authentication required for interview slot booking.', 'message', 'Authentication required for interview slot booking.');
  END IF;

  v_is_hr_or_admin :=
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_staff := v_is_hr_or_admin OR public.is_staff();

  IF p_application_id IS NULL OR NOT (p_application_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APPLICATION_ID', 'error', 'Valid application UUID is required.', 'message', 'Valid application UUID is required.');
  END IF;
  v_app_uuid := p_application_id::uuid;

  SELECT a.*, cp.user_id AS candidate_user_id, cp.mobile AS candidate_mobile,
         cp.full_name AS candidate_name, cp.candidate_id AS candidate_code,
         COALESCE(jp.title, 'Position') AS job_title,
         COALESCE(jp.application_fee_amount, 0) AS app_fee_amount,
         jp.vacancy_allocations,
         jp.interview_workflow_mode AS job_workflow_mode,
         jp.interview_booking_start_date,
         jp.interview_booking_end_date
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_app_uuid
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'APP_NOT_FOUND', 'error', 'Application not found.', 'message', 'Application not found.');
  END IF;

  IF NOT v_is_staff AND v_app.candidate_user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Forbidden: You can only book interview slots for your own application.', 'message', 'Forbidden: You can only book interview slots for your own application.');
  END IF;

  IF COALESCE((to_jsonb(v_app)->>'is_trashed')::boolean, false) = true OR v_app.status IN ('draft', 'rejected', 'withdrawn', 'expired', 'no_show') OR v_app.screening_status IN ('rejected', 'on_hold') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APP_STATE', 'error', 'Application is not eligible for interview booking.', 'message', 'Application is not eligible for interview booking.');
  END IF;

  v_job_interview_stat := COALESCE(v_app.vacancy_allocations->>'interview_status', 'active');
  IF NOT v_is_hr_or_admin AND v_job_interview_stat IN ('paused', 'on_hold', 'booking_closed', 'cancelled', 'completed') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INTERVIEWS_PAUSED', 'error', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.', 'message', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.');
  END IF;

  -- Enforce Payment Gate (application_fee settled or officially waived/exempted)
  IF v_app.app_fee_amount > 0 AND NOT COALESCE(v_app.fee_exempted, false) THEN
    SELECT p.status INTO v_payment_status
    FROM public.rms_payments p
    WHERE p.application_id = v_app_uuid
      AND p.payment_type = 'application_fee'
      AND p.status IN ('success', 'waived')
    ORDER BY p.created_at DESC
    LIMIT 1;

    IF v_payment_status IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_REQUIRED', 'error', 'Application fee payment must be confirmed before scheduling an interview.', 'message', 'Application fee payment must be confirmed before scheduling an interview.');
    END IF;
  END IF;

  -- Check if this is an authorized reattempt re-booking vs duplicate active booking
  SELECT id, attendance_status, no_show_reattempt_approved, COALESCE(reattempt_number, 0) AS reattempt_number, round_number
  INTO v_existing_booking
  FROM public.rms_interview_bookings
  WHERE application_id = v_app_uuid
  ORDER BY booked_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_booking.attendance_status = 'booked' THEN
      RETURN jsonb_build_object('success', false, 'code', 'ALREADY_BOOKED', 'error', 'An active interview slot is already booked for this application. Use Reschedule to change.', 'message', 'An active interview slot is already booked for this application. Use Reschedule to change.');
    ELSIF v_existing_booking.attendance_status = 'absent' AND NOT COALESCE(v_existing_booking.no_show_reattempt_approved, false) THEN
      RETURN jsonb_build_object('success', false, 'code', 'REATTEMPT_APPROVAL_REQUIRED', 'error', 'An approved No-Show reattempt is required before booking a new slot.', 'message', 'An approved No-Show reattempt is required before booking a new slot.');
    ELSIF COALESCE(v_existing_booking.no_show_reattempt_approved, false) THEN
      v_is_reattempt_book := true;
      v_reattempt_num := v_existing_booking.reattempt_number + 1;
    END IF;
  END IF;

  v_effective_mode := COALESCE(v_app.effective_workflow_mode, v_app.job_workflow_mode, 'direct_interview');
  IF v_effective_mode = 'hr_screening' AND NOT v_is_hr_or_admin AND NOT v_is_reattempt_book THEN
    IF v_app.screening_status <> 'shortlisted' THEN
      RETURN jsonb_build_object('success', false, 'code', 'SCREENING_REQUIRED', 'error', 'Your application is awaiting HR screening shortlisting before interview booking.', 'message', 'Your application is awaiting HR screening shortlisting before interview booking.');
    END IF;
    IF v_app.interview_invitation_status NOT IN ('sent', 'accepted_booked') THEN
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_REQUIRED', 'error', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.', 'message', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.');
    END IF;
    IF v_app.interview_invitation_status = 'sent'
       AND v_app.interview_invitation_expires_at IS NOT NULL
       AND now() > v_app.interview_invitation_expires_at THEN
      UPDATE public.rms_applications SET interview_invitation_status = 'expired', updated_at = now() WHERE id = v_app_uuid;
      UPDATE public.rms_interview_invitations SET status = 'expired', updated_at = now() WHERE application_id = v_app_uuid AND status IN ('delivered', 'sent', 'read');
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_EXPIRED', 'error', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.', 'message', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.');
    END IF;
  END IF;

  SELECT id, job_posting_id, status, capacity, booked_count,
         slot_date, slot_time, mode, location_or_link, COALESCE(round_number, 1)
  INTO p_slot_id, v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked,
       v_slot_date, v_slot_time, v_slot_mode, v_slot_location, v_slot_round
  FROM public.rms_interview_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_NOT_FOUND', 'error', 'Interview slot not found.', 'message', 'Interview slot not found.');
  END IF;

  IF v_slot_job_id IS NOT NULL AND v_slot_job_id IS DISTINCT FROM v_app.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_JOB_MISMATCH', 'error', 'Selected slot does not match application job position.', 'message', 'Selected slot does not match application job position.');
  END IF;

  IF v_slot_status NOT IN ('open', 'available') THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_CLOSED', 'error', 'Selected slot is no longer open.', 'message', 'Selected slot is no longer open.');
  END IF;

  IF NOT v_is_hr_or_admin THEN
    -- Job-level booking start/end window validation
    IF v_app.interview_booking_start_date IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date < v_app.interview_booking_start_date THEN
      RETURN jsonb_build_object('success', false, 'code', 'BOOKING_NOT_OPEN_YET', 'error', 'Interview slot booking opens on ' || v_app.interview_booking_start_date::text || '.', 'message', 'Interview slot booking opens on ' || v_app.interview_booking_start_date::text || '.');
    END IF;
    IF v_app.interview_booking_end_date IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date > v_app.interview_booking_end_date THEN
      RETURN jsonb_build_object('success', false, 'code', 'BOOKING_WINDOW_CLOSED', 'error', 'Interview slot booking window closed on ' || v_app.interview_booking_end_date::text || '.', 'message', 'Interview slot booking window closed on ' || v_app.interview_booking_end_date::text || '.');
    END IF;

    IF v_app.submitted_at IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'APPLICATION_NOT_SUBMITTED', 'error', 'Application submission timestamp could not be verified.', 'message', 'Application submission timestamp could not be verified.');
    END IF;
    v_submitted_ist := (v_app.submitted_at AT TIME ZONE 'Asia/Kolkata')::date;
    IF v_slot_date <= v_submitted_ist THEN
      RETURN jsonb_build_object('success', false, 'code', 'SAME_DAY_BOOKING_RESTRICTED', 'error', 'Interviews can be booked starting from the next calendar day after application submission (IST).', 'message', 'Interviews can be booked starting from the next calendar day after application submission (IST).');
    END IF;
  END IF;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status = 'booked';

  IF v_slot_booked >= v_slot_capacity THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_FULL', 'error', 'Slot capacity is full. Please choose another slot.', 'message', 'Slot capacity is full. Please choose another slot.');
  END IF;

  v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

  INSERT INTO public.rms_interview_bookings (
    application_id, slot_id, round_number, interviewer_id, google_meet_link,
    attendance_status, is_reattempt, reattempt_number, reattempt_reschedule_count, booked_at
  ) VALUES (
    v_app_uuid, p_slot_id, v_slot_round, v_allocated_intv_id, NULL,
    'booked', v_is_reattempt_book, v_reattempt_num, 0, now()
  )
  ON CONFLICT (application_id, round_number)
  DO UPDATE SET
    slot_id = EXCLUDED.slot_id,
    interviewer_id = EXCLUDED.interviewer_id,
    google_meet_link = NULL,
    attendance_status = 'booked',
    is_reattempt = CASE WHEN v_is_reattempt_book THEN true ELSE public.rms_interview_bookings.is_reattempt END,
    reattempt_number = CASE WHEN v_is_reattempt_book THEN v_reattempt_num ELSE public.rms_interview_bookings.reattempt_number END,
    reattempt_reschedule_count = CASE WHEN v_is_reattempt_book THEN 0 ELSE public.rms_interview_bookings.reattempt_reschedule_count END,
    booked_at = now(),
    updated_at = now()
  RETURNING id INTO v_booking_id;

  IF v_is_reattempt_book THEN
    UPDATE public.rms_no_show_requests
    SET reattempt_booking_id = v_booking_id, updated_at = now()
    WHERE application_id = v_app_uuid AND status = 'approved' AND reattempt_booking_id IS NULL;
  END IF;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status IN ('booked', 'present');

  UPDATE public.rms_interview_slots
  SET booked_count = v_slot_booked,
      status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
  WHERE id = p_slot_id;

  UPDATE public.rms_applications
  SET status = 'interview_scheduled',
      interview_invitation_status = CASE
        WHEN interview_invitation_status IN ('sent', 'queued') THEN 'accepted_booked'
        ELSE interview_invitation_status
      END,
      updated_at = now()
  WHERE id = v_app_uuid;

  UPDATE public.rms_interview_invitations
  SET status = 'accepted_booked', accepted_at = now(), updated_at = now()
  WHERE application_id = v_app_uuid AND status IN ('delivered', 'sent', 'read');

  -- Queue WhatsApp booking confirmation cleanly
  INSERT INTO public.rms_notification_queue (
    entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
  ) VALUES (
    'rms_interview_bookings', v_booking_id::text, 'interview_confirmed', v_app.candidate_mobile, 'interview_schedule',
    jsonb_build_object(
      'candidate_name', v_app.candidate_name,
      'application_number', v_app.application_number,
      'job_title', v_app.job_title,
      'date', v_slot_date,
      'time', v_slot_time,
      'booking_ref', 'INT-' || upper(substr(v_booking_id::text, 1, 8))
    ),
    v_booking_id, now(), 'notif_confirm_' || v_booking_id::text || '_' || extract(epoch FROM now())::bigint::text
  ) ON CONFLICT (idempotency_key) DO NOTHING;

  SELECT * INTO v_booking_record FROM public.rms_interview_bookings WHERE id = v_booking_id;
  SELECT * INTO v_slot_record FROM public.rms_interview_slots WHERE id = p_slot_id;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'slot_id', p_slot_id,
    'round_number', v_slot_round,
    'slot_date', v_slot_date,
    'slot_time', v_slot_time,
    'mode', COALESCE(v_slot_mode, 'online'),
    'is_reattempt', v_is_reattempt_book,
    'google_meet_link', NULL,
    'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
    'booking', CASE WHEN v_is_staff THEN to_jsonb(v_booking_record) ELSE to_jsonb(v_booking_record) - 'interviewer_id' END,
    'slot', CASE WHEN v_is_staff THEN to_jsonb(v_slot_record) ELSE to_jsonb(v_slot_record) - 'interviewer_name' - 'panel_ids' END
  );
END;
$$;

-- Hardened Self-Service Reschedule RPC (Separate Reattempt Counter + 2 Self-Reschedules + 24h Rule)
CREATE OR REPLACE FUNCTION public.rms_request_reschedule(
  p_booking_id uuid,
  p_new_slot_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id          uuid;
  v_is_admin           boolean := false;
  v_booking            record;
  v_application        record;
  v_old_slot           record;
  v_target_slot        record;
  v_current_ts         timestamp without time zone;
  v_old_slot_ts        timestamp without time zone;
  v_target_slot_ts     timestamp without time zone;
  v_remaining_hours    numeric;
  v_is_eligible_swap   boolean := false;
  v_reschedule_cnt     integer;
  v_reattempt_res_cnt  integer;
  v_request_id         uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  v_is_admin := (public.is_admin() OR public.is_hr_or_admin()) AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);

  SELECT id, application_id, slot_id, attendance_status, reschedule_count,
         reattempt_reschedule_count, is_reattempt, no_show_recorded_at
  INTO v_booking
  FROM public.rms_interview_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview booking not found.');
  END IF;

  IF v_booking.attendance_status <> 'booked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active booked interviews can be rescheduled.');
  END IF;

  SELECT a.id, a.candidate_id, a.job_posting_id, cp.user_id, cp.mobile, cp.full_name, jp.title AS job_title
  INTO v_application
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_booking.application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application record not found.');
  END IF;

  IF NOT v_is_admin AND v_application.user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this interview booking.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.rms_reschedule_requests
    WHERE application_id = v_booking.application_id
      AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A reschedule request is already pending Admin review.');
  END IF;

  SELECT id, slot_date, slot_time INTO v_old_slot
  FROM public.rms_interview_slots WHERE id = v_booking.slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Current confirmed interview slot not found.');
  END IF;

  v_current_ts := (now() AT TIME ZONE 'Asia/Kolkata');
  v_old_slot_ts := (v_old_slot.slot_date + v_old_slot.slot_time);
  v_remaining_hours := EXTRACT(EPOCH FROM (v_old_slot_ts - v_current_ts)) / 3600.0;

  v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0);
  v_reattempt_res_cnt := COALESCE(v_booking.reattempt_reschedule_count, 0);

  IF COALESCE(v_booking.is_reattempt, false) THEN
    -- Separate counter for approved No-Show reattempt (1 self-service reschedule allowed, >= 24h)
    v_is_eligible_swap := (v_reattempt_res_cnt < 1) AND (v_remaining_hours >= 24.0);
  ELSE
    -- Standard policy: max 2 self-service reschedules, >= 24h ahead; 3rd requires Admin approval
    v_is_eligible_swap := (v_reschedule_cnt < 2) AND (v_remaining_hours >= 24.0);
  END IF;

  SELECT id, job_posting_id, capacity, booked_count, status, slot_date, slot_time
  INTO v_target_slot
  FROM public.rms_interview_slots
  WHERE id = p_new_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested interview slot not found.');
  END IF;

  IF p_new_slot_id = v_booking.slot_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is already your current interview slot.');
  END IF;

  v_target_slot_ts := (v_target_slot.slot_date + v_target_slot.slot_time);
  IF v_target_slot_ts <= v_current_ts THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot reschedule to a past interview slot.');
  END IF;

  IF v_target_slot.job_posting_id IS NOT NULL AND v_target_slot.job_posting_id != v_application.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Selected slot does not match your applied position.');
  END IF;

  IF v_target_slot.status NOT IN ('open', 'available') OR v_target_slot.booked_count >= v_target_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is full or unavailable.');
  END IF;

  IF v_is_eligible_swap THEN
    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_booking.slot_id;

    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = p_new_slot_id;

    UPDATE public.rms_interview_bookings
    SET slot_id = p_new_slot_id,
        reschedule_count = CASE WHEN COALESCE(is_reattempt, false) THEN reschedule_count ELSE v_reschedule_cnt + 1 END,
        reattempt_reschedule_count = CASE WHEN COALESCE(is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE reattempt_reschedule_count END,
        google_meet_link = NULL,
        attendance_status = 'booked',
        booked_at = now(),
        updated_at = now()
    WHERE id = v_booking.id;

    INSERT INTO public.rms_reschedule_requests (
      application_id, current_booking_id, requested_slot_id, reason, reschedule_number,
      status, admin_remarks, reviewed_by, reviewed_at
    ) VALUES (
      v_booking.application_id, v_booking.id, p_new_slot_id,
      COALESCE(NULLIF(trim(p_reason), ''), 'Candidate Self-Service Reschedule'),
      CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'approved', 'Candidate Self-Service Reschedule', v_caller_id, now()
    )
    RETURNING id INTO v_request_id;

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_booking.id::text, 'interview_rescheduled_confirmed', v_application.mobile, 'interview_rescheduled',
      jsonb_build_object('candidate_name', v_application.full_name, 'job_title', v_application.job_title, 'new_date', v_target_slot.slot_date, 'new_time', v_target_slot.slot_time),
      v_booking.id, now(), 'resched_self_' || v_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', true,
      'requires_approval', false,
      'status', 'approved',
      'reschedule_count', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reschedule_cnt ELSE v_reschedule_cnt + 1 END,
      'reattempt_reschedule_count', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reattempt_res_cnt END,
      'booking_id', v_booking.id,
      'new_slot_id', p_new_slot_id,
      'request_id', v_request_id,
      'message', 'Interview slot successfully rescheduled.'
    );
  ELSE
    IF p_reason IS NULL OR trim(p_reason) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'A mandatory reason is required when Admin approval is needed (within 24 hours or 3rd+ reschedule).');
    END IF;

    INSERT INTO public.rms_reschedule_requests (
      application_id, current_booking_id, requested_slot_id, reason, reschedule_number, status
    ) VALUES (
      v_booking.application_id, v_booking.id, p_new_slot_id, trim(p_reason),
      CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'pending'
    )
    RETURNING id INTO v_request_id;

    -- Queue reschedule request received WhatsApp/portal notice
    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_reschedule_requests', v_request_id::text, 'interview_reschedule_request_received', v_application.mobile, 'interview_rescheduled',
      jsonb_build_object('candidate_name', v_application.full_name, 'job_title', v_application.job_title, 'requested_date', v_target_slot.slot_date, 'requested_time', v_target_slot.slot_time, 'status', 'pending_admin_approval'),
      v_booking.id, now(), 'resched_req_recv_' || v_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', false,
      'requires_approval', true,
      'status', 'pending',
      'is_exceptional', (NOT COALESCE(v_booking.is_reattempt, false) AND v_reschedule_cnt >= 2),
      'reschedule_number', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'request_id', v_request_id,
      'message', CASE
        WHEN COALESCE(v_booking.is_reattempt, false) THEN 'Reattempt reschedule allowance used. Request submitted for Admin approval while existing booking remains active.'
        WHEN v_reschedule_cnt >= 2 THEN '3rd+ reschedule attempt requires Admin approval. Original booking remains active.'
        ELSE 'Reschedule within 24 hours requires Admin approval. Original booking remains active.'
      END
    );
  END IF;
END;
$$;

-- Fix 3rd reschedule threshold (v_reschedule_cnt >= 2) + staff access guard in rms_review_reschedule_request
CREATE OR REPLACE FUNCTION public.rms_review_reschedule_request(
  p_request_id uuid,
  p_action text,
  p_admin_remarks text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id           uuid;
  v_req_status          text;
  v_current_booking_id  uuid;
  v_requested_slot_id   uuid;
  v_old_slot_id         uuid;
  v_app_id              uuid;
  v_reschedule_cnt      int;
  v_reattempt_res_cnt   int;
  v_is_reattempt        boolean := false;
  v_cand_mobile         text;
  v_cand_name           text;
  v_job_title           text;
  v_new_date            date;
  v_new_time            time;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated Super Admin, Admin, or HR role required.');
  END IF;

  SELECT status, application_id, current_booking_id, requested_slot_id
  INTO v_req_status, v_app_id, v_current_booking_id, v_requested_slot_id
  FROM public.rms_reschedule_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reschedule request not found.');
  END IF;

  IF v_req_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request has already been reviewed.');
  END IF;

  IF p_action = 'approved' THEN
    SELECT slot_id, reschedule_count, COALESCE(reattempt_reschedule_count, 0), COALESCE(is_reattempt, false)
    INTO v_old_slot_id, v_reschedule_cnt, v_reattempt_res_cnt, v_is_reattempt
    FROM public.rms_interview_bookings
    WHERE id = v_current_booking_id
    FOR UPDATE;

    IF v_reschedule_cnt >= 2 AND NOT v_is_reattempt THEN
      IF p_admin_remarks IS NULL OR trim(p_admin_remarks) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', '3rd+ reschedule approval requires non-empty Admin justification remarks.');
      END IF;
    END IF;

    PERFORM 1 FROM public.rms_interview_slots WHERE id = v_old_slot_id FOR UPDATE;
    PERFORM 1 FROM public.rms_interview_slots WHERE id = v_requested_slot_id FOR UPDATE;

    IF NOT EXISTS (
      SELECT 1 FROM public.rms_interview_slots
      WHERE id = v_requested_slot_id
        AND status IN ('open', 'available')
        AND booked_count < capacity
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Requested slot is no longer available. Candidate must request another slot.');
    END IF;

    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_old_slot_id;

    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = v_requested_slot_id;

    UPDATE public.rms_interview_bookings
    SET slot_id = v_requested_slot_id,
        reschedule_count = CASE WHEN v_is_reattempt THEN reschedule_count ELSE v_reschedule_cnt + 1 END,
        reattempt_reschedule_count = CASE WHEN v_is_reattempt THEN v_reattempt_res_cnt + 1 ELSE reattempt_reschedule_count END,
        google_meet_link = NULL,
        attendance_status = 'booked',
        booked_at = now(),
        updated_at = now()
    WHERE id = v_current_booking_id;

    UPDATE public.rms_reschedule_requests
    SET status = 'approved',
        admin_remarks = COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Approved by Admin'),
        reviewed_by = v_caller_id,
        reviewed_at = now()
    WHERE id = p_request_id;

    UPDATE public.rms_notification_queue
    SET status = 'cancelled'
    WHERE booking_id = v_current_booking_id AND status = 'pending' AND event_key LIKE 'interview_reminder%';

    SELECT cp.mobile, cp.full_name, jp.title, s.slot_date, s.slot_time
    INTO v_cand_mobile, v_cand_name, v_job_title, v_new_date, v_new_time
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
    JOIN public.rms_interview_slots s ON s.id = v_requested_slot_id
    WHERE a.id = v_app_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (v_app_id, v_caller_id, 'Admin', 'reschedule_approved', COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Approved'), jsonb_build_object('request_id', p_request_id, 'new_slot_id', v_requested_slot_id));

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_current_booking_id::text, 'interview_rescheduled_approved', v_cand_mobile, 'interview_rescheduled',
      jsonb_build_object('candidate_name', v_cand_name, 'job_title', v_job_title, 'new_date', v_new_date, 'new_time', v_new_time, 'admin_remarks', p_admin_remarks),
      v_current_booking_id, 'reschedule_decision_' || p_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object('success', true, 'message', 'Reschedule request approved. Slot atomically reassigned.');
  ELSE
    UPDATE public.rms_reschedule_requests
    SET status = 'rejected',
        admin_remarks = COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Rejected by Admin'),
        reviewed_by = v_caller_id,
        reviewed_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (v_app_id, v_caller_id, 'Admin', 'reschedule_rejected', COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Rejected'), jsonb_build_object('request_id', p_request_id));

    SELECT cp.mobile, cp.full_name, jp.title INTO v_cand_mobile, v_cand_name, v_job_title
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
    WHERE a.id = v_app_id;

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_current_booking_id::text, 'interview_rescheduled_rejected', v_cand_mobile, 'interview_reschedule_rejected',
      jsonb_build_object('candidate_name', v_cand_name, 'job_title', v_job_title, 'admin_remarks', p_admin_remarks),
      v_current_booking_id, 'reschedule_decision_' || p_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object('success', true, 'message', 'Reschedule request rejected. Original booking remains active.');
  END IF;
END;
$$;

-- Admin Direct Reassign RPC (Assign an alternative slot without candidate request)
CREATE OR REPLACE FUNCTION public.rms_admin_reassign_slot(
  p_booking_id uuid,
  p_new_slot_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_booking record;
  v_new_slot record;
  v_app record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reason is required when reassigning a booking.');
  END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Booking not found.'); END IF;

  SELECT * INTO v_new_slot FROM public.rms_interview_slots WHERE id = p_new_slot_id FOR UPDATE;
  IF NOT FOUND OR v_new_slot.status NOT IN ('open', 'available') OR v_new_slot.booked_count >= v_new_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target slot is not available.');
  END IF;

  UPDATE public.rms_interview_slots
  SET booked_count = GREATEST(0, booked_count - 1),
      status = CASE WHEN status = 'full' THEN 'open' ELSE status END
  WHERE id = v_booking.slot_id;

  UPDATE public.rms_interview_slots
  SET booked_count = booked_count + 1,
      status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
  WHERE id = p_new_slot_id;

  UPDATE public.rms_interview_bookings
  SET slot_id = p_new_slot_id,
      google_meet_link = NULL,
      attendance_status = 'booked',
      booked_at = now(),
      updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.rms_reschedule_requests (
    application_id, current_booking_id, requested_slot_id, reason, reschedule_number, status, admin_remarks, reviewed_by, reviewed_at
  ) VALUES (
    v_booking.application_id, p_booking_id, p_new_slot_id, trim(p_reason), COALESCE(v_booking.reschedule_count, 0), 'approved', 'Admin Direct Slot Reassignment: ' || trim(p_reason), v_caller_id, now()
  );

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (v_booking.application_id, v_caller_id, 'Admin', 'reschedule_admin_reassigned', trim(p_reason), jsonb_build_object('old_slot_id', v_booking.slot_id, 'new_slot_id', p_new_slot_id));

  SELECT cp.mobile, cp.full_name, jp.title AS job_title
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_booking.application_id;

  INSERT INTO public.rms_notification_queue (
    entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, idempotency_key
  ) VALUES (
    'rms_interview_bookings', p_booking_id::text, 'interview_rescheduled_approved', v_app.mobile, 'interview_rescheduled',
    jsonb_build_object('candidate_name', v_app.full_name, 'job_title', v_app.job_title, 'new_date', v_new_slot.slot_date, 'new_time', v_new_slot.slot_time, 'admin_remarks', trim(p_reason)),
    p_booking_id, 'admin_reassign_' || p_booking_id::text || '_' || extract(epoch FROM now())::bigint::text
  ) ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN jsonb_build_object('success', true, 'message', 'Booking reassigned cleanly without charging candidate reschedule count.');
END;
$$;

REVOKE ALL ON FUNCTION public.rms_admin_reassign_slot(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_admin_reassign_slot(uuid, uuid, text) TO authenticated, service_role;

-- Hardened No-Show Marking (Server-Side 10-Min Grace Period + Separate No-Show Counter)
CREATE OR REPLACE FUNCTION public.rms_mark_no_show(
  p_booking_id uuid,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_booking record;
  v_slot record;
  v_slot_ts timestamp without time zone;
  v_now_ist timestamp without time zone;
  v_no_show_req_id uuid;
  v_expiry date;
  v_new_ns_count integer;
  v_app_info record;
BEGIN
  v_caller_id := auth.uid();
  IF NOT (public.is_staff() AND COALESCE(public.check_staff_access_permitted(v_caller_id), false))
     AND current_user <> 'postgres' AND session_user <> 'postgres' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated Staff or Admin role required.');
  END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking not found.');
  END IF;

  SELECT * INTO v_slot FROM public.rms_interview_slots WHERE id = v_booking.slot_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Slot record not found.');
  END IF;

  v_now_ist := (now() AT TIME ZONE 'Asia/Kolkata');
  v_slot_ts := (v_slot.slot_date + v_slot.slot_time);

  -- Enforce 10-minute grace period after scheduled interview start time (Asia/Kolkata)
  IF v_now_ist < (v_slot_ts + interval '10 minutes') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'GRACE_PERIOD_ACTIVE',
      'error', 'Cannot mark No-Show before the 10-minute post-schedule grace period expires (' || to_char(v_slot_ts + interval '10 minutes', 'DD Mon YYYY HH12:MI AM') || ' IST).'
    );
  END IF;

  v_new_ns_count := COALESCE(v_booking.no_show_count, 0) + 1;
  v_expiry := ((v_slot.slot_date)::date + INTERVAL '15 days')::date;

  UPDATE public.rms_interview_bookings
  SET attendance_status = 'absent',
      no_show_recorded_at = now(),
      no_show_count = v_new_ns_count,
      expiry_date = v_expiry,
      updated_at = now()
  WHERE id = p_booking_id;

  UPDATE public.rms_interview_slots
  SET booked_count = GREATEST(0, booked_count - 1),
      status = CASE WHEN status = 'full' THEN 'open' ELSE status END
  WHERE id = v_booking.slot_id;

  SELECT candidate_id INTO v_app_info FROM public.rms_applications WHERE id = v_booking.application_id;

  INSERT INTO public.rms_no_show_requests (
    booking_id, candidate_profile_id, application_id, no_show_number, marked_by, grace_period_verified_at,
    no_show_at, reason, status, expiry_date, created_at, updated_at
  ) VALUES (
    p_booking_id, v_app_info.candidate_id, v_booking.application_id, v_new_ns_count, v_caller_id, now(),
    now(), p_notes, 'awaiting_appeal', v_expiry, now(), now()
  )
  RETURNING id INTO v_no_show_req_id;

  UPDATE public.rms_applications
  SET status = 'no_show',
      updated_at = now()
  WHERE id = v_booking.application_id;

  RETURN jsonb_build_object(
    'success', true,
    'no_show_request_id', v_no_show_req_id,
    'no_show_count', v_new_ns_count,
    'expiry_date', v_expiry,
    'message', 'Candidate confirmed No-Show after 10-minute grace period. 15-calendar-day reattempt appeal window started.'
  );
END;
$$;

-- Hardened Candidate No-Show Appeal Submission (Ownership + 15-day Window + Emergency flag)
CREATE OR REPLACE FUNCTION public.rms_submit_no_show_reattempt_request(
  p_booking_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_booking record;
  v_app record;
  v_existing record;
  v_req_id uuid;
  v_today_ist date;
  v_ns_num integer;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please explain the reason for missing your scheduled interview.');
  END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking not found.');
  END IF;

  SELECT a.id, a.candidate_id, cp.user_id INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE a.id = v_booking.application_id;

  IF NOT (public.is_admin() OR public.is_hr_or_admin()) AND v_app.user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this interview booking.');
  END IF;

  v_today_ist := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_ns_num := GREATEST(1, COALESCE(v_booking.no_show_count, 1));

  SELECT * INTO v_existing
  FROM public.rms_no_show_requests
  WHERE booking_id = p_booking_id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status IN ('approved', 'rejected', 'expired') THEN
      RETURN jsonb_build_object('success', false, 'error', 'A final committee decision (' || v_existing.status || ') has already been recorded for this no-show.');
    END IF;
    IF v_existing.expiry_date IS NOT NULL AND v_today_ist > v_existing.expiry_date THEN
      UPDATE public.rms_no_show_requests SET status = 'expired', updated_at = now() WHERE id = v_existing.id;
      UPDATE public.rms_applications SET status = 'expired', updated_at = now() WHERE id = v_booking.application_id;
      RETURN jsonb_build_object('success', false, 'error', 'The 15-calendar-day reattempt appeal window has expired.');
    END IF;

    UPDATE public.rms_no_show_requests
    SET reason = trim(p_reason),
        no_show_number = v_ns_num,
        status = 'pending',
        updated_at = now()
    WHERE id = v_existing.id;

    RETURN jsonb_build_object(
      'success', true,
      'request_id', v_existing.id,
      'no_show_number', v_ns_num,
      'message', CASE WHEN v_ns_num >= 2 THEN 'Second No-Show Emergency Exception appeal submitted for Super Admin review.' ELSE 'No-show reattempt appeal submitted for HR/Admin review.' END
    );
  ELSE
    INSERT INTO public.rms_no_show_requests (
      booking_id, candidate_profile_id, application_id, no_show_number,
      no_show_at, reason, status, expiry_date, created_at, updated_at
    ) VALUES (
      p_booking_id, v_app.candidate_id, v_booking.application_id, v_ns_num,
      now(), trim(p_reason), 'pending', v_today_ist + 15, now(), now()
    )
    RETURNING id INTO v_req_id;

    RETURN jsonb_build_object(
      'success', true,
      'request_id', v_req_id,
      'no_show_number', v_ns_num,
      'message', 'No-show reattempt appeal submitted for Committee review.'
    );
  END IF;
END;
$$;

-- Drop 2-arg old version cleanly or replace with 4-arg default-capable version
DROP FUNCTION IF EXISTS public.rms_review_no_show_request(uuid, text, text);
CREATE OR REPLACE FUNCTION public.rms_review_no_show_request(
  p_request_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text,
  p_emergency_exception boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_req record;
  v_booking record;
  v_is_super boolean := false;
  v_is_hr_admin boolean := false;
  v_ns_num integer := 1;
BEGIN
  v_caller_id := auth.uid();
  v_is_super := public.is_super_admin() AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_hr_admin := (public.is_admin() OR public.is_hr_or_admin()) AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);

  IF NOT v_is_hr_admin AND current_user <> 'postgres' AND session_user <> 'postgres' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  SELECT * INTO v_req FROM public.rms_no_show_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'No-show request not found.'); END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = v_req.booking_id FOR UPDATE;
  v_ns_num := GREATEST(COALESCE(v_req.no_show_number, 1), COALESCE(v_booking.no_show_count, 1));

  -- Second No-Show OR Emergency Exception STRICTLY requires Super Admin!
  IF p_action = 'approve' AND (v_ns_num >= 2 OR COALESCE(p_emergency_exception, false) = true) THEN
    IF NOT v_is_super THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'SUPER_ADMIN_REQUIRED',
        'error', '2nd No-Show or Emergency Exception approval is restricted exclusively to Super Admin.'
      );
    END IF;
    IF p_remarks IS NULL OR trim(p_remarks) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Detailed Super Admin emergency justification remarks are mandatory.');
    END IF;
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.rms_no_show_requests
    SET status = 'approved',
        emergency_exception = COALESCE(p_emergency_exception, v_ns_num >= 2),
        emergency_reason = CASE WHEN v_ns_num >= 2 OR p_emergency_exception THEN trim(p_remarks) ELSE emergency_reason END,
        reviewed_by = v_caller_id,
        reviewed_at = now(),
        review_notes = COALESCE(NULLIF(trim(p_remarks), ''), 'Reattempt approved'),
        updated_at = now()
    WHERE id = p_request_id;

    UPDATE public.rms_interview_bookings
    SET no_show_reattempt_approved = true,
        no_show_approved_by = v_caller_id,
        no_show_approved_at = now(),
        attendance_status = 'rescheduled',
        updated_at = now()
    WHERE id = v_req.booking_id;

    -- Transition application to interview_slot_pending so candidate books a LIVE replacement slot (1 reattempt)
    UPDATE public.rms_applications
    SET status = 'interview_slot_pending',
        updated_at = now()
    WHERE id = v_req.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_req.application_id, v_caller_id, CASE WHEN v_is_super THEN 'Super Admin' ELSE 'HR/Admin' END,
      CASE WHEN v_ns_num >= 2 OR p_emergency_exception THEN 'emergency_exception' ELSE 'reattempt_approved' END,
      COALESCE(NULLIF(trim(p_remarks), ''), 'Reattempt approved'),
      jsonb_build_object('request_id', p_request_id, 'no_show_number', v_ns_num)
    );

    RETURN jsonb_build_object(
      'success', true,
      'status', 'approved',
      'no_show_number', v_ns_num,
      'emergency_exception', (v_ns_num >= 2 OR COALESCE(p_emergency_exception, false)),
      'message', 'Reattempt approved. Candidate can now select one available LIVE interview slot.'
    );
  ELSIF p_action = 'reject' THEN
    UPDATE public.rms_no_show_requests
    SET status = 'rejected',
        reviewed_by = v_caller_id,
        reviewed_at = now(),
        review_notes = COALESCE(NULLIF(trim(p_remarks), ''), 'Appeal rejected by Committee'),
        updated_at = now()
    WHERE id = p_request_id;

    UPDATE public.rms_applications
    SET status = 'rejected',
        updated_at = now()
    WHERE id = v_req.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_req.application_id, v_caller_id, 'HR/Admin', 'reattempt_rejected',
      COALESCE(NULLIF(trim(p_remarks), ''), 'Appeal rejected'),
      jsonb_build_object('request_id', p_request_id, 'no_show_number', v_ns_num)
    );

    RETURN jsonb_build_object(
      'success', true,
      'status', 'rejected',
      'message', 'Candidate reattempt appeal rejected.'
    );
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Invalid action. Must be approve or reject.');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) TO authenticated, service_role;

COMMIT;
