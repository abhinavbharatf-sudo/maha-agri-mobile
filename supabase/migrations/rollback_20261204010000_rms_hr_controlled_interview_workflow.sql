-- ============================================================================
-- Rollback: rollback_20261204010000_rms_hr_controlled_interview_workflow.sql
-- Reverts: 20261204010000_rms_hr_controlled_interview_workflow.sql
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_protect_rms_bookings_direct_insert ON public.rms_interview_bookings;
DROP FUNCTION IF EXISTS public.rms_protect_bookings_direct_insert();

DROP POLICY IF EXISTS "rms_job_postings_hr_admin_write" ON public.rms_job_postings;
DROP POLICY IF EXISTS "rms_job_postings_staff_select" ON public.rms_job_postings;
CREATE POLICY "rms_job_postings_auth_all" ON public.rms_job_postings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_protect_rms_applications_privileged_columns ON public.rms_applications;
DROP FUNCTION IF EXISTS public.rms_protect_applications_privileged_columns();

DROP TRIGGER IF EXISTS trg_sync_rms_application_workflow_mode ON public.rms_applications;
DROP FUNCTION IF EXISTS public.rms_sync_application_workflow_mode();
DROP FUNCTION IF EXISTS public.rms_lookup_job_workflow_mode(uuid);

DROP FUNCTION IF EXISTS public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text);
DROP FUNCTION IF EXISTS public.rms_send_interview_invitation(uuid, text);
DROP FUNCTION IF EXISTS public.rms_submit_more_info_response(uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.rms_screen_application(uuid, text, text);
DROP FUNCTION IF EXISTS public.rms_change_job_recruitment_mode(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.rms_submit_application(uuid, text, text, jsonb, jsonb, jsonb);

DROP TABLE IF EXISTS public.rms_interview_invitations;
DROP TABLE IF EXISTS public.rms_application_screening_logs;
DROP TABLE IF EXISTS public.rms_job_recruitment_mode_audit;

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_invitation_status_check,
  DROP CONSTRAINT IF EXISTS rms_applications_screening_status_check,
  DROP CONSTRAINT IF EXISTS rms_applications_effective_workflow_mode_check,
  DROP CONSTRAINT IF EXISTS rms_applications_workflow_mode_at_submission_check,
  DROP COLUMN IF EXISTS interview_invitation_expires_at,
  DROP COLUMN IF EXISTS interview_invitation_delivered_at,
  DROP COLUMN IF EXISTS interview_invited_by,
  DROP COLUMN IF EXISTS interview_invited_at,
  DROP COLUMN IF EXISTS interview_invitation_status,
  DROP COLUMN IF EXISTS more_info_submitted_at,
  DROP COLUMN IF EXISTS more_info_response_note,
  DROP COLUMN IF EXISTS more_info_request_note,
  DROP COLUMN IF EXISTS screening_remarks,
  DROP COLUMN IF EXISTS screened_at,
  DROP COLUMN IF EXISTS screened_by,
  DROP COLUMN IF EXISTS screening_status,
  DROP COLUMN IF EXISTS effective_workflow_mode,
  DROP COLUMN IF EXISTS workflow_mode_at_submission;

ALTER TABLE public.rms_job_postings
  DROP CONSTRAINT IF EXISTS rms_job_postings_interview_workflow_mode_check,
  DROP COLUMN IF EXISTS mode_updated_by,
  DROP COLUMN IF EXISTS mode_updated_at,
  DROP COLUMN IF EXISTS interview_workflow_mode;

COMMIT;
