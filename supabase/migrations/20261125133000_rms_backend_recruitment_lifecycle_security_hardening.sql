-- ============================================================================
-- MAHA-AGRI RMS: Authoritative Backend Recruitment Lifecycle Security Hardening
-- Migration: 20261125133000_rms_backend_recruitment_lifecycle_security_hardening.sql
-- 
-- Addresses 4 Critical Security Gaps:
--   GAP 1: Document Upload Enforcement (final_selection_status = 'selected')
--   GAP 2: Training Access Enforcement (Provisional signed + Onboarding fee paid)
--   GAP 3: Final Joining Letter Issuance (Mandatory training completion)
--   GAP 4: Application-Level Isolation (Binding candidate_id, application_id, user_id)
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 1: GAP 1 & GAP 4 — Document Upload & Mutation Enforcement
-- ─────────────────────────────────────────────────────────────────────────────

-- 1.1 Trigger Function: trg_enforce_rms_candidate_document_eligibility
-- Guarantees that documents can only be inserted or updated if:
--   a) The user is HR/Admin (is_hr_or_admin()), OR
--   b) The candidate owns the application (application belongs to auth.uid()), AND
--   c) The application has authoritative final_selection_status = 'selected'
CREATE OR REPLACE FUNCTION public.trg_enforce_rms_candidate_document_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app_status text;
  v_selection_status text;
  v_app_candidate_id uuid;
  v_profile_user_id uuid;
BEGIN
  -- If operation is performed by HR / Admin staff, allow without candidate restriction
  IF public.is_hr_or_admin() THEN
    RETURN NEW;
  END IF;

  -- Ensure caller is authenticated
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required for document upload.'
      USING ERRCODE = '42501';
  END IF;

  -- Retrieve and verify application ownership and status
  SELECT a.candidate_id, a.status, a.final_selection_status, cp.user_id
  INTO v_app_candidate_id, v_app_status, v_selection_status, v_profile_user_id
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE a.id = NEW.application_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target application % does not exist.', NEW.application_id
      USING ERRCODE = 'P0002';
  END IF;

  -- Enforce candidate ownership and prevent cross-candidate or cross-application mismatch
  IF v_profile_user_id != auth.uid() OR NEW.candidate_id != v_app_candidate_id THEN
    RAISE EXCEPTION 'Unauthorized: Document application_id does not belong to authenticated candidate.'
      USING ERRCODE = '42501';
  END IF;

  -- Application status check
  IF v_app_status IN ('draft', 'withdrawn', 'rejected') THEN
    RAISE EXCEPTION 'Document upload rejected: Application % is %.', NEW.application_id, v_app_status
      USING ERRCODE = 'P0001';
  END IF;

  -- Strict Sequential Workflow Check: final_selection_status must be 'selected'
  IF v_selection_status IS NULL OR v_selection_status != 'selected' THEN
    RAISE EXCEPTION 'Document upload rejected: Interview selection (final_selection_status = selected) is required before uploading documents for application % (current selection status: %).',
      NEW.application_id, COALESCE(v_selection_status, 'pending')
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

-- 1.2 Attach trigger to rms_candidate_documents
DROP TRIGGER IF EXISTS trg_rms_candidate_doc_eligibility ON public.rms_candidate_documents;
CREATE TRIGGER trg_rms_candidate_doc_eligibility
  BEFORE INSERT OR UPDATE ON public.rms_candidate_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_rms_candidate_document_eligibility();

-- 1.3 Harden RLS Policies on rms_candidate_documents
DROP POLICY IF EXISTS "rms_docs_insert_own" ON public.rms_candidate_documents;
CREATE POLICY "rms_docs_insert_own" ON public.rms_candidate_documents
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_hr_or_admin()
    OR (
      candidate_id IN (SELECT id FROM public.rms_candidate_profiles WHERE user_id = auth.uid())
      AND application_id IN (
        SELECT a.id FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        WHERE cp.user_id = auth.uid()
          AND a.final_selection_status = 'selected'
          AND a.status NOT IN ('draft', 'withdrawn', 'rejected')
      )
    )
  );

