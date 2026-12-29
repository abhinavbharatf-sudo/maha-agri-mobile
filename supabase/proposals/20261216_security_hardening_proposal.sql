-- ============================================================================
-- MAHA-AGRI — SECURITY SQL HARDENING PROPOSALS (REVIEW ONLY — DO NOT EXECUTE)
-- Prepared on: 2026-12-16
-- Target Environment (when explicitly approved): Staging (vlpschmvotaunsxcunnn)
-- DO NOT execute automatically; run Phase 0 live-catalog checks first.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PHASE 0: READ-ONLY LIVE CATALOG VERIFICATION QUERIES
-- Run these first on Staging to verify current effective schema before changes.
-- ----------------------------------------------------------------------------

-- 0.1 Check RLS status on public maha_* and rms_* tables
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND (c.relname LIKE 'maha_%' OR c.relname LIKE 'rms_%' OR c.relname = 'whatsapp_message_logs')
ORDER BY c.relname;

-- 0.2 Check permissive policies (USING true / WITH CHECK true)
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (tablename LIKE 'rms_%' OR tablename LIKE 'maha_%' OR tablename = 'whatsapp_message_logs')
ORDER BY tablename, policyname;

-- 0.3 Check SECURITY DEFINER functions, search_path, and anon EXECUTE grants
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS function_config,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (p.proname LIKE 'rms_%' OR p.proname LIKE 'whatsapp_%')
ORDER BY p.proname;

-- ----------------------------------------------------------------------------
-- PROPOSAL 1: Restrict Public / Anon RPC Exposure
-- Verify whether frontend candidate application recovery still calls
-- rms_resolve_candidate_application before revoking anon.
-- ----------------------------------------------------------------------------
/*
REVOKE EXECUTE ON FUNCTION public.rms_resolve_candidate_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_application(uuid, text) TO authenticated, service_role;

-- Confirm 3-arg legacy Aadhaar duplicate RPC (if still present alongside hardened wrapper) is revoked:
REVOKE EXECUTE ON FUNCTION public.rms_check_aadhaar_duplicate(text, text, uuid) FROM PUBLIC, anon;
*/

-- ----------------------------------------------------------------------------
-- PROPOSAL 2: Enforce Server-Side OTP Verification in rms_sign_provisional_appointment_letter
-- Defect in 20261107120000_interview_management_selection_onboarding.sql:941:
-- p_otp_code parameter is accepted but never validated before setting otp_verified_at = now().
-- Prerequisite: Confirm live Staging has letter-signing OTP challenge table / rms_issue_letter_signing_otp RPC.
-- ----------------------------------------------------------------------------
/*
-- Draft pattern (verify challenge table column names in live Staging pg_catalog before applying):
CREATE OR REPLACE FUNCTION public.rms_sign_provisional_appointment_letter(
  p_letter_id      uuid,
  p_legal_name     text,
  p_signature_data text,
  p_otp_code       text,
  p_challenge_id   uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_otp text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  v_clean_otp := regexp_replace(COALESCE(p_otp_code, ''), '\D', '', 'g');
  IF length(v_clean_otp) != 6 OR p_challenge_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Valid 6-digit OTP challenge is required before signing.');
  END IF;

  -- Verify unused, unexpired challenge belonging to p_letter_id & auth.uid() matching sha256(v_clean_otp)
  -- and mark challenge consumed before updating rms_appointment_letters.signature_status = 'signed'.
  RAISE EXCEPTION 'Complete table-binding verification against Staging challenge table before executing.';
END;
$$;
*/

-- ----------------------------------------------------------------------------
-- PROPOSAL 3: Tighten Permissive RLS Policies on RMS Notification Tables
-- Source defect: supabase/migrations/20260711150845_0009_rms_notifications.sql
-- grants USING(true)/WITH CHECK(true) to authenticated on templates, queue, delivery logs.
-- Prerequisite: Confirm worker uses service_role and UI admin helper function name.
-- ----------------------------------------------------------------------------
/*
DROP POLICY IF EXISTS "rms_notif_templates_write" ON public.rms_notification_templates;
CREATE POLICY "rms_notif_templates_admin_write" ON public.rms_notification_templates
  FOR ALL TO authenticated
  USING (public.rms_is_active_hr_or_admin())
  WITH CHECK (public.rms_is_active_hr_or_admin());

DROP POLICY IF EXISTS "rms_notif_queue_insert" ON public.rms_notification_queue;
DROP POLICY IF EXISTS "rms_notif_queue_select" ON public.rms_notification_queue;
DROP POLICY IF EXISTS "rms_notif_queue_update" ON public.rms_notification_queue;

CREATE POLICY "rms_notif_queue_staff_read" ON public.rms_notification_queue
  FOR SELECT TO authenticated
  USING (public.rms_is_active_hr_or_admin() OR recipient_user_id = auth.uid());

-- Queue inserts/updates must happen via SECURITY DEFINER triggers/RPCs or service_role only.

DROP POLICY IF EXISTS "rms_delivery_log_select" ON public.rms_notification_delivery_log;
DROP POLICY IF EXISTS "rms_delivery_log_insert" ON public.rms_notification_delivery_log;

CREATE POLICY "rms_delivery_log_staff_read" ON public.rms_notification_delivery_log
  FOR SELECT TO authenticated
  USING (public.rms_is_active_hr_or_admin());
*/

-- ----------------------------------------------------------------------------
-- PROPOSAL 4: Legacy maha_* Tables Lacking Detected ENABLE ROW LEVEL SECURITY
-- Verify via Query 0.1 which of these 25 tables actually exist in Staging public schema
-- and enable RLS + explicit role policies for each existing table before any PostgREST use.
-- ----------------------------------------------------------------------------
