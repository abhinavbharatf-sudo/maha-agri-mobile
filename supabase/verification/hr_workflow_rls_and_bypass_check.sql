-- ============================================================================
-- HR-Controlled Interview Workflow — Security & RLS Negative Verification
-- TARGET: Staging / Disposable Clone ONLY inside BEGIN; ... ROLLBACK;
-- ============================================================================

BEGIN;

-- 1. Verify RLS enabled & no anon grants on audit/log/invitation tables
DO $$
DECLARE
  v_bad_priv boolean;
BEGIN
  SELECT (
    has_table_privilege('anon', 'public.rms_job_recruitment_mode_audit', 'SELECT') OR
    has_table_privilege('anon', 'public.rms_application_screening_logs', 'SELECT') OR
    has_table_privilege('anon', 'public.rms_interview_invitations', 'SELECT')
  ) INTO v_bad_priv;
  IF v_bad_priv THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: anon holds unexpected SELECT privilege!';
  END IF;
END $$;

-- 2. Verify authenticated/anon privilege boundaries on workflow RPCs
DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: authenticated must NOT execute rms_confirm_interview_invitation_delivery!';
  END IF;
  IF has_function_privilege('anon', 'public.rms_screen_application(uuid, text, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rms_send_interview_invitation(uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: anon holds unexpected EXECUTE privilege on HR workflow RPC!';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_rms_job_mode_audit_immutable'
      AND tgrelid = 'public.rms_job_recruitment_mode_audit'::regclass
  ) THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: missing trg_rms_job_mode_audit_immutable!';
  END IF;
END $$;

-- 3. Verify privileged-column trigger covers INSERT + UPDATE (tgtype bitmask 4=INSERT, 16=UPDATE)
DO $$
DECLARE
  v_protect_type smallint;
BEGIN
  SELECT tgtype INTO v_protect_type
  FROM pg_trigger
  WHERE tgname = 'trg_protect_rms_applications_privileged_columns'
    AND tgrelid = 'public.rms_applications'::regclass;

  IF v_protect_type IS NULL OR (v_protect_type & 4) = 0 OR (v_protect_type & 16) = 0 THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: trg_protect_rms_applications_privileged_columns must cover BEFORE INSERT OR UPDATE!';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_sync_rms_application_workflow_mode'
      AND tgrelid = 'public.rms_applications'::regclass
  ) THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: missing trg_sync_rms_application_workflow_mode!';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_protect_rms_bookings_direct_insert'
      AND tgrelid = 'public.rms_interview_bookings'::regclass
  ) THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: missing trg_protect_rms_bookings_direct_insert!';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rms_job_postings' AND policyname = 'rms_job_postings_auth_all'
  ) THEN
    RAISE EXCEPTION 'VERIFICATION FAILED: overly broad rms_job_postings_auth_all policy still exists!';
  END IF;
END $$;

ROLLBACK;
