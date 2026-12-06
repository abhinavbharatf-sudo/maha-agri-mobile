-- ============================================================================
-- Rollback for: 20261205010000_hr_workflow_master_integration.sql
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn) ONLY
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rms_admin_reassign_slot(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.rms_process_invitation_automation(integer, integer);
DROP FUNCTION IF EXISTS public.rms_switch_candidate_workflow_mode(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.rms_preview_recruitment_mode_migration(uuid, text);
DROP FUNCTION IF EXISTS public.rms_grant_fee_waiver(uuid, text, text);
DROP FUNCTION IF EXISTS public.is_super_admin();

DROP TRIGGER IF EXISTS trg_rms_fee_waiver_audit_immutable ON public.rms_fee_waiver_audit;
DROP TRIGGER IF EXISTS trg_protect_rms_payments_privileged_mutations ON public.rms_payments;
DROP TRIGGER IF EXISTS trg_sync_rms_job_application_type ON public.rms_job_postings;
DROP TRIGGER IF EXISTS trg_rms_app_status_log_immutable ON public.rms_application_status_log;
DROP TRIGGER IF EXISTS trg_rms_screening_logs_immutable ON public.rms_application_screening_logs;
DROP TRIGGER IF EXISTS trg_rms_interviewer_audit_immutable ON public.rms_interviewer_audit_log;

DROP FUNCTION IF EXISTS public.rms_protect_payments_privileged_mutations();
DROP FUNCTION IF EXISTS public.rms_sync_job_application_type();
DROP FUNCTION IF EXISTS public.rms_prevent_audit_log_mutation();

DROP TABLE IF EXISTS public.rms_fee_waiver_audit;

COMMIT;
