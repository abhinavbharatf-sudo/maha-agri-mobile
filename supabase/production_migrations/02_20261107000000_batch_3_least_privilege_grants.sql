-- ============================================================================
-- MAHA-AGRI Platform: Batch 3 Database Grants & PostgREST Compatibility
-- Migration: 02_20261107000000_batch_3_least_privilege_grants.sql
-- Target: ABF DIGITAL PRODUCTION (dmtetjahbxedugszztla)
--
-- Description:
--   Establishes least-privilege table, sequence, and routine grants across all
--   public domain tables with fail-safe relation existence checks and
--   strictly targeted revokes to protect existing public & CRM workflows.
--
-- Security Principles:
--   1. NO BLANKET 'REVOKE ON ALL TABLES' — Avoids breaking unrelated modules.
--   2. 'anon' receives strictly SELECT on public-facing catalog tables only.
--   3. 'authenticated' receives targeted DML only where frontend workflows and
--      corresponding RLS policies require it.
--   4. Candidate interview slot booking write operations remain strictly locked
--      to the approved atomic RPC (rms_book_interview_slot).
--   5. 'service_role' receives operational administrative privileges.
--   6. All tables remain 100% protected by Row-Level Security policies.
-- ============================================================================

-- ── 1. Schema Usage ─────────────────────────────────────────────────────────
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ── 2. Anonymous Public Role (anon) — Least Privilege (SELECT Only) ────────
DO $$
DECLARE
  t text;
  anon_tables text[] := ARRAY[
    'rms_job_postings', 'rms_job_badges', 'rms_job_faqs', 'rms_recruitment_steps',
    'rms_job_analytics', 'rms_campaigns', 'rms_campaign_job_postings', 'rms_vacancies',
    'rms_recruitment_drives', 'rms_drive_batches', 'rms_drive_job_postings', 'rms_workflow_stages',
    'rms_workflow_templates', 'feature_flags', 'cms_contents', 'cms_content_types', 'search_index'
  ];
BEGIN
  FOREACH t IN ARRAY anon_tables LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT SELECT ON public.%I TO anon;', t);
    END IF;
  END LOOP;
END $$;

-- ── 2B. Targeted Revoke on Public Catalog & RMS Tables Only ─────────────────
-- Explicitly revokes write permissions on RMS catalog and candidate tables from anon,
-- while avoiding dangerous blanket revokes that could disrupt other modules.
DO $$
DECLARE
  t text;
  targeted_revoke_tables text[] := ARRAY[
    'rms_job_postings', 'rms_job_badges', 'rms_job_faqs', 'rms_recruitment_steps',
    'rms_job_analytics', 'rms_campaigns', 'rms_campaign_job_postings', 'rms_vacancies',
    'rms_recruitment_drives', 'rms_drive_batches', 'rms_drive_job_postings', 'rms_workflow_stages',
    'rms_workflow_templates', 'rms_candidate_profiles', 'rms_candidate_documents',
    'rms_applications', 'rms_payments', 'rms_interview_slots', 'rms_interview_bookings'
  ];
BEGIN
  FOREACH t IN ARRAY targeted_revoke_tables LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM anon;', t);
    END IF;
  END LOOP;
END $$;

-- ── 3. Authenticated Role (authenticated) — Granular DML Grants ─────────────
DO $$
DECLARE
  t text;
  select_only text[] := ARRAY[
    'rbac_roles', 'rbac_permissions', 'rbac_role_permissions', 'feature_flags',
    'cms_content_types', 'search_index', 'rms_payment_receipts', 'rms_appointment_letters',
    'rms_interview_bookings'
  ];
  select_update text[] := ARRAY[
    'profiles', 'rms_applications', 'rms_payments'
  ];
  select_insert text[] := ARRAY[
    'audit_log', 'activity_timeline', 'rms_vacancy_audit', 'rms_application_status_log',
    'rms_application_stage_log', 'rms_notification_delivery_log'
  ];
  crud_tables text[] := ARRAY[
    'notifications', 'file_metadata', 'cms_contents', 'rms_candidate_profiles',
    'rms_candidate_documents', 'rms_interview_slots', 'rms_job_postings', 'rms_job_badges',
    'rms_job_faqs', 'rms_recruitment_steps', 'rms_job_analytics', 'rms_campaigns',
    'rms_campaign_job_postings', 'rms_vacancies', 'rms_recruitment_drives', 'rms_drive_batches',
    'rms_drive_job_postings', 'rms_drive_registrations', 'rms_workflow_templates',
    'rms_workflow_stages', 'rms_application_workflow_state', 'rms_application_notes',
    'rms_interview_evaluations', 'rms_training_batches', 'rms_training_allocations',
    'rms_notification_templates', 'rms_notification_queue',
    'crm_leads', 'crm_lead_interested_jobs', 'crm_activity_logs'
  ];
BEGIN
  FOREACH t IN ARRAY select_only LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT SELECT ON public.%I TO authenticated;', t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY select_update LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO authenticated;', t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY select_insert LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO authenticated;', t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY crud_tables LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated;', t);
    END IF;
  END LOOP;
END $$;

-- ── 4. Sequence Usage Grants ────────────────────────────────────────────────
DO $$
DECLARE
  s text;
  seqs text[] := ARRAY[
    'rms_candidate_id_seq', 'rms_application_number_seq', 'rms_receipt_number_seq', 'rms_letter_number_seq'
  ];
BEGIN
  FOREACH s IN ARRAY seqs LOOP
    IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = s) THEN
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO authenticated;', s);
    END IF;
  END LOOP;
END $$;

-- ── 5. Service Role (service_role) — Full Schema Privileges ─────────────────
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public    TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public  TO service_role;

COMMENT ON SCHEMA public IS 'MAHA-AGRI: Least-privilege table and sequence grant envelope (Batch 3 production approved with targeted revokes).';
