-- ============================================================================
-- Migration: 20261216190000_rms_live_security_rls_and_letter_otp_hardening.sql
-- Purpose: Live-verified Staging RLS, RPC privilege, search_path,
--          SECURITY DEFINER auth-bypass remediation, and HMAC-SHA256
--          Provisional Appointment Letter OTP enforcement.
-- Target:  Staging ONLY during review (vlpschmvotaunsxcunnn).
-- Safety:  Idempotent DDL; ZERO current_user bypasses; server-side HMAC pepper
--          + per-challenge salt; preserves Candidate, Interviewer, HR, Admin,
--          Cashfree Webhook, Scheduler, and WhatsApp template workflows.
-- ============================================================================

DO $$
DECLARE
  v_ref text;
BEGIN
  SELECT value INTO v_ref
  FROM public.rms_system_config
  WHERE key = 'active_project_ref';

  IF v_ref IS DISTINCT FROM 'vlpschmvotaunsxcunnn' AND v_ref IS DISTINCT FROM 'ehqpudikkkedgmsvycks' THEN
    RAISE EXCEPTION 'SAFETY ABORT: active_project_ref (%) is not an authorized Staging/Mumbai-Prod target.', COALESCE(v_ref, '<NULL>');
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 1. Verified Role & Context Helpers (NEVER check current_user in SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_interviewer()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.rms_interviewers i
    WHERE i.user_id = auth.uid()
      AND i.is_active = true
  );
$function$;

REVOKE ALL ON FUNCTION public.is_active_interviewer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_interviewer() TO authenticated, service_role;

-- Strictly verifies PostgREST/Supabase Auth signed JWT role = 'service_role'
CREATE OR REPLACE FUNCTION public.is_verified_service_role()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(auth.role(), '') = 'service_role'
     AND COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role';
$function$;

REVOKE ALL ON FUNCTION public.is_verified_service_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_verified_service_role() TO authenticated, service_role;

-- Verifies EITHER a signed service_role JWT OR a direct, non-impersonated
-- postgres/supabase_admin session (used by the trusted backend/scheduler worker).
-- Rejects any PostgREST caller and any SET LOCAL ROLE anon/authenticated session.
CREATE OR REPLACE FUNCTION public.is_verified_service_context()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT public.is_verified_service_role()
     OR (
       auth.uid() IS NULL
       AND session_user IN ('postgres', 'supabase_admin')
       AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres', 'service_role', 'supabase_admin')
       AND COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '') = ''
     );
$function$;

REVOKE ALL ON FUNCTION public.is_verified_service_context() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_verified_service_context() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Enable RLS on rms_system_config (only RMS table without RLS on Staging)
-- ----------------------------------------------------------------------------
ALTER TABLE public.rms_system_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rms_system_config_admin_all ON public.rms_system_config;
CREATE POLICY rms_system_config_admin_all
  ON public.rms_system_config
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 3. Lock down whatsapp_message_logs (remove anon SELECT/INSERT & open auth)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS wa_logs_anon_select_own ON public.whatsapp_message_logs;
DROP POLICY IF EXISTS wa_logs_anon_insert ON public.whatsapp_message_logs;
DROP POLICY IF EXISTS wa_logs_auth_select ON public.whatsapp_message_logs;
DROP POLICY IF EXISTS wa_logs_auth_update ON public.whatsapp_message_logs;
DROP POLICY IF EXISTS wa_logs_scoped_select ON public.whatsapp_message_logs;

CREATE POLICY wa_logs_scoped_select
  ON public.whatsapp_message_logs
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR EXISTS (
      SELECT 1
      FROM public.rms_candidate_profiles cp
      WHERE cp.user_id = auth.uid()
        AND right(regexp_replace(COALESCE(cp.mobile, ''), '\D', '', 'g'), 10) =
            right(regexp_replace(COALESCE(whatsapp_message_logs.mobile_number, ''), '\D', '', 'g'), 10)
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Lock down 6 wide-open {anon,authenticated} interview/evaluation tables
-- ----------------------------------------------------------------------------
-- 4a. rms_evaluation_criteria
DROP POLICY IF EXISTS rms_evaluation_criteria_all_access ON public.rms_evaluation_criteria;
DROP POLICY IF EXISTS rms_eval_criteria_scoped_select ON public.rms_evaluation_criteria;
DROP POLICY IF EXISTS rms_eval_criteria_admin_write ON public.rms_evaluation_criteria;

CREATE POLICY rms_eval_criteria_scoped_select
  ON public.rms_evaluation_criteria
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR public.is_active_interviewer()
  );

CREATE POLICY rms_eval_criteria_admin_write
  ON public.rms_evaluation_criteria
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- 4b. rms_evaluation_templates
DROP POLICY IF EXISTS rms_evaluation_templates_all_access ON public.rms_evaluation_templates;
DROP POLICY IF EXISTS rms_eval_templates_scoped_select ON public.rms_evaluation_templates;
DROP POLICY IF EXISTS rms_eval_templates_admin_write ON public.rms_evaluation_templates;

CREATE POLICY rms_eval_templates_scoped_select
  ON public.rms_evaluation_templates
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR public.is_active_interviewer()
  );

CREATE POLICY rms_eval_templates_admin_write
  ON public.rms_evaluation_templates
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- 4c. rms_interview_rounds (non-PII rubric configuration; admin/HR writes)
DROP POLICY IF EXISTS rms_interview_rounds_all_access ON public.rms_interview_rounds;
DROP POLICY IF EXISTS rms_interview_rounds_auth_select ON public.rms_interview_rounds;
DROP POLICY IF EXISTS rms_interview_rounds_admin_write ON public.rms_interview_rounds;

CREATE POLICY rms_interview_rounds_auth_select
  ON public.rms_interview_rounds
  FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY rms_interview_rounds_admin_write
  ON public.rms_interview_rounds
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- 4d. rms_interview_sessions
DROP POLICY IF EXISTS rms_interview_sessions_all_access ON public.rms_interview_sessions;
DROP POLICY IF EXISTS rms_interview_sessions_scoped_select ON public.rms_interview_sessions;
DROP POLICY IF EXISTS rms_interview_sessions_panel_insert ON public.rms_interview_sessions;
DROP POLICY IF EXISTS rms_interview_sessions_panel_update ON public.rms_interview_sessions;
DROP POLICY IF EXISTS rms_interview_sessions_admin_delete ON public.rms_interview_sessions;

CREATE POLICY rms_interview_sessions_scoped_select
  ON public.rms_interview_sessions
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_applications a ON a.id = b.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_interview_sessions_panel_insert
  ON public.rms_interview_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
  );

CREATE POLICY rms_interview_sessions_panel_update
  ON public.rms_interview_sessions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
  );

CREATE POLICY rms_interview_sessions_admin_delete
  ON public.rms_interview_sessions
  FOR DELETE
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin());

-- 4e. rms_technical_interruptions
DROP POLICY IF EXISTS rms_technical_interruptions_all_access ON public.rms_technical_interruptions;
DROP POLICY IF EXISTS rms_tech_interruptions_scoped_select ON public.rms_technical_interruptions;
DROP POLICY IF EXISTS rms_tech_interruptions_scoped_insert ON public.rms_technical_interruptions;
DROP POLICY IF EXISTS rms_tech_interruptions_staff_update ON public.rms_technical_interruptions;
DROP POLICY IF EXISTS rms_tech_interruptions_admin_delete ON public.rms_technical_interruptions;

CREATE POLICY rms_tech_interruptions_scoped_select
  ON public.rms_technical_interruptions
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_applications a ON a.id = b.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_tech_interruptions_scoped_insert
  ON public.rms_technical_interruptions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_applications a ON a.id = b.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_tech_interruptions_staff_update
  ON public.rms_technical_interruptions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR booking_id IN (
      SELECT b.id
      FROM public.rms_interview_bookings b
      JOIN public.rms_interviewers i ON i.id = b.interviewer_id
      WHERE i.user_id = auth.uid() AND i.is_active = true
    )
  );

CREATE POLICY rms_tech_interruptions_admin_delete
  ON public.rms_technical_interruptions
  FOR DELETE
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin());

-- 4f. rms_no_show_requests (candidates submit via SECURITY DEFINER rpc)
DROP POLICY IF EXISTS rms_no_show_requests_all_access ON public.rms_no_show_requests;
DROP POLICY IF EXISTS rms_no_show_requests_scoped_select ON public.rms_no_show_requests;
DROP POLICY IF EXISTS rms_no_show_requests_admin_write ON public.rms_no_show_requests;

