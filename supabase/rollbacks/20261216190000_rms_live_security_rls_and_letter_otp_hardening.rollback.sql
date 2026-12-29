-- ============================================================================
-- Rollback SQL for 20261216190000_rms_live_security_rls_and_letter_otp_hardening.sql
-- Purpose: Safe partial operational rollback if an authenticated staff or
--          interviewer workflow experiences unexpected policy restriction.
--
-- SECURITY INVARIANT (NON-NEGOTIABLE):
--   1. NEVER drop or weaken the 5-argument HMAC-SHA256 appointment letter
--      signing RPC `rms_sign_provisional_appointment_letter(uuid,text,text,text,uuid)`.
--   2. NEVER recreate or restore the insecure 4-argument OTP-bypass overload.
--   3. NEVER drop `rms_issue_letter_signing_otp`, `rms_letter_signing_otp_challenges`,
--      or `rms_internal_security_secrets`.
--   4. NEVER restore `{anon}` `USING (true)` policies or `current_user = 'postgres'`
--      SECURITY DEFINER bypasses.
--   5. Staging ONLY (vlpschmvotaunsxcunnn).
-- ============================================================================

DO $$
DECLARE
  v_ref text;
BEGIN
  SELECT value INTO v_ref
  FROM public.rms_system_config
  WHERE key = 'active_project_ref';

  IF v_ref IS DISTINCT FROM 'vlpschmvotaunsxcunnn' THEN
    RAISE EXCEPTION 'ROLLBACK SAFETY ABORT: target (%) is not Staging (vlpschmvotaunsxcunnn).', COALESCE(v_ref, '<NULL>');
  END IF;
END $$;

-- Verify critical OTP security controls remain intact during/after rollback
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'rms_sign_provisional_appointment_letter'
      AND pg_get_function_identity_arguments(p.oid) = 'p_letter_id uuid, p_legal_name text, p_signature_data text, p_otp_code text'
  ) THEN
    RAISE EXCEPTION 'SECURITY VIOLATION: 4-argument OTP-bypass signing RPC exists.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'rms_sign_provisional_appointment_letter'
      AND pg_get_function_identity_arguments(p.oid) = 'p_letter_id uuid, p_legal_name text, p_signature_data text, p_otp_code text, p_challenge_id uuid'
  ) THEN
    RAISE EXCEPTION 'SECURITY VIOLATION: 5-argument HMAC-verified signing RPC missing.';
  END IF;

  IF to_regclass('public.rms_letter_signing_otp_challenges') IS NULL
     OR to_regclass('public.rms_internal_security_secrets') IS NULL THEN
    RAISE EXCEPTION 'SECURITY VIOLATION: OTP challenge or HMAC key storage table missing.';
  END IF;
END $$;

-- Partial operational relaxation ONLY for authenticated staff/interviewer
-- evaluation & template reads (strictly excluding anon and cross-candidate PII).
DROP POLICY IF EXISTS rms_eval_criteria_scoped_select ON public.rms_evaluation_criteria;
CREATE POLICY rms_eval_criteria_scoped_select
  ON public.rms_evaluation_criteria
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

DROP POLICY IF EXISTS rms_eval_templates_scoped_select ON public.rms_evaluation_templates;
CREATE POLICY rms_eval_templates_scoped_select
  ON public.rms_evaluation_templates
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

-- Restore operational read of non-PII appointment templates / signatures for authenticated
-- callers only if an HR screen requires it temporarily (never anon, never letters write)
DROP POLICY IF EXISTS rms_templates_scoped_select ON public.rms_appointment_templates;
CREATE POLICY rms_templates_scoped_select
  ON public.rms_appointment_templates
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR is_active = true);

-- Record rollback intent without deleting migration audit history unless explicitly requested
-- Note: rm_apt_letters_update_own, anon table grants, current_user bypasses, and
--       4-arg OTP bypass are permanently retired and CANNOT be restored by rollback.