DROP POLICY IF EXISTS "rms_docs_update_own" ON public.rms_candidate_documents;
CREATE POLICY "rms_docs_update_own" ON public.rms_candidate_documents
  FOR UPDATE TO authenticated
  USING (
    public.is_hr_or_admin()
    OR (
      candidate_id IN (SELECT id FROM public.rms_candidate_profiles WHERE user_id = auth.uid())
      AND application_id IN (
        SELECT a.id FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        WHERE cp.user_id = auth.uid()
          AND a.final_selection_status = 'selected'
          AND a.status NOT IN ('draft', 'withdrawn', 'rejected')
      )
    )
  )
  WITH CHECK (
    public.is_hr_or_admin()
    OR (
      candidate_id IN (SELECT id FROM public.rms_candidate_profiles WHERE user_id = auth.uid())
      AND application_id IN (
        SELECT a.id FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        WHERE cp.user_id = auth.uid()
          AND a.final_selection_status = 'selected'
          AND a.status NOT IN ('draft', 'withdrawn', 'rejected')
      )
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 2: GAP 2 & GAP 4 — Training Allocation Access Enforcement
-- ─────────────────────────────────────────────────────────────────────────────

-- 2.1 Harden RLS Policy on rms_training_allocations
-- Candidate can read their allocation ONLY if:
--   a) Candidate owns the application, AND
--   b) Provisional letter is signed, AND
--   c) Onboarding payment is completed/waived (or not applicable)
DROP POLICY IF EXISTS "rms_training_alloc_select_own" ON public.rms_training_allocations;
CREATE POLICY "rms_training_alloc_select_own" ON public.rms_training_allocations
  FOR SELECT TO authenticated
  USING (
    public.is_hr_or_admin()
    OR (
      application_id IN (
        SELECT a.id FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        JOIN public.rms_appointment_letters al ON al.application_id = a.id
        WHERE cp.user_id = auth.uid()
          AND al.letter_type = 'provisional'
          AND al.signature_status = 'signed'
          AND (
            al.onboarding_payment_status IN ('completed', 'waived', 'not_applicable')
            OR EXISTS (
              SELECT 1 FROM public.rms_payments p
              WHERE p.application_id = a.id
                AND p.payment_type = 'onboarding_fee'
                AND p.status IN ('success', 'waived')
            )
          )
      )
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 3: GAP 3 — Final Joining Letter Issuance (Mandatory Training Completion)
-- ─────────────────────────────────────────────────────────────────────────────

-- 3.1 Hardened RPC: rms_issue_final_appointment_letter
-- Checks:
--   1. HR/Admin authorization
--   2. Provisional letter signed
--   3. Onboarding fee payment completed/waived
--   4. Training allocation exists AND completion_status = 'completed'
CREATE OR REPLACE FUNCTION public.rms_issue_final_appointment_letter(
  p_application_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_letter_id         uuid;
  v_letter_number     text;
  v_signature_status  text;
  v_payment_id        uuid;
  v_training_status   text;
  v_batch_code        text;
BEGIN
  -- 1. Check HR / Admin permissions
  IF NOT public.is_hr_or_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. HR or Admin role required.');
  END IF;

  -- 2. Find and lock provisional appointment letter
  SELECT id, letter_number, signature_status
  INTO v_letter_id, v_letter_number, v_signature_status
  FROM public.rms_appointment_letters
  WHERE application_id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Provisional appointment letter not found for this application.');
  END IF;

  IF v_signature_status != 'signed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Provisional appointment letter must be digitally signed before issuing final letter.');
  END IF;

  -- 3. Verify Onboarding Fee Payment
  SELECT id INTO v_payment_id
  FROM public.rms_payments
  WHERE application_id = p_application_id
    AND payment_type = 'onboarding_fee'
    AND status IN ('success', 'waived')
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_payment_id IS NULL THEN
    -- Check if letter itself marks it as completed or waived
    IF NOT EXISTS (
      SELECT 1 FROM public.rms_appointment_letters
      WHERE id = v_letter_id AND onboarding_payment_status IN ('completed', 'waived')
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Onboarding fee payment has not been completed or verified.');
    END IF;
  END IF;

  -- 4. Mandatory Training Completion Verification
  SELECT ta.completion_status, tb.batch_code
  INTO v_training_status, v_batch_code
  FROM public.rms_training_allocations ta
  LEFT JOIN public.rms_training_batches tb ON tb.id = ta.training_batch_id
  WHERE ta.application_id = p_application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot issue final joining letter: No training allocation record found for this application. Candidate must be assigned to training first.');
  END IF;

  IF v_training_status IS NULL OR v_training_status != 'completed' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cannot issue final joining letter: Training is not completed (current status: ' || COALESCE(v_training_status, 'none') || '). Candidate must complete training before receiving final joining letter.'
    );
  END IF;

  -- 5. Update letter to final appointment letter
  UPDATE public.rms_appointment_letters
  SET letter_type = 'final',
      onboarding_payment_status = 'completed',
      onboarding_payment_id = COALESCE(v_payment_id, onboarding_payment_id),
      downloaded_at = now()
  WHERE id = v_letter_id;

  -- 6. Transition application status to completed
  UPDATE public.rms_applications
  SET status = 'completed'
  WHERE id = p_application_id;

  RETURN jsonb_build_object(
    'success', true,
    'letter_id', v_letter_id,
    'letter_number', v_letter_number,
    'batch_code', v_batch_code,
    'message', 'Official Final Appointment Letter issued successfully after verified training completion.'
  );
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 4: Grants
-- ─────────────────────────────────────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.rms_issue_final_appointment_letter(uuid) TO authenticated;