CREATE POLICY rms_no_show_requests_scoped_select
  ON public.rms_no_show_requests
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR application_id IN (
      SELECT a.id
      FROM public.rms_applications a
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_no_show_requests_admin_write
  ON public.rms_no_show_requests
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- ----------------------------------------------------------------------------
-- 5. Lock down PII / workflow / notification / appointment tables
-- ----------------------------------------------------------------------------
-- 5a. rms_payment_receipts
DROP POLICY IF EXISTS rms_receipts_select ON public.rms_payment_receipts;
DROP POLICY IF EXISTS rms_receipts_scoped_select ON public.rms_payment_receipts;
DROP POLICY IF EXISTS rms_receipts_admin_write ON public.rms_payment_receipts;

CREATE POLICY rms_receipts_scoped_select
  ON public.rms_payment_receipts
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR payment_id IN (
      SELECT p.id
      FROM public.rms_payments p
      JOIN public.rms_applications a ON a.id = p.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_receipts_admin_write
  ON public.rms_payment_receipts
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- 5b. rms_appointment_letters (close direct candidate UPDATE bypass!)
DROP POLICY IF EXISTS rms_apt_letters_update_own ON public.rms_appointment_letters;

-- 5c. rms_appointment_templates & rms_organization_signatures
DROP POLICY IF EXISTS rms_templates_select ON public.rms_appointment_templates;
DROP POLICY IF EXISTS rms_templates_scoped_select ON public.rms_appointment_templates;

CREATE POLICY rms_templates_scoped_select
  ON public.rms_appointment_templates
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR job_posting_id IS NULL
    OR job_posting_id IN (
      SELECT a.job_posting_id
      FROM public.rms_appointment_letters l
      JOIN public.rms_applications a ON a.id = l.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS rms_org_sig_select ON public.rms_organization_signatures;
DROP POLICY IF EXISTS rms_org_sig_scoped_select ON public.rms_organization_signatures;

CREATE POLICY rms_org_sig_scoped_select
  ON public.rms_organization_signatures
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR id IN (
      SELECT l.org_signature_id
      FROM public.rms_appointment_letters l
      JOIN public.rms_applications a ON a.id = l.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid() AND l.org_signature_id IS NOT NULL
    )
  );

-- 5d. Notification templates, queue, and delivery log
DROP POLICY IF EXISTS rms_notif_templates_select ON public.rms_notification_templates;
DROP POLICY IF EXISTS rms_notif_templates_write ON public.rms_notification_templates;
DROP POLICY IF EXISTS rms_notif_templates_staff_select ON public.rms_notification_templates;
DROP POLICY IF EXISTS rms_notif_templates_admin_write ON public.rms_notification_templates;

CREATE POLICY rms_notif_templates_staff_select
  ON public.rms_notification_templates
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

CREATE POLICY rms_notif_templates_admin_write
  ON public.rms_notification_templates
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_notif_queue_insert ON public.rms_notification_queue;
DROP POLICY IF EXISTS rms_notif_queue_select ON public.rms_notification_queue;
DROP POLICY IF EXISTS rms_notif_queue_update ON public.rms_notification_queue;
DROP POLICY IF EXISTS rms_notif_queue_staff_select ON public.rms_notification_queue;
DROP POLICY IF EXISTS rms_notif_queue_admin_write ON public.rms_notification_queue;

CREATE POLICY rms_notif_queue_staff_select
  ON public.rms_notification_queue
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

CREATE POLICY rms_notif_queue_admin_write
  ON public.rms_notification_queue
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_delivery_log_insert ON public.rms_notification_delivery_log;
DROP POLICY IF EXISTS rms_delivery_log_select ON public.rms_notification_delivery_log;
DROP POLICY IF EXISTS rms_delivery_log_staff_select ON public.rms_notification_delivery_log;
DROP POLICY IF EXISTS rms_delivery_log_admin_write ON public.rms_notification_delivery_log;

CREATE POLICY rms_delivery_log_staff_select
  ON public.rms_notification_delivery_log
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

CREATE POLICY rms_delivery_log_admin_write
  ON public.rms_notification_delivery_log
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- 5e. Drive registrations, notes, stage/status logs, workflow state
DROP POLICY IF EXISTS rms_drive_reg_hr_select ON public.rms_drive_registrations;
DROP POLICY IF EXISTS rms_drive_reg_hr_update ON public.rms_drive_registrations;

CREATE POLICY rms_drive_reg_hr_select
  ON public.rms_drive_registrations
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

CREATE POLICY rms_drive_reg_hr_update
  ON public.rms_drive_registrations
  FOR UPDATE
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

DROP POLICY IF EXISTS rms_notes_delete ON public.rms_application_notes;
DROP POLICY IF EXISTS rms_notes_insert ON public.rms_application_notes;
DROP POLICY IF EXISTS rms_notes_select ON public.rms_application_notes;
DROP POLICY IF EXISTS rms_notes_update ON public.rms_application_notes;
DROP POLICY IF EXISTS rms_notes_staff_all ON public.rms_application_notes;

CREATE POLICY rms_notes_staff_all
  ON public.rms_application_notes
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

DROP POLICY IF EXISTS rms_stage_log_insert ON public.rms_application_stage_log;
DROP POLICY IF EXISTS rms_stage_log_select ON public.rms_application_stage_log;
DROP POLICY IF EXISTS rms_stage_log_scoped_select ON public.rms_application_stage_log;
DROP POLICY IF EXISTS rms_stage_log_staff_insert ON public.rms_application_stage_log;

CREATE POLICY rms_stage_log_scoped_select
  ON public.rms_application_stage_log
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR application_id IN (
      SELECT a.id
      FROM public.rms_applications a
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_stage_log_staff_insert
  ON public.rms_application_stage_log
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

DROP POLICY IF EXISTS rms_status_log_insert ON public.rms_application_status_log;
DROP POLICY IF EXISTS rms_status_log_select ON public.rms_application_status_log;
DROP POLICY IF EXISTS rms_status_log_scoped_select ON public.rms_application_status_log;
DROP POLICY IF EXISTS rms_status_log_staff_insert ON public.rms_application_status_log;

CREATE POLICY rms_status_log_scoped_select
  ON public.rms_application_status_log
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR application_id IN (
      SELECT a.id
      FROM public.rms_applications a
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_status_log_staff_insert
  ON public.rms_application_status_log
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

DROP POLICY IF EXISTS rms_wf_state_select ON public.rms_application_workflow_state;
DROP POLICY IF EXISTS rms_wf_state_write ON public.rms_application_workflow_state;
DROP POLICY IF EXISTS rms_wf_state_scoped_select ON public.rms_application_workflow_state;
DROP POLICY IF EXISTS rms_wf_state_staff_write ON public.rms_application_workflow_state;

CREATE POLICY rms_wf_state_scoped_select
  ON public.rms_application_workflow_state
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR application_id IN (
      SELECT a.id
      FROM public.rms_applications a
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );

CREATE POLICY rms_wf_state_staff_write
  ON public.rms_application_workflow_state
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());

-- 5f. Interviewer directory/schedules/overrides & evaluations
DROP POLICY IF EXISTS rms_interviewers_select ON public.rms_interviewers;
CREATE POLICY rms_interviewers_select
  ON public.rms_interviewers
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR user_id = auth.uid());

DROP POLICY IF EXISTS rms_schedules_select ON public.rms_interviewer_schedules;
CREATE POLICY rms_schedules_select
  ON public.rms_interviewer_schedules
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

DROP POLICY IF EXISTS rms_overrides_select ON public.rms_interviewer_overrides;
DROP POLICY IF EXISTS rms_overrides_manage ON public.rms_interviewer_overrides;

CREATE POLICY rms_overrides_select
  ON public.rms_interviewer_overrides
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

CREATE POLICY rms_overrides_manage
  ON public.rms_interviewer_overrides
  FOR ALL
  TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR interviewer_id IN (SELECT i.id FROM public.rms_interviewers i WHERE i.user_id = auth.uid() AND i.is_active = true)
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR interviewer_id IN (SELECT i.id FROM public.rms_interviewers i WHERE i.user_id = auth.uid() AND i.is_active = true)
  );

DROP POLICY IF EXISTS rms_eval_staff_select ON public.rms_interview_evaluations;
DROP POLICY IF EXISTS rms_eval_staff_write ON public.rms_interview_evaluations;
CREATE POLICY rms_eval_staff_select
  ON public.rms_interview_evaluations
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

CREATE POLICY rms_eval_staff_write
  ON public.rms_interview_evaluations
  FOR ALL
  TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer());

-- 5g. Tighten admin/config/campaign/drive/badge/faq/workflow/training writes to HR/Admin
DROP POLICY IF EXISTS rms_campaign_job_postings_auth_write ON public.rms_campaign_job_postings;
CREATE POLICY rms_campaign_job_postings_auth_write
  ON public.rms_campaign_job_postings FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_campaigns_auth_all ON public.rms_campaigns;
CREATE POLICY rms_campaigns_auth_all
  ON public.rms_campaigns FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_drive_batches_write ON public.rms_drive_batches;
CREATE POLICY rms_drive_batches_write
  ON public.rms_drive_batches FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_drive_jobs_write ON public.rms_drive_job_postings;
CREATE POLICY rms_drive_jobs_write
  ON public.rms_drive_job_postings FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_job_analytics_auth_all ON public.rms_job_analytics;
CREATE POLICY rms_job_analytics_auth_all
  ON public.rms_job_analytics FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS badges_delete ON public.rms_job_badges;
DROP POLICY IF EXISTS badges_insert ON public.rms_job_badges;
DROP POLICY IF EXISTS badges_update ON public.rms_job_badges;
DROP POLICY IF EXISTS badges_hr_admin_write ON public.rms_job_badges;
CREATE POLICY badges_hr_admin_write
  ON public.rms_job_badges FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS faqs_delete ON public.rms_job_faqs;
DROP POLICY IF EXISTS faqs_insert ON public.rms_job_faqs;
DROP POLICY IF EXISTS faqs_update ON public.rms_job_faqs;
DROP POLICY IF EXISTS faqs_hr_admin_write ON public.rms_job_faqs;
CREATE POLICY faqs_hr_admin_write
  ON public.rms_job_faqs FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_drives_auth_write ON public.rms_recruitment_drives;
CREATE POLICY rms_drives_auth_write
  ON public.rms_recruitment_drives FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS steps_delete ON public.rms_recruitment_steps;
DROP POLICY IF EXISTS steps_insert ON public.rms_recruitment_steps;
DROP POLICY IF EXISTS steps_update ON public.rms_recruitment_steps;
DROP POLICY IF EXISTS steps_hr_admin_write ON public.rms_recruitment_steps;
CREATE POLICY steps_hr_admin_write
  ON public.rms_recruitment_steps FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_training_batches_select ON public.rms_training_batches;
DROP POLICY IF EXISTS rms_training_batches_write ON public.rms_training_batches;
CREATE POLICY rms_training_batches_select
  ON public.rms_training_batches FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR id IN (
      SELECT ta.training_batch_id
      FROM public.rms_training_allocations ta
      JOIN public.rms_applications a ON a.id = ta.application_id
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      WHERE cp.user_id = auth.uid()
    )
  );
CREATE POLICY rms_training_batches_write
  ON public.rms_training_batches FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_vacancies_auth_write ON public.rms_vacancies;
CREATE POLICY rms_vacancies_auth_write
  ON public.rms_vacancies FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_vacancy_audit_insert ON public.rms_vacancy_audit;
DROP POLICY IF EXISTS rms_vacancy_audit_select ON public.rms_vacancy_audit;
CREATE POLICY rms_vacancy_audit_select
  ON public.rms_vacancy_audit FOR SELECT TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());
CREATE POLICY rms_vacancy_audit_insert
  ON public.rms_vacancy_audit FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_wf_stages_write ON public.rms_workflow_stages;
CREATE POLICY rms_wf_stages_write
  ON public.rms_workflow_stages FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

DROP POLICY IF EXISTS rms_wf_templates_write ON public.rms_workflow_templates;
CREATE POLICY rms_wf_templates_write
  ON public.rms_workflow_templates FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin())
  WITH CHECK (public.is_admin() OR public.is_hr_or_admin());

-- ----------------------------------------------------------------------------
-- 6. Server-side Secret Key & HMAC-SHA256 Provisional Appointment Letter OTP
-- ----------------------------------------------------------------------------
-- Isolated server-only secret store (RLS enabled, ZERO policies, service_role only)
CREATE TABLE IF NOT EXISTS public.rms_internal_security_secrets (
  secret_name  text PRIMARY KEY,
  secret_hex   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  rotated_at   timestamptz
);

ALTER TABLE public.rms_internal_security_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rms_internal_security_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rms_internal_security_secrets TO service_role;

INSERT INTO public.rms_internal_security_secrets (secret_name, secret_hex)
VALUES ('letter_signing_otp_hmac_key', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (secret_name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.rms_letter_signing_otp_challenges (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  letter_id       uuid NOT NULL REFERENCES public.rms_appointment_letters(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL,
  channel         text NOT NULL DEFAULT 'whatsapp',
  otp_salt        text NOT NULL DEFAULT encode(extensions.gen_random_bytes(16), 'hex'),
  otp_hash        text NOT NULL,
  attempts        integer NOT NULL DEFAULT 0,
  max_attempts    integer NOT NULL DEFAULT 5,
  expires_at      timestamptz NOT NULL,
  consumed_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rms_letter_signing_otp_challenges
  ADD COLUMN IF NOT EXISTS otp_salt text NOT NULL DEFAULT encode(extensions.gen_random_bytes(16), 'hex');

CREATE INDEX IF NOT EXISTS idx_rms_letter_otp_letter_created
  ON public.rms_letter_signing_otp_challenges (letter_id, created_at DESC);

ALTER TABLE public.rms_letter_signing_otp_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rms_letter_signing_otp_challenges FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rms_letter_signing_otp_challenges TO service_role;

CREATE OR REPLACE FUNCTION public.rms_issue_letter_signing_otp(
  p_letter_id uuid,
  p_caller_user_id uuid,
  p_channel text DEFAULT 'whatsapp'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_letter          record;
  v_recent_count    integer := 0;
  v_last_created_at timestamptz;
  v_otp_int         integer;
  v_otp_code        text;
  v_otp_salt        text;
  v_hmac_key_hex    text;
  v_otp_hash        text;
  v_challenge_id    uuid;
  v_expires_at      timestamptz := now() + interval '10 minutes';
BEGIN
  -- Must be called exclusively by verified service_role (Edge Function after auth.getUser(token))
  IF NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'UNAUTHORIZED',
      'error', 'Trusted server service_role session required to issue signing OTP.'
    );
  END IF;

  IF p_letter_id IS NULL OR p_caller_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'error', 'Letter ID and caller user ID are required.');
  END IF;

  -- Confirm p_caller_user_id corresponds to an active, unbanned auth.users identity
  IF NOT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_caller_user_id
      AND COALESCE(u.banned_until, '-infinity'::timestamptz) < now()
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Authenticated user record not found or suspended.');
  END IF;

  SELECT l.id, l.letter_number, l.signature_status, l.signing_deadline_at,
         cp.user_id AS candidate_user_id, cp.mobile AS candidate_mobile
  INTO v_letter
  FROM public.rms_appointment_letters l
  JOIN public.rms_applications a ON a.id = l.application_id
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE l.id = p_letter_id
  FOR UPDATE OF l;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'LETTER_NOT_FOUND', 'error', 'Appointment letter not found.');
  END IF;

  IF v_letter.candidate_user_id IS DISTINCT FROM p_caller_user_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Unauthorized. You do not own this appointment letter.');
  END IF;

  IF v_letter.signature_status = 'signed' THEN
    RETURN jsonb_build_object('success', false, 'code', 'ALREADY_SIGNED', 'error', 'Appointment letter has already been digitally signed.');
  END IF;

  IF v_letter.signing_deadline_at IS NOT NULL AND now() > v_letter.signing_deadline_at THEN
    UPDATE public.rms_appointment_letters
    SET signature_status = 'expired'
    WHERE id = p_letter_id;
    RETURN jsonb_build_object('success', false, 'code', 'LETTER_EXPIRED', 'error', 'Provisional appointment letter has expired.');
  END IF;

  IF length(regexp_replace(COALESCE(v_letter.candidate_mobile, ''), '\D', '', 'g')) < 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'MISSING_MOBILE', 'error', 'Registered mobile number not found.');
  END IF;

  SELECT COUNT(*), MAX(created_at)
  INTO v_recent_count, v_last_created_at
  FROM public.rms_letter_signing_otp_challenges
  WHERE letter_id = p_letter_id
    AND created_at > (now() - interval '1 hour');

  IF v_last_created_at IS NOT NULL AND v_last_created_at > (now() - interval '60 seconds') THEN
    RETURN jsonb_build_object('success', false, 'code', 'COOLDOWN_ACTIVE', 'error', 'Please wait 60 seconds before requesting another OTP.');
  END IF;

  IF v_recent_count >= 5 THEN
    RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED', 'error', 'Hourly OTP limit reached for this appointment letter. Please try again later.');
  END IF;

  SELECT secret_hex INTO v_hmac_key_hex
  FROM public.rms_internal_security_secrets
  WHERE secret_name = 'letter_signing_otp_hmac_key';

  IF v_hmac_key_hex IS NULL THEN
    INSERT INTO public.rms_internal_security_secrets (secret_name, secret_hex)
    VALUES ('letter_signing_otp_hmac_key', encode(extensions.gen_random_bytes(32), 'hex'))
    ON CONFLICT (secret_name) DO NOTHING;

    SELECT secret_hex INTO v_hmac_key_hex
    FROM public.rms_internal_security_secrets
    WHERE secret_name = 'letter_signing_otp_hmac_key';
  END IF;

  -- Invalidate prior unconsumed challenges for this letter
  UPDATE public.rms_letter_signing_otp_challenges
  SET consumed_at = now()
  WHERE letter_id = p_letter_id
    AND consumed_at IS NULL;

  -- Cryptographically random 6-digit OTP + 128-bit per-challenge salt + 256-bit HMAC-SHA256
  SELECT 100000 + (abs((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::int)) % 900000)
  INTO v_otp_int;
  v_otp_code := lpad(v_otp_int::text, 6, '0');
  v_otp_salt := encode(extensions.gen_random_bytes(16), 'hex');
  v_otp_hash := encode(
    extensions.hmac(
      (v_otp_salt || ':' || p_letter_id::text || ':' || p_caller_user_id::text || ':' || v_otp_code)::bytea,
      decode(v_hmac_key_hex, 'hex'),
      'sha256'
    ),
    'hex'
  );

  INSERT INTO public.rms_letter_signing_otp_challenges (
    letter_id, user_id, channel, otp_salt, otp_hash, expires_at
  ) VALUES (
    p_letter_id, p_caller_user_id, CASE WHEN p_channel = 'sms' THEN 'sms' ELSE 'whatsapp' END, v_otp_salt, v_otp_hash, v_expires_at
  )
  RETURNING id INTO v_challenge_id;

  RETURN jsonb_build_object(
    'success', true,
    'challenge_id', v_challenge_id,
    'candidate_mobile', v_letter.candidate_mobile,
    'otp_code', v_otp_code,
    'expires_at', v_expires_at,
    'letter_number', v_letter.letter_number
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rms_issue_letter_signing_otp(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_issue_letter_signing_otp(uuid, uuid, text) TO service_role;

-- Retire insecure 4-arg overload permanently
DROP FUNCTION IF EXISTS public.rms_sign_provisional_appointment_letter(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.rms_sign_provisional_appointment_letter(
  p_letter_id uuid,
  p_legal_name text,
  p_signature_data text,
  p_otp_code text,
  p_challenge_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_application_id        uuid;
  v_signature_status      text;
  v_signing_deadline_at   timestamptz;
  v_candidate_user_id     uuid;
  v_computed_hash         text;
  v_challenge             record;
  v_clean_otp             text;
  v_hmac_key_hex          text;
  v_expected_hash         text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  SELECT l.application_id, l.signature_status, l.signing_deadline_at, cp.user_id
  INTO v_application_id, v_signature_status, v_signing_deadline_at, v_candidate_user_id
  FROM public.rms_appointment_letters l
  JOIN public.rms_applications a ON a.id = l.application_id
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE l.id = p_letter_id
  FOR UPDATE OF l;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Appointment letter not found.');
  END IF;

  IF v_candidate_user_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this appointment letter.');
  END IF;

  IF v_signature_status = 'signed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Appointment letter has already been digitally signed.');
  END IF;

  IF v_signing_deadline_at IS NOT NULL AND now() > v_signing_deadline_at THEN
    UPDATE public.rms_appointment_letters
    SET signature_status = 'expired'
    WHERE id = p_letter_id;
    RETURN jsonb_build_object('success', false, 'error', 'Provisional appointment letter has expired (3-day signing deadline exceeded). Please contact HR.');
  END IF;

  IF p_legal_name IS NULL OR trim(p_legal_name) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Full legal name is required.');
  END IF;
  IF p_signature_data IS NULL OR trim(p_signature_data) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Digital signature canvas drawing is required.');
  END IF;

  v_clean_otp := regexp_replace(COALESCE(p_otp_code, ''), '\s+', '', 'g');
  IF v_clean_otp !~ '^\d{6}$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'A valid 6-digit OTP code is required to sign the appointment letter.');
  END IF;

  SELECT *
  INTO v_challenge
  FROM public.rms_letter_signing_otp_challenges c
  WHERE c.letter_id = p_letter_id
    AND c.user_id = auth.uid()
    AND (p_challenge_id IS NULL OR c.id = p_challenge_id)
    AND c.consumed_at IS NULL
  ORDER BY c.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'No active OTP challenge found. Please request a fresh WhatsApp OTP.');
  END IF;

  IF v_challenge.expires_at < now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'The signing OTP has expired. Please request a new OTP.');
  END IF;

  IF v_challenge.attempts >= v_challenge.max_attempts THEN
    RETURN jsonb_build_object('success', false, 'error', 'Maximum OTP verification attempts exceeded. Please request a new OTP.');
  END IF;

  SELECT secret_hex INTO v_hmac_key_hex
  FROM public.rms_internal_security_secrets
  WHERE secret_name = 'letter_signing_otp_hmac_key';

  IF v_hmac_key_hex IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Server OTP verification key is unavailable. Please contact support.');
  END IF;

  v_expected_hash := encode(
    extensions.hmac(
      (v_challenge.otp_salt || ':' || p_letter_id::text || ':' || auth.uid()::text || ':' || v_clean_otp)::bytea,
      decode(v_hmac_key_hex, 'hex'),
      'sha256'
    ),
    'hex'
  );

  IF v_challenge.otp_hash IS DISTINCT FROM v_expected_hash THEN
    UPDATE public.rms_letter_signing_otp_challenges
    SET attempts = attempts + 1
    WHERE id = v_challenge.id;
    RETURN jsonb_build_object('success', false, 'error', 'Invalid OTP code. Please verify and try again.');
  END IF;

  UPDATE public.rms_letter_signing_otp_challenges
  SET consumed_at = now()
  WHERE id = v_challenge.id;

  v_computed_hash := encode(sha256((p_letter_id::text || ':' || p_legal_name || ':' || now()::text || ':' || p_signature_data)::bytea), 'hex');

  UPDATE public.rms_appointment_letters
  SET signature_status = 'signed',
      signed_legal_name = p_legal_name,
      signature_image_data = p_signature_data,
      signed_at = now(),
      otp_verified_at = now(),
      doc_hash = v_computed_hash,
      onboarding_payment_status = 'pending',
      onboarding_payment_deadline_at = now() + interval '7 days'
  WHERE id = p_letter_id;

  RETURN jsonb_build_object(
    'success', true,
    'doc_hash', v_computed_hash,
    'signed_at', now(),
    'onboarding_payment_deadline_at', (now() + interval '7 days'),
    'message', 'Provisional appointment letter signed successfully. Onboarding fee payment window is now open for 7 days.'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rms_sign_provisional_appointment_letter(uuid, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_sign_provisional_appointment_letter(uuid, text, text, text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. Remediate ALL SECURITY DEFINER current_user Bypasses + Harden RPCs
-- ----------------------------------------------------------------------------
-- 7a. rms_resolve_candidate_application
CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_application(
  p_job_id uuid,
  p_candidate_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_clean_mobile text;
  v_app record;
BEGIN
  IF auth.uid() IS NULL AND NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'UNAUTHORIZED',
      'error', 'Authentication required to resolve candidate application.'
    );
  END IF;

  v_clean_mobile := right(regexp_replace(COALESCE(p_candidate_mobile, ''), '\D', '', 'g'), 10);
  IF length(v_clean_mobile) != 10 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_MOBILE',
      'error', 'A valid 10-digit mobile number is required to resolve candidate application.'
    );
  END IF;

  IF p_job_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_JOB_ID',
      'error', 'A valid job posting ID is required.'
    );
  END IF;

  SELECT a.id, a.application_number, a.status, a.candidate_id, a.job_posting_id,
         a.submitted_at, a.created_at,
         a.effective_workflow_mode, a.screening_status,
         a.screening_remarks, a.more_info_request_note,
         a.interview_invitation_status, a.interview_invitation_expires_at,
         jp.interview_workflow_mode AS job_workflow_mode
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE right(regexp_replace(cp.mobile, '\D', '', 'g'), 10) = v_clean_mobile
    AND a.job_posting_id = p_job_id
    AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
    AND (
      public.is_verified_service_role()
      OR public.is_admin()
      OR public.is_hr_or_admin()
      OR public.is_staff()
      OR cp.user_id = auth.uid()
    )
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'application_id', v_app.id,
      'application_number', v_app.application_number,
      'status', v_app.status,
      'candidate_id', v_app.candidate_id,
      'submitted_at', v_app.submitted_at,
      'effective_workflow_mode', COALESCE(v_app.effective_workflow_mode, v_app.job_workflow_mode, 'hr_screening'),
      'screening_status', v_app.screening_status,
      'screening_remarks', v_app.screening_remarks,
      'more_info_request_note', v_app.more_info_request_note,
      'interview_invitation_status', v_app.interview_invitation_status,
      'interview_invitation_expires_at', v_app.interview_invitation_expires_at
    );
  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'code', 'APPLICATION_NOT_FOUND',
      'error', 'No active application found for this candidate and position.'
    );
  END IF;
END;
$function$;

-- 7b. Bulk job operations
CREATE OR REPLACE FUNCTION public.rms_bulk_archive_jobs(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RAISE EXCEPTION 'Unauthorized: HR or Admin role required.';
  END IF;
  UPDATE public.rms_job_postings
  SET is_trashed = true, trashed_at = now()
  WHERE id = ANY(p_ids);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_bulk_job_status(p_ids uuid[], p_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RAISE EXCEPTION 'Unauthorized: HR or Admin role required.';
  END IF;
  UPDATE public.rms_job_postings
  SET status = p_status
  WHERE id = ANY(p_ids)
    AND (is_trashed IS NULL OR is_trashed = false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_bulk_restore_jobs(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RAISE EXCEPTION 'Unauthorized: HR or Admin role required.';
  END IF;
  UPDATE public.rms_job_postings
  SET is_trashed = false, trashed_at = null
  WHERE id = ANY(p_ids);
END;
$function$;

-- 7c. Interview sessions & evaluations & slots
CREATE OR REPLACE FUNCTION public.rms_start_interview_session(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_booking       RECORD;
  v_session       RECORD;
  v_is_staff      BOOLEAN;
  v_is_owner      BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL AND NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  SELECT b.*, s.slot_date, s.slot_time, s.mode,
         cp.user_id AS candidate_user_id,
         i.user_id AS assigned_interviewer_user_id
  INTO v_booking
  FROM public.rms_interview_bookings b
  LEFT JOIN public.rms_interview_slots s ON s.id = b.slot_id
  LEFT JOIN public.rms_applications a ON a.id = b.application_id
  LEFT JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_interviewers i ON i.id = b.interviewer_id
  WHERE b.id = p_booking_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
  END IF;

  v_is_staff := public.is_staff() OR public.is_hr_or_admin() OR public.is_admin()
                OR (v_booking.assigned_interviewer_user_id IS NOT DISTINCT FROM auth.uid() AND public.is_active_interviewer());
  v_is_owner := (v_booking.candidate_user_id IS NOT DISTINCT FROM auth.uid());

  IF NOT v_is_staff AND NOT v_is_owner AND NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized access to interview session.');
  END IF;

  SELECT * INTO v_session
  FROM public.rms_interview_sessions
  WHERE booking_id = p_booking_id
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_session.status IN ('scheduled', 'paused', 'interrupted') THEN
      UPDATE public.rms_interview_sessions
      SET status = 'in_progress',
          actual_start = COALESCE(actual_start, NOW()),
          interviewer_joined_at = CASE WHEN v_is_staff THEN COALESCE(interviewer_joined_at, NOW()) ELSE interviewer_joined_at END,
          candidate_joined_at = CASE WHEN NOT v_is_staff THEN COALESCE(candidate_joined_at, NOW()) ELSE candidate_joined_at END,
          updated_at = NOW()
      WHERE id = v_session.id
      RETURNING * INTO v_session;
    ELSE
      IF v_is_staff AND v_session.interviewer_joined_at IS NULL THEN
        UPDATE public.rms_interview_sessions SET interviewer_joined_at = NOW(), updated_at = NOW() WHERE id = v_session.id;
      ELSIF NOT v_is_staff AND v_session.candidate_joined_at IS NULL THEN
        UPDATE public.rms_interview_sessions SET candidate_joined_at = NOW(), updated_at = NOW() WHERE id = v_session.id;
      END IF;
    END IF;
  ELSE
    INSERT INTO public.rms_interview_sessions (
      booking_id, scheduled_start, actual_start, status, meeting_link,
      interviewer_joined_at, candidate_joined_at, created_at, updated_at
    ) VALUES (
      p_booking_id, NOW(), NOW(), 'in_progress', v_booking.google_meet_link,
      CASE WHEN v_is_staff THEN NOW() ELSE NULL END,
      CASE WHEN NOT v_is_staff THEN NOW() ELSE NULL END,
      NOW(), NOW()
    )
    RETURNING * INTO v_session;
  END IF;

  UPDATE public.rms_interview_bookings
  SET attendance_status = 'present'
  WHERE id = p_booking_id AND attendance_status = 'booked';

  RETURN jsonb_build_object(
    'success', true,
    'session_id', v_session.id,
    'status', v_session.status,
    'actual_start', v_session.actual_start,
    'meeting_link', v_session.meeting_link,
    'interviewer_joined_at', v_session.interviewer_joined_at,
    'candidate_joined_at', v_session.candidate_joined_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_end_interview_session(p_session_id uuid, p_notes text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_session RECORD;
BEGIN
  IF auth.uid() IS NULL AND NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  SELECT s.*, i.user_id AS assigned_interviewer_user_id
  INTO v_session
  FROM public.rms_interview_sessions s
  LEFT JOIN public.rms_interview_bookings b ON b.id = s.booking_id
  LEFT JOIN public.rms_interviewers i ON i.id = b.interviewer_id
  WHERE s.id = p_session_id
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Session not found');
  END IF;

  IF NOT (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR (v_session.assigned_interviewer_user_id IS NOT DISTINCT FROM auth.uid() AND public.is_active_interviewer())
    OR public.is_verified_service_role()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Interviewer or Staff role required.');
  END IF;

  UPDATE public.rms_interview_sessions
  SET status = 'completed',
      actual_end = NOW(),
      notes = CASE
        WHEN p_notes IS NOT NULL AND p_notes != '' THEN COALESCE(notes || E'\n' || p_notes, p_notes)
        ELSE notes
      END,
      updated_at = NOW()
  WHERE id = p_session_id;

  UPDATE public.rms_interview_bookings
  SET attendance_status = 'present'
  WHERE id = v_session.booking_id;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', p_session_id,
    'message', 'Interview session completed successfully.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_save_evaluation_draft(
  p_booking_id uuid,
  p_criteria_scores jsonb DEFAULT '{}'::jsonb,
  p_strengths text DEFAULT NULL::text,
  p_improvements text DEFAULT NULL::text,
  p_recommendation text DEFAULT NULL::text,
  p_observations text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_booking RECORD;
  v_eval_id UUID;
  v_calc_total NUMERIC := 0;
BEGIN
  IF NOT (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR public.is_active_interviewer()
    OR public.is_verified_service_role()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff or Interviewer role required.');
  END IF;

  SELECT * INTO v_booking
  FROM public.rms_interview_bookings
  WHERE id = p_booking_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
  END IF;

  IF p_criteria_scores IS NOT NULL AND jsonb_typeof(p_criteria_scores) = 'object' THEN
    SELECT COALESCE(SUM((value)::numeric), 0)
    INTO v_calc_total
    FROM jsonb_each_text(p_criteria_scores)
    WHERE value ~ '^[0-9]+(.[0-9]+)?$';
  END IF;

  SELECT id INTO v_eval_id
  FROM public.rms_interview_evaluations
  WHERE application_id = v_booking.application_id
    AND round_number = COALESCE(v_booking.round_number, 1);

  IF v_eval_id IS NOT NULL THEN
    UPDATE public.rms_interview_evaluations
    SET criteria_scores = COALESCE(p_criteria_scores, criteria_scores),
        strengths = COALESCE(p_strengths, strengths),
        improvements = COALESCE(p_improvements, improvements),
        recommendation = COALESCE(p_recommendation, recommendation),
        overall_observations = COALESCE(p_observations, overall_observations),
        total_score = v_calc_total,
        is_draft = true,
        draft_saved_at = NOW(),
        evaluator_id = COALESCE(auth.uid(), evaluator_id, v_booking.interviewer_id),
        interviewer_id = COALESCE(auth.uid(), interviewer_id, v_booking.interviewer_id)
    WHERE id = v_eval_id;
  ELSE
    INSERT INTO public.rms_interview_evaluations (
      application_id, evaluator_id, interviewer_id, round_number,
      criteria_scores, strengths, improvements, recommendation,
      overall_observations, total_score, is_draft, is_locked, draft_saved_at
    ) VALUES (
      v_booking.application_id, COALESCE(auth.uid(), v_booking.interviewer_id),
      COALESCE(auth.uid(), v_booking.interviewer_id), COALESCE(v_booking.round_number, 1),
      COALESCE(p_criteria_scores, '{}'::jsonb), p_strengths, p_improvements,
      p_recommendation, p_observations, v_calc_total, true, false, NOW()
    )
    RETURNING id INTO v_eval_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'evaluation_id', v_eval_id,
    'total_score', v_calc_total,
    'is_draft', true,
    'message', 'Evaluation draft saved successfully.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_submit_final_evaluation(p_evaluation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_eval RECORD;
BEGIN
  IF NOT (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR public.is_active_interviewer()
    OR public.is_verified_service_role()
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff or Interviewer role required.');
  END IF;

  SELECT * INTO v_eval
  FROM public.rms_interview_evaluations
  WHERE id = p_evaluation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Evaluation not found');
  END IF;

  IF v_eval.is_locked = true THEN
    RETURN jsonb_build_object('success', false, 'error', 'Evaluation is already locked and submitted.');
  END IF;

  UPDATE public.rms_interview_evaluations
  SET is_draft = false,
      is_locked = true,
      locked_at = NOW(),
      final_submitted_at = NOW(),
      evaluated_at = NOW()
  WHERE id = p_evaluation_id;

  UPDATE public.rms_applications
  SET status = 'interview_completed',
      updated_at = NOW()
  WHERE id = v_eval.application_id;

  RETURN jsonb_build_object(
    'success', true,
    'evaluation_id', p_evaluation_id,
    'message', 'Evaluation finalized and locked successfully.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_bulk_create_interview_slots(
  p_job_posting_id uuid DEFAULT NULL::uuid,
  p_dates text[] DEFAULT '{}'::text[],
  p_start_time text DEFAULT '10:00'::text,
  p_end_time text DEFAULT '17:00'::text,
  p_duration_minutes integer DEFAULT 20,
  p_buffer_minutes integer DEFAULT 10,
  p_capacity integer DEFAULT 1,
  p_mode text DEFAULT 'online'::text,
  p_status text DEFAULT 'live'::text,
  p_meeting_link text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_date_str text;
  v_curr_time time;
  v_slot_end time;
  v_end_time time;
  v_created_count int := 0;
  v_step_interval interval;
  v_actual_status text;
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
  END IF;

  IF lower(p_status) IN ('live', 'open', 'active') THEN
    v_actual_status := 'open';
  ELSIF lower(p_status) IN ('draft', 'cancelled', 'unpublished') THEN
    v_actual_status := 'cancelled';
  ELSE
    v_actual_status := 'open';
  END IF;

  v_step_interval := (p_duration_minutes + p_buffer_minutes || ' minutes')::interval;
  v_end_time := p_end_time::time;

  FOREACH v_date_str IN ARRAY p_dates LOOP
    v_curr_time := p_start_time::time;

    WHILE (v_curr_time + (p_duration_minutes || ' minutes')::interval) <= v_end_time LOOP
      v_slot_end := (v_curr_time + (p_duration_minutes || ' minutes')::interval)::time;

      IF NOT EXISTS (
        SELECT 1 FROM public.rms_interview_slots
        WHERE job_posting_id IS NOT DISTINCT FROM p_job_posting_id
          AND slot_date = v_date_str::date
          AND slot_time = v_curr_time
      ) THEN
        INSERT INTO public.rms_interview_slots (
          job_posting_id, slot_date, slot_time, mode, capacity, booked_count,
          status, location_or_link, meeting_link, created_at
        ) VALUES (
          p_job_posting_id, v_date_str::date, v_curr_time, p_mode, p_capacity, 0,
          v_actual_status, p_meeting_link, p_meeting_link, NOW()
        );
        v_created_count := v_created_count + 1;
      END IF;

      v_curr_time := (v_curr_time + v_step_interval)::time;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'created_count', v_created_count,
    'status', v_actual_status,
    'message', format('Successfully generated %s interview slots.', v_created_count)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_job_stats(p_job_id uuid)
RETURNS TABLE(total bigint, shortlisted bigint, interview_scheduled bigint, selected bigint, joined bigint, rejected bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_verified_service_role()) THEN
    RAISE EXCEPTION 'Unauthorized: Staff role required for job statistics.';
  END IF;

  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE 1=1) AS total,
    COUNT(*) FILTER (WHERE status IN ('under_review','selected','wait_list')) AS shortlisted,
    COUNT(*) FILTER (WHERE status IN ('interview_scheduled','interview_completed')) AS interview_scheduled,
    COUNT(*) FILTER (WHERE status IN ('selected','documents_pending','documents_uploaded','documents_verified','onboarding_pending','training_pending','training_completed','appointment_issued')) AS selected,
    COUNT(*) FILTER (WHERE status IN ('completed','appointment_issued')) AS joined,
    COUNT(*) FILTER (WHERE status = 'rejected') AS rejected
  FROM public.rms_applications
  WHERE job_posting_id = p_job_id;
END;
$function$;

-- 7d. Staff, No-Show, Interviewer & Notification Automation RPCs: strip all current_user bypasses
CREATE OR REPLACE FUNCTION public.rms_toggle_interviewer_status(p_interviewer_id uuid, p_is_active boolean, p_reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_intv record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
  END IF;

  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Admin role required.');
  END IF;

  SELECT i.*, p.full_name, p.designation, p.department
  INTO v_intv
  FROM public.rms_interviewers i
  JOIN public.profiles p ON p.id = i.user_id
  WHERE i.id = p_interviewer_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interviewer record not found.');
  END IF;

  IF p_is_active = false THEN
    UPDATE public.rms_interviewers
    SET is_active = false,
        deauthorized_at = now(),
        deauthorized_by = auth.uid(),
        deauthorization_reason = p_reason,
        updated_at = now()
    WHERE id = p_interviewer_id;

    INSERT INTO public.rms_interviewer_audit_log (
      interviewer_id, user_id, action, performed_by, designation_at_time, department_at_time, reason
    ) VALUES (
      p_interviewer_id, v_intv.user_id, 'deactivated', auth.uid(), v_intv.designation, v_intv.department, p_reason
    );
  ELSE
    UPDATE public.rms_interviewers
    SET is_active = true,
        deauthorized_at = NULL,
        deauthorized_by = NULL,
        deauthorization_reason = NULL,
        authorized_by = auth.uid(),
        authorized_at = now(),
        updated_at = now()
    WHERE id = p_interviewer_id;

    INSERT INTO public.rms_interviewer_audit_log (
      interviewer_id, user_id, action, performed_by, designation_at_time, department_at_time, reason
    ) VALUES (
      p_interviewer_id, v_intv.user_id, 'reactivated', auth.uid(), v_intv.designation, v_intv.department, p_reason
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'is_active', p_is_active,
    'message', CASE WHEN p_is_active THEN 'Interviewer reactivated successfully.' ELSE 'Interviewer deactivated successfully.' END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_toggle_staff_status(p_user_id uuid, p_is_active boolean, p_reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_staff_name text;
  v_intv_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
  END IF;

  IF NOT (public.is_admin() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Admin role required to toggle staff status.');
  END IF;

  SELECT full_name INTO v_staff_name FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Staff user not found.');
  END IF;

  UPDATE public.profiles
  SET is_active = p_is_active,
      updated_at = now()
  WHERE id = p_user_id;

  IF p_is_active = false THEN
    SELECT id INTO v_intv_id FROM public.rms_interviewers WHERE user_id = p_user_id AND is_active = true;
    IF v_intv_id IS NOT NULL THEN
      UPDATE public.rms_interviewers
      SET is_active = false,
          deauthorized_at = now(),
          deauthorized_by = auth.uid(),
          deauthorization_reason = COALESCE(p_reason, 'Cascaded from staff user deactivation'),
          updated_at = now()
      WHERE id = v_intv_id;

      INSERT INTO public.rms_interviewer_audit_log (
        interviewer_id, user_id, action, performed_by, reason
      ) VALUES (
        v_intv_id, p_user_id, 'deactivated', auth.uid(),
        'Automatic deactivation due to staff user deactivation'
      );
    END IF;
  END IF;

  INSERT INTO public.audit_log (
    actor_id, action, entity_type, entity_id, metadata
  ) VALUES (
    auth.uid(),
    CASE WHEN p_is_active THEN 'STAFF_USER_ACTIVATED' ELSE 'STAFF_USER_DEACTIVATED' END,
    'staff_user',
    p_user_id::text,
    jsonb_build_object('is_active', p_is_active, 'reason', p_reason)
  );

  RETURN jsonb_build_object(
    'success', true,
    'is_active', p_is_active,
    'message', CASE WHEN p_is_active THEN 'Staff user activated successfully.' ELSE 'Staff user deactivated successfully.' END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_update_staff_profile(
  p_user_id uuid,
  p_full_name text,
  p_designation text,
  p_department text,
  p_role_key text DEFAULT NULL::text,
  p_assigned_state text DEFAULT NULL::text,
  p_assigned_district text DEFAULT NULL::text,
  p_assigned_taluka text DEFAULT NULL::text,
  p_assigned_location text DEFAULT NULL::text,
  p_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role_id uuid;
  v_old_profile record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
  END IF;

  IF NOT (public.is_admin() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Admin role required to update staff profiles.');
  END IF;

  SELECT * INTO v_old_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Staff user not found.');
  END IF;

  IF p_role_key IS NOT NULL THEN
    SELECT id INTO v_role_id FROM public.rbac_roles WHERE key = p_role_key;
  END IF;

  UPDATE public.profiles
  SET full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
      designation = COALESCE(NULLIF(trim(p_designation), ''), designation),
      department = COALESCE(NULLIF(trim(p_department), ''), department),
      role_id = COALESCE(v_role_id, role_id),
      assigned_state = COALESCE(NULLIF(trim(p_assigned_state), ''), assigned_state),
      assigned_district = COALESCE(NULLIF(trim(p_assigned_district), ''), assigned_district),
      assigned_taluka = COALESCE(NULLIF(trim(p_assigned_taluka), ''), assigned_taluka),
      assigned_location = COALESCE(NULLIF(trim(p_assigned_location), ''), assigned_location),
      phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.audit_log (
    actor_id, action, entity_type, entity_id, metadata
  ) VALUES (
    auth.uid(),
    'STAFF_PROFILE_UPDATED',
    'staff_user',
    p_user_id::text,
    jsonb_build_object(
      'before', jsonb_build_object(
        'name', v_old_profile.full_name,
        'designation', v_old_profile.designation,
        'department', v_old_profile.department,
        'district', v_old_profile.assigned_district,
        'taluka', v_old_profile.assigned_taluka
      ),
      'after', jsonb_build_object(
        'name', p_full_name,
        'designation', p_designation,
        'department', p_department,
        'district', p_assigned_district,
        'taluka', p_assigned_taluka
      )
    )
  );

  RETURN jsonb_build_object('success', true, 'message', 'Staff profile updated successfully.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_mark_no_show(p_booking_id uuid, p_notes text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
  IF NOT (
    (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff() OR public.is_active_interviewer())
    AND COALESCE(public.check_staff_access_permitted(v_caller_id), false)
  ) AND NOT public.is_verified_service_role() THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.rms_review_no_show_request(
  p_request_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text,
  p_emergency_exception boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id uuid;
  v_req record;
  v_booking record;
  v_app record;
  v_is_super boolean := false;
  v_is_hr_admin boolean := false;
  v_ns_num integer := 1;
BEGIN
  v_caller_id := auth.uid();
  v_is_super := public.is_super_admin() AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_hr_admin := (public.is_admin() OR public.is_hr_or_admin()) AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);

  IF NOT v_is_hr_admin AND NOT public.is_verified_service_role() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  SELECT * INTO v_req FROM public.rms_no_show_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'No-show request not found.'); END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = v_req.booking_id FOR UPDATE;
  v_ns_num := GREATEST(COALESCE(v_req.no_show_number, 1), COALESCE(v_booking.no_show_count, 1));

  IF p_action = 'approve' AND (v_ns_num >= 2 OR COALESCE(p_emergency_exception, false) = true) THEN
    IF NOT v_is_super AND NOT public.is_verified_service_role() THEN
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

    UPDATE public.rms_applications
    SET status = 'interview_slot_pending',
        updated_at = now()
    WHERE id = v_req.application_id;

    UPDATE public.rms_notification_queue
    SET status = 'cancelled',
        last_error = 'No-show reattempt approved; prior slot reminders cancelled',
        processed_at = now()
    WHERE (booking_id = v_req.booking_id OR entity_id = v_req.application_id::text)
      AND status = 'pending'
      AND (
        event_key LIKE 'interview_reminder%'
        OR event_key LIKE 'interview_joining_link%'
        OR template_key IN ('10_mode_ab_interview_reminder_24_hours', '11_mode_ab_interview_joining_link')
      );

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_req.application_id, v_caller_id, CASE WHEN v_is_super THEN 'Super Admin' ELSE 'HR/Admin' END,
      CASE WHEN v_ns_num >= 2 OR p_emergency_exception THEN 'emergency_exception' ELSE 'reattempt_approved' END,
      COALESCE(NULLIF(trim(p_remarks), ''), 'Reattempt approved'),
      jsonb_build_object('request_id', p_request_id, 'no_show_number', v_ns_num)
    );

    SELECT a.application_number, cp.mobile, cp.full_name, jp.title AS job_title
    INTO v_app
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
    WHERE a.id = v_req.application_id;

    IF NULLIF(trim(COALESCE(v_app.mobile, '')), '') IS NOT NULL THEN
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
      ) VALUES (
        'rms_no_show_requests', v_req.application_id::text, 'interview_reattempt_approved', v_app.mobile, '13_mode_ab_interview_reattempt_approved',
        jsonb_build_object(
          'candidate_name', COALESCE(v_app.full_name, 'Candidate'),
          'job_title', COALESCE(v_app.job_title, 'Recruitment Position'),
          'application_number', COALESCE(v_app.application_number, 'N/A'),
          'booking_deadline', COALESCE(to_char(v_req.expiry_date, 'DD Mon YYYY'), 'Within 7 days')
        ),
        v_req.booking_id, now(), 'reattempt_approved_' || p_request_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'approved',
      'application_id', v_req.application_id,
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
      'application_id', v_req.application_id,
      'message', 'Candidate reattempt appeal rejected.'
    );
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Invalid action. Must be approve or reject.');
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_create_or_invite_staff(
  p_email text,
  p_full_name text,
  p_designation text DEFAULT 'Other Staff'::text,
  p_department text DEFAULT 'General Operations'::text,
  p_role_key text DEFAULT 'staff'::text,
  p_temporary_password text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_role_id         uuid;
  v_user_id         uuid;
  v_is_new          boolean := false;
  v_temp_password   text;
  v_encrypted_pass  text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
  END IF;

  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Administrative role required to create staff users.');
  END IF;

  IF p_email IS NULL OR trim(p_email) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Email is required.');
  END IF;

  IF p_full_name IS NULL OR trim(p_full_name) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Full name is required.');
  END IF;

  SELECT id INTO v_role_id FROM public.rbac_roles WHERE key = p_role_key;
  IF NOT FOUND THEN
    SELECT id INTO v_role_id FROM public.rbac_roles WHERE key = 'staff';
  END IF;

  v_temp_password := COALESCE(
    NULLIF(trim(p_temporary_password), ''),
    'Maha@' || translate(encode(gen_random_bytes(12), 'base64'), '+/=', 'XyZ')
  );
  v_encrypted_pass := crypt(v_temp_password, gen_salt('bf', 10));

  SELECT id INTO v_user_id FROM public.profiles WHERE lower(email) = trim(lower(p_email));

  IF v_user_id IS NOT NULL THEN
    UPDATE public.profiles
    SET full_name = trim(p_full_name),
        designation = trim(p_designation),
        department = trim(p_department),
        role_id = v_role_id,
        is_active = true,
        is_first_login = true,
        last_password_reset_at = now(),
        password_reset_expires_at = now() + interval '72 hours',
        updated_at = now()
    WHERE id = v_user_id;

    UPDATE auth.users
    SET instance_id = '00000000-0000-0000-0000-000000000000'::uuid,
        encrypted_password = v_encrypted_pass,
        email_confirmed_at = COALESCE(email_confirmed_at, now()),
        raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
          'provider', 'email',
          'providers', jsonb_build_array('email'),
          'role', p_role_key,
          'is_first_login', true
        ),
        raw_user_meta_data = jsonb_build_object('full_name', trim(p_full_name)),
        updated_at = now()
    WHERE id = v_user_id;
  ELSE
    SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = trim(lower(p_email));
    IF v_user_id IS NOT NULL THEN
      UPDATE auth.users
      SET instance_id = '00000000-0000-0000-0000-000000000000'::uuid,
          encrypted_password = v_encrypted_pass,
          email_confirmed_at = COALESCE(email_confirmed_at, now()),
          raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
            'provider', 'email',
            'providers', jsonb_build_array('email'),
            'role', p_role_key,
            'is_first_login', true
          ),
          raw_user_meta_data = jsonb_build_object('full_name', trim(p_full_name)),
          updated_at = now()
      WHERE id = v_user_id;

      INSERT INTO public.profiles (id, email, full_name, designation, department, role_id, is_active, is_first_login, last_password_reset_at, password_reset_expires_at)
      VALUES (v_user_id, trim(lower(p_email)), trim(p_full_name), trim(p_designation), trim(p_department), v_role_id, true, true, now(), now() + interval '72 hours')
      ON CONFLICT (id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        designation = EXCLUDED.designation,
        department = EXCLUDED.department,
        role_id = EXCLUDED.role_id,
        is_active = true,
        is_first_login = true,
        last_password_reset_at = now(),
        password_reset_expires_at = now() + interval '72 hours';
    ELSE
      v_user_id := gen_random_uuid();
      v_is_new := true;

      INSERT INTO auth.users (
        instance_id, id, email, encrypted_password, email_confirmed_at,
        role, aud, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change,
        phone_change, phone_change_token, email_change_token_current, reauthentication_token,
        email_change_confirm_status, is_sso_user, is_anonymous
      ) VALUES (
        '00000000-0000-0000-0000-000000000000'::uuid,
        v_user_id,
        trim(lower(p_email)),
        v_encrypted_pass,
        now(),
        'authenticated',
        'authenticated',
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', p_role_key, 'is_first_login', true),
        jsonb_build_object('full_name', trim(p_full_name)),
        now(),
        now(),
        '', '', '', '',
        '', '', '', '',
        0, false, false
      );

      INSERT INTO public.profiles (id, email, full_name, designation, department, role_id, is_active, is_first_login, last_password_reset_at, password_reset_expires_at)
      VALUES (v_user_id, trim(lower(p_email)), trim(p_full_name), trim(p_designation), trim(p_department), v_role_id, true, true, now(), now() + interval '72 hours')
      ON CONFLICT (id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        designation = EXCLUDED.designation,
        department = EXCLUDED.department,
        role_id = EXCLUDED.role_id,
        is_active = true,
        is_first_login = true,
        last_password_reset_at = now(),
        password_reset_expires_at = now() + interval '72 hours';
    END IF;
  END IF;

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    v_user_id,
    jsonb_build_object('sub', v_user_id::text, 'email', trim(lower(p_email))),
    'email',
    v_user_id::text,
    now(),
    now(),
    now()
  ) ON CONFLICT (provider, provider_id) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    identity_data = EXCLUDED.identity_data;

  INSERT INTO public.audit_log (
    actor_id, action, entity_type, entity_id, metadata
  ) VALUES (
    auth.uid(),
    CASE WHEN v_is_new THEN 'STAFF_USER_CREATED' ELSE 'STAFF_USER_UPDATED' END,
    'staff_user',
    v_user_id::text,
    jsonb_build_object(
      'email', trim(lower(p_email)),
      'full_name', trim(p_full_name),
      'designation', trim(p_designation),
      'department', trim(p_department),
      'role_key', p_role_key,
      'activation_method', 'TEMPORARY_PASSWORD_FORCE_CHANGE',
      'entropy_bits', 96,
      'expires_in_hours', 72
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', v_user_id,
    'is_new', v_is_new,
    'temporary_password', v_temp_password,
    'activation_method', 'TEMPORARY_PASSWORD_FORCE_CHANGE',
    'message', 'Staff user profile successfully saved and activation credentials generated.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_generate_staff_activation_password(p_user_id uuid, p_temporary_password text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_email           text;
  v_full_name       text;
  v_last_reset      timestamptz;
  v_temp_password   text;
  v_encrypted_pass  text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
  END IF;

  IF NOT (public.is_admin() OR public.is_hr_or_admin() OR public.is_verified_service_role()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Admin role required to generate activation credentials.');
  END IF;

  SELECT email, full_name, last_password_reset_at
  INTO v_email, v_full_name, v_last_reset
  FROM public.profiles
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Staff profile not found.');
  END IF;

  IF v_last_reset IS NOT NULL AND v_last_reset > (now() - interval '60 seconds') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Rate limit exceeded: Activation credentials were generated recently. Please wait 60 seconds before generating again.'
    );
  END IF;

  v_temp_password := COALESCE(
    NULLIF(trim(p_temporary_password), ''),
    'Maha@' || translate(encode(gen_random_bytes(12), 'base64'), '+/=', 'XyZ')
  );
  v_encrypted_pass := crypt(v_temp_password, gen_salt('bf', 10));

  UPDATE auth.users
  SET instance_id = '00000000-0000-0000-0000-000000000000'::uuid,
      encrypted_password = v_encrypted_pass,
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('is_first_login', true),
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE public.profiles
  SET is_first_login = true,
      last_password_reset_at = now(),
      password_reset_expires_at = now() + interval '72 hours',
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    p_user_id,
    jsonb_build_object('sub', p_user_id::text, 'email', trim(lower(v_email))),
    'email',
    p_user_id::text,
    now(),
    now(),
    now()
  ) ON CONFLICT (provider, provider_id) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    identity_data = EXCLUDED.identity_data;

  INSERT INTO public.audit_log (
    actor_id, action, entity_type, entity_id, metadata
  ) VALUES (
    auth.uid(),
    'STAFF_ACTIVATION_CREDENTIALS_GENERATED',
    'staff_user',
    p_user_id::text,
    jsonb_build_object(
      'email', v_email,
      'full_name', v_full_name,
      'activation_method', 'TEMPORARY_PASSWORD_FORCE_CHANGE',
      'entropy_bits', 96,
      'expires_in_hours', 72
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'email', v_email,
    'full_name', v_full_name,
    'temporary_password', v_temp_password,
    'activation_method', 'TEMPORARY_PASSWORD_FORCE_CHANGE',
    'message', 'Temporary activation credentials successfully generated.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rms_confirm_interview_invitation_delivery(
  p_invitation_id uuid,
  p_whatsapp_message_id text DEFAULT NULL::text,
  p_delivered boolean DEFAULT true,
  p_error text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_inv record;
  v_validity_days integer := 5;
  v_expires timestamptz;
  v_app_info record;
BEGIN
  IF NOT public.is_verified_service_context() THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.rms_process_invitation_automation(
  p_reminder_hours_before integer DEFAULT 24,
  p_batch_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expired_count integer := 0;
  v_reminded_count integer := 0;
  v_resent_count integer := 0;
  v_escalated_count integer := 0;
  v_inv record;
  v_has_booking boolean;
  v_q record;
BEGIN
  IF NOT (public.is_verified_service_context() OR public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized.');
  END IF;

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
$function$;

CREATE OR REPLACE FUNCTION public.rms_process_notification_batch(p_batch_size integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_item record;
  v_processed_cnt int := 0;
  v_skipped_cnt   int := 0;
  v_booking_status text;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF NOT (public.is_verified_service_context() OR public.is_admin() OR public.is_hr_or_admin() OR public.is_staff()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized.');
  END IF;

  FOR v_item IN
    SELECT q.*
    FROM public.rms_notification_queue q
    WHERE q.status = 'pending'
      AND q.scheduled_for <= now()
    ORDER BY q.scheduled_for ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_item.booking_id IS NOT NULL THEN
      SELECT attendance_status INTO v_booking_status
      FROM public.rms_interview_bookings WHERE id = v_item.booking_id;

      IF v_booking_status IS NULL OR v_booking_status <> 'booked' THEN
        UPDATE public.rms_notification_queue
        SET status = 'cancelled',
            last_error = 'Booking changed or no longer confirmed (' || COALESCE(v_booking_status, 'deleted') || ')',
            processed_at = now()
        WHERE id = v_item.id;

        v_skipped_cnt := v_skipped_cnt + 1;
        CONTINUE;
      END IF;
    END IF;

    UPDATE public.rms_notification_queue
    SET status = 'processing',
        attempts = attempts + 1
    WHERE id = v_item.id;

    v_results := v_results || jsonb_build_object(
      'queue_id', v_item.id,
      'entity_id', v_item.entity_id,
      'booking_id', v_item.booking_id,
      'event_key', v_item.event_key,
      'recipient_mobile', v_item.recipient_mobile,
      'template_key', v_item.template_key,
      'payload', v_item.payload
    );

    v_processed_cnt := v_processed_cnt + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'claimed_count', v_processed_cnt,
    'skipped_count', v_skipped_cnt,
    'items', v_results
  );
END;
$function$;

-- 7e. Pin SET search_path = 'public', 'pg_temp' on all remaining functions with NULL config
ALTER FUNCTION public.rms_auto_close_jobs() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_auto_update_job_statuses() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_ensure_job_analytics() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_generate_application_number() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_generate_candidate_id() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_generate_letter_number() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_generate_receipt_number() SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_get_available_interview_slots(uuid, text) SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_increment_apply_clicks(uuid) SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.rms_increment_job_views(uuid) SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.whatsapp_check_welcome_cooldown(text) SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.whatsapp_request_otp_secure(text, text, text) SET search_path = 'public', 'pg_temp';
ALTER FUNCTION public.whatsapp_verify_otp_secure(text, text, text) SET search_path = 'public', 'pg_temp';

-- 7f. Strictly revoke EXECUTE from PUBLIC and anon on Staff, HR, Evaluation, Letter, Aadhaar, & Candidate-authenticated RPCs
REVOKE ALL ON FUNCTION public.rms_approve_no_show_reattempt(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_approve_no_show_reattempt(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_authorize_interviewer(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_authorize_interviewer(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_bulk_archive_jobs(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_bulk_archive_jobs(uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_bulk_create_interview_slots(uuid, text[], text, text, integer, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_bulk_create_interview_slots(uuid, text[], text, text, integer, integer, integer, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_bulk_job_status(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_bulk_job_status(uuid[], text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_bulk_restore_jobs(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_bulk_restore_jobs(uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_check_aadhaar_duplicate(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_check_aadhaar_duplicate(text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) TO service_role;

REVOKE ALL ON FUNCTION public.rms_create_or_invite_staff(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_create_or_invite_staff(text, text, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_end_interview_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_end_interview_session(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_expire_pending_no_shows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_expire_pending_no_shows() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_generate_provisional_appointment_letter(uuid, date, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_generate_provisional_appointment_letter(uuid, date, text, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_generate_staff_activation_password(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_generate_staff_activation_password(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_get_interviewer_audit_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_get_interviewer_audit_history(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_issue_final_appointment_letter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_issue_final_appointment_letter(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_job_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_job_stats(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_list_staff_directory(text, text, text, text, uuid, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_list_staff_directory(text, text, text, text, uuid, boolean, integer, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_mark_no_show(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_mark_no_show(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_process_invitation_automation(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_process_invitation_automation(integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.rms_process_notification_batch(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_process_notification_batch(integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_record_no_show(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_record_no_show(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_resolve_candidate_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_application(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_save_evaluation_draft(uuid, jsonb, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_save_evaluation_draft(uuid, jsonb, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_start_interview_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_start_interview_session(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_submit_final_evaluation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_final_evaluation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_submit_interview_evaluation(uuid, integer, integer, integer, integer, integer, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_interview_evaluation(uuid, integer, integer, integer, integer, integer, jsonb, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_submit_no_show_reattempt_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_no_show_reattempt_request(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_submit_reschedule_request(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_reschedule_request(uuid, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_toggle_interviewer_status(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_toggle_interviewer_status(uuid, boolean, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_toggle_staff_status(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_toggle_staff_status(uuid, boolean, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_update_staff_profile(uuid, text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_update_staff_profile(uuid, text, text, text, text, text, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.whatsapp_check_welcome_cooldown(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_check_welcome_cooldown(text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. Defense-in-depth table-level REVOKE from anon on sensitive PII/internal tables
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.rms_internal_security_secrets,
  public.rms_letter_signing_otp_challenges,
  public.rms_system_config,
  public.whatsapp_message_logs,
  public.whatsapp_otp,
  public.rms_evaluation_criteria,
  public.rms_evaluation_templates,
  public.rms_interview_rounds,
  public.rms_interview_sessions,
  public.rms_no_show_requests,
  public.rms_technical_interruptions,
  public.rms_payment_receipts,
  public.rms_payments,
  public.rms_appointment_letters,
  public.rms_appointment_templates,
  public.rms_organization_signatures,
  public.rms_notification_queue,
  public.rms_notification_delivery_log,
  public.rms_notification_templates,
  public.rms_application_notes,
  public.rms_application_stage_log,
  public.rms_application_status_log,
  public.rms_application_workflow_state,
  public.rms_drive_registrations,
  public.rms_training_batches,
  public.rms_training_allocations,
  public.rms_vacancy_audit,
  public.rms_interviewers,
  public.rms_interviewer_schedules,
  public.rms_interviewer_overrides,
  public.rms_interviewer_audit_log
FROM anon;
