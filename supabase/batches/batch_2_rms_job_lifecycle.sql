-- ============================================================================
-- MAHA-AGRI STAGING: Batch 2 Execution Package (Migrations 10 to 20)
-- Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
-- Safety: Staging Only. Each migration wrapped in an independent transaction.
-- History Tracking: public._maha_migration_history (batch_id = 2)
--
-- AUDIT & EXECUTION NOTICE:
-- This file is an auditable reference artifact representing the exact SQL package.
-- Recommended runner: node project/scripts/deploy_batch2.mjs
-- ============================================================================

-- ============================================================================
-- MIGRATION 1/11: 20260713074655_20260713000001_rms_interview_notes.sql
-- ============================================================================
BEGIN;

/*
# RMS: HR Notes + Interview Slot Interviewer Name

1. New Tables
   - `rms_application_notes`: stores HR notes per application (timestamp, content, author)
2. Modified Tables
   - `rms_interview_slots`: adds `interviewer_name text` for quick interviewer reference
3. Security
   - RLS enabled on rms_application_notes; all 4 CRUD policies for authenticated role
*/

-- Add interviewer_name to existing interview slots table
ALTER TABLE rms_interview_slots
  ADD COLUMN IF NOT EXISTS interviewer_name text;

-- HR Notes table
CREATE TABLE IF NOT EXISTS rms_application_notes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  content        text NOT NULL,
  created_by     uuid REFERENCES auth.users(id),
  created_at     timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_app_notes_app ON rms_application_notes(application_id);
CREATE INDEX IF NOT EXISTS idx_rms_app_notes_created ON rms_application_notes(created_at);

ALTER TABLE rms_application_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rms_notes_select" ON rms_application_notes;
CREATE POLICY "rms_notes_select" ON rms_application_notes
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "rms_notes_insert" ON rms_application_notes;
CREATE POLICY "rms_notes_insert" ON rms_application_notes
  FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "rms_notes_update" ON rms_application_notes;
CREATE POLICY "rms_notes_update" ON rms_application_notes
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "rms_notes_delete" ON rms_application_notes;
CREATE POLICY "rms_notes_delete" ON rms_application_notes
  FOR DELETE TO authenticated USING (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713074655', '20260713000001_rms_interview_notes', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 2/11: 20260713080835_20260713000002_candidate_docs_storage.sql
-- ============================================================================
BEGIN;

-- Create storage bucket for candidate documents (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'candidate-docs',
  'candidate-docs',
  false,
  10485760,
  ARRAY['application/pdf','image/jpeg','image/png','image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: candidates can upload their own files
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'candidate_docs_insert'
  ) THEN
    EXECUTE $p$
      CREATE POLICY "candidate_docs_insert"
        ON storage.objects FOR INSERT TO authenticated
        WITH CHECK (bucket_id = 'candidate-docs' AND (storage.foldername(name))[1] = auth.uid()::text)
    $p$;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'candidate_docs_select'
  ) THEN
    EXECUTE $p$
      CREATE POLICY "candidate_docs_select"
        ON storage.objects FOR SELECT TO authenticated
        USING (bucket_id = 'candidate-docs' AND (storage.foldername(name))[1] = auth.uid()::text)
    $p$;
  END IF;
END $$;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713080835', '20260713000002_candidate_docs_storage', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 3/11: 20260713140252_20260713000003_rms_job_posting_extended_fields.sql
-- ============================================================================
BEGIN;

-- Extend rms_job_postings with HR-configurable fields for the public careers portal

ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS total_vacancies        integer,
  ADD COLUMN IF NOT EXISTS vacancies_per_district integer,
  ADD COLUMN IF NOT EXISTS min_age                integer,
  ADD COLUMN IF NOT EXISTS max_age                integer,
  ADD COLUMN IF NOT EXISTS salary_honorarium      text,
  ADD COLUMN IF NOT EXISTS recruitment_mode       text DEFAULT 'Online',
  ADD COLUMN IF NOT EXISTS project_pdf_url        text,
  ADD COLUMN IF NOT EXISTS project_video_url      text,
  ADD COLUMN IF NOT EXISTS jd_pdf_url             text,
  ADD COLUMN IF NOT EXISTS project_overview       text;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713140252', '20260713000003_rms_job_posting_extended_fields', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 4/11: 20260713150252_20260713000004_rms_job_project_duration_status.sql
-- ============================================================================
BEGIN;

ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS project_duration   text,
  ADD COLUMN IF NOT EXISTS recruitment_status text DEFAULT 'open';

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713150252', '20260713000004_rms_job_project_duration_status', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 5/11: 20260713154110_20260713000005_rms_dynamic_badges_steps_faqs.sql
-- ============================================================================
BEGIN;

-- Candidate acknowledgement text on job postings
ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS acknowledgement_text   text,
  ADD COLUMN IF NOT EXISTS project_pdf_enabled    boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS project_video_enabled  boolean DEFAULT true;

-- Dynamic recruitment badges per job posting
CREATE TABLE IF NOT EXISTS rms_job_badges (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id   uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  title    text NOT NULL,
  color    text NOT NULL DEFAULT 'default',
  "order"  integer NOT NULL DEFAULT 0,
  enabled  boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE rms_job_badges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "badges_select" ON rms_job_badges FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "badges_insert" ON rms_job_badges FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "badges_update" ON rms_job_badges FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "badges_delete" ON rms_job_badges FOR DELETE TO authenticated USING (true);

-- Custom recruitment steps per job posting (overrides the static 14-step default)
CREATE TABLE IF NOT EXISTS rms_recruitment_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  label       text NOT NULL,
  description text,
  "order"     integer NOT NULL DEFAULT 0,
  enabled     boolean NOT NULL DEFAULT true,
  created_at  timestamptz DEFAULT now()
);
ALTER TABLE rms_recruitment_steps ENABLE ROW LEVEL SECURITY;
CREATE POLICY "steps_select" ON rms_recruitment_steps FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "steps_insert" ON rms_recruitment_steps FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "steps_update" ON rms_recruitment_steps FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "steps_delete" ON rms_recruitment_steps FOR DELETE TO authenticated USING (true);

-- Custom FAQ items per job posting (overrides the static default FAQ)
CREATE TABLE IF NOT EXISTS rms_job_faqs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id     uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  question   text NOT NULL,
  answer     text NOT NULL,
  "order"    integer NOT NULL DEFAULT 0,
  enabled    boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE rms_job_faqs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "faqs_select" ON rms_job_faqs FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "faqs_insert" ON rms_job_faqs FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "faqs_update" ON rms_job_faqs FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "faqs_delete" ON rms_job_faqs FOR DELETE TO authenticated USING (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713154110', '20260713000005_rms_dynamic_badges_steps_faqs', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 6/11: 20260713172643_20260713000006_rms_soft_delete_jobs.sql
-- ============================================================================
BEGIN;

-- Soft-delete columns on job postings
ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS is_trashed  boolean     DEFAULT false,
  ADD COLUMN IF NOT EXISTS trashed_at  timestamptz;

-- Update public-facing SELECT policy to also exclude trashed jobs
DROP POLICY IF EXISTS "rms_job_postings_public_select" ON rms_job_postings;
CREATE POLICY "rms_job_postings_public_select" ON rms_job_postings
  FOR SELECT TO anon, authenticated
  USING (status = 'published' AND (is_trashed IS NULL OR is_trashed = false));

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260713172643', '20260713000006_rms_soft_delete_jobs', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 7/11: 20260714111438_20260714000001_rms_enterprise_job_enhancements.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- Enterprise Job Posting enhancements
-- ============================================================

-- 1. Expand the status CHECK constraint to support new statuses
ALTER TABLE rms_job_postings DROP CONSTRAINT IF EXISTS rms_job_postings_status_check;
ALTER TABLE rms_job_postings
  ADD CONSTRAINT rms_job_postings_status_check
  CHECK (status IN ('draft','published','coming_soon','hidden','applications_closed','filled','archived'));

-- 2. New columns for enterprise features
ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS is_featured         boolean     DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_urgent           boolean     DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order          integer     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS publish_date         timestamptz,
  ADD COLUMN IF NOT EXISTS closing_date         timestamptz,
  ADD COLUMN IF NOT EXISTS application_close_date timestamptz;

-- 3. Job analytics table
CREATE TABLE IF NOT EXISTS rms_job_analytics (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  views           integer DEFAULT 0,
  unique_visitors integer DEFAULT 0,
  apply_clicks    integer DEFAULT 0,
  apps_started    integer DEFAULT 0,
  apps_completed  integer DEFAULT 0,
  updated_at      timestamptz DEFAULT now(),
  UNIQUE (job_id)
);

ALTER TABLE rms_job_analytics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rms_job_analytics_auth_all" ON rms_job_analytics
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Public can read analytics counts
CREATE POLICY "rms_job_analytics_public_read" ON rms_job_analytics
  FOR SELECT TO anon, authenticated USING (true);

-- 4. Update public SELECT policy on jobs to respect new visibility rules
-- Published = visible publicly; Coming Soon = visible publicly (apply disabled)
-- Hidden / Draft / Applications Closed / Filled = NOT visible on careers list
-- (Individual job detail page still loads for authenticated HR preview)
DROP POLICY IF EXISTS "rms_job_postings_public_select" ON rms_job_postings;
CREATE POLICY "rms_job_postings_public_select" ON rms_job_postings
  FOR SELECT TO anon, authenticated
  USING (
    (is_trashed IS NULL OR is_trashed = false)
    AND status IN ('published', 'coming_soon')
  );

-- 5. Auto-close function: marks jobs as applications_closed when closing date passes
CREATE OR REPLACE FUNCTION rms_auto_close_jobs()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE rms_job_postings
    SET status = 'applications_closed'
    WHERE application_close_date IS NOT NULL
      AND application_close_date < now()
      AND status NOT IN ('archived', 'filled', 'hidden', 'draft')
      AND (is_trashed IS NULL OR is_trashed = false);
END;
$$;

-- 6. RPC: get job statistics (counts from applications table)
CREATE OR REPLACE FUNCTION rms_job_stats(p_job_id uuid)
RETURNS TABLE (
  total             bigint,
  shortlisted       bigint,
  interview_scheduled bigint,
  selected          bigint,
  joined            bigint,
  rejected          bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE 1=1)                                                          AS total,
    COUNT(*) FILTER (WHERE status IN ('under_review','selected','wait_list'))            AS shortlisted,
    COUNT(*) FILTER (WHERE status IN ('interview_scheduled','interview_completed'))     AS interview_scheduled,
    COUNT(*) FILTER (WHERE status IN ('selected','documents_pending','documents_uploaded','documents_verified','onboarding_pending','training_pending','training_completed','appointment_issued')) AS selected,
    COUNT(*) FILTER (WHERE status IN ('completed','appointment_issued'))                AS joined,
    COUNT(*) FILTER (WHERE status = 'rejected')                                         AS rejected
  FROM rms_applications
  WHERE job_posting_id = p_job_id;
END;
$$;

-- 7. RPC: bulk update job status
CREATE OR REPLACE FUNCTION rms_bulk_job_status(p_ids uuid[], p_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE rms_job_postings
    SET status = p_status
    WHERE id = ANY(p_ids)
      AND (is_trashed IS NULL OR is_trashed = false);
END;
$$;

-- 8. RPC: bulk archive jobs
CREATE OR REPLACE FUNCTION rms_bulk_archive_jobs(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE rms_job_postings
    SET is_trashed = true, trashed_at = now()
    WHERE id = ANY(p_ids);
END;
$$;

-- 9. RPC: bulk restore jobs
CREATE OR REPLACE FUNCTION rms_bulk_restore_jobs(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE rms_job_postings
    SET is_trashed = false, trashed_at = null
    WHERE id = ANY(p_ids);
END;
$$;

-- 10. Trigger to auto-create analytics row when a job is created
CREATE OR REPLACE FUNCTION rms_ensure_job_analytics()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO rms_job_analytics (job_id)
    VALUES (NEW.id)
    ON CONFLICT (job_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ensure_job_analytics ON rms_job_postings;
CREATE TRIGGER trg_ensure_job_analytics
  AFTER INSERT ON rms_job_postings
  FOR EACH ROW EXECUTE FUNCTION rms_ensure_job_analytics();

-- Backfill analytics for existing jobs
INSERT INTO rms_job_analytics (job_id)
  SELECT id FROM rms_job_postings
  WHERE id NOT IN (SELECT job_id FROM rms_job_analytics)
  ON CONFLICT (job_id) DO NOTHING;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260714111438', '20260714000001_rms_enterprise_job_enhancements', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 8/11: 20260714111557_20260714000002_rms_job_analytics_rpcs.sql
-- ============================================================================
BEGIN;

-- Increment views and apply_clicks counters
CREATE OR REPLACE FUNCTION rms_increment_job_views(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO rms_job_analytics (job_id, views)
    VALUES (p_job_id, 1)
    ON CONFLICT (job_id)
    DO UPDATE SET views = rms_job_analytics.views + 1, updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION rms_increment_apply_clicks(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO rms_job_analytics (job_id, apply_clicks)
    VALUES (p_job_id, 1)
    ON CONFLICT (job_id)
    DO UPDATE SET apply_clicks = rms_job_analytics.apply_clicks + 1, updated_at = now();
END;
$$;

-- Allow anon to call these (public visitors)
GRANT EXECUTE ON FUNCTION rms_increment_job_views(uuid)     TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rms_increment_apply_clicks(uuid)  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION rms_job_stats(uuid)                TO authenticated;
GRANT EXECUTE ON FUNCTION rms_bulk_job_status(uuid[], text)  TO authenticated;
GRANT EXECUTE ON FUNCTION rms_bulk_archive_jobs(uuid[])      TO authenticated;
GRANT EXECUTE ON FUNCTION rms_bulk_restore_jobs(uuid[])      TO authenticated;
GRANT EXECUTE ON FUNCTION rms_auto_close_jobs()              TO authenticated;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260714111557', '20260714000002_rms_job_analytics_rpcs', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 9/11: 20260714130114_20260714000003_rms_job_scheduling_visibility_refinements.sql
-- ============================================================================
BEGIN;

-- Enterprise Job Posting refinements

-- 1. New columns
ALTER TABLE rms_job_postings
  ADD COLUMN IF NOT EXISTS vacancies_per_taluka    integer,
  ADD COLUMN IF NOT EXISTS never_close_applications boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_deadline_public  boolean DEFAULT true;

-- 2. Update auto-close function to use closing_date (not application_close_date)
--    and respect never_close_applications flag
CREATE OR REPLACE FUNCTION rms_auto_close_jobs()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE rms_job_postings
    SET status = 'applications_closed'
    WHERE closing_date IS NOT NULL
      AND closing_date < now()
      AND COALESCE(never_close_applications, false) = false
      AND status NOT IN ('archived', 'filled', 'hidden', 'draft')
      AND COALESCE(is_trashed, false) = false;

  -- Auto-publish jobs whose publish_date has arrived
  UPDATE rms_job_postings
    SET status = 'published'
    WHERE publish_date IS NOT NULL
      AND publish_date < now()
      AND status = 'coming_soon'
      AND COALESCE(is_trashed, false) = false;
END;
$$;

-- 3. Update public SELECT policy: published + coming_soon visible,
--    applications_closed + filled visible (apply disabled), hidden/draft/archived NOT visible
DROP POLICY IF EXISTS "rms_job_postings_public_select" ON rms_job_postings;
CREATE POLICY "rms_job_postings_public_select" ON rms_job_postings
  FOR SELECT TO anon, authenticated
  USING (
    COALESCE(is_trashed, false) = false
    AND status IN ('published', 'coming_soon', 'applications_closed', 'filled')
  );

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260714130114', '20260714000003_rms_job_scheduling_visibility_refinements', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 10/11: 20260714153953_rms_auto_status_engine.sql
-- ============================================================================
BEGIN;

/*
# Automatic Job Status Engine

1. Purpose
   - Automatically transitions job posting statuses based on publish_date and closing_date.
   - Publish Immediately (no publish_date): status stays as-is (published when HR publishes).
   - Schedule Publishing (has future publish_date): status = 'coming_soon' until publish_date reached, then 'published'.
   - On closing_date passed (and never_close_applications is false): status = 'applications_closed'.
   - Never Close Applications: closing_date is ignored, status stays 'published'.
   - Trashed/archived/filled jobs are never auto-modified.

2. New Functions
   - `rms_auto_update_job_statuses()`: Scans all non-trashed, non-archived, non-filled jobs and updates status based on date logic. Safe to call on every page load. Returns count of updated rows.

3. Security
   - Function is SECURITY DEFINER so it can update rows regardless of RLS context.
   - No new tables or columns.
   - No data loss — only updates `status` and `updated_at` columns.
*/

CREATE OR REPLACE FUNCTION public.rms_auto_update_job_statuses()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_updated integer := 0;
  v_count  integer := 0;
  v_now   timestamptz := now();
BEGIN
  -- Coming Soon -> Published: publish_date has arrived
  UPDATE public.rms_job_postings
    SET status = 'published', updated_at = v_now
    WHERE status = 'coming_soon'
      AND publish_date IS NOT NULL
      AND publish_date <= v_now
      AND COALESCE(is_trashed, false) = false;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_updated := v_updated + v_count;

  -- Published -> Applications Closed: closing_date has passed (unless never_close)
  UPDATE public.rms_job_postings
    SET status = 'applications_closed', updated_at = v_now
    WHERE status = 'published'
      AND closing_date IS NOT NULL
      AND closing_date <= v_now
      AND COALESCE(never_close_applications, false) = false
      AND COALESCE(is_trashed, false) = false;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_updated := v_updated + v_count;

  RETURN v_updated;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rms_auto_update_job_statuses() TO anon, authenticated;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260714153953', 'rms_auto_status_engine', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 11/11: 20260714163628_rms_salary_configuration_fields.sql
-- ============================================================================
BEGIN;

/*
# Salary Configuration Enhancement

1. Purpose
   - Replaces the single free-text salary_honorarium field with structured enterprise HRMS salary configuration.
   - Enables dynamic, API-driven salary display on the Careers Portal with Indian number formatting.

2. New Columns (added to existing rms_job_postings table)
   - `salary_amount` (numeric, nullable): The numeric salary amount (e.g. 35000). Null/empty means no amount — only salary_type is shown.
   - `salary_type` (text, nullable): The salary period/type. One of: Per Month, Per Week, Per Day, Per Year, Per Project, Per Assignment, Per Visit, Per Camp, Per Sample, Per Farmer, Per Registration, Per Training, Per Survey, Fixed Amount, Negotiable, As Per Organization Norms, As Per Government Rules, Performance Based, Commission Based, Incentive Based, Stipend, Volunteer (No Honorarium), Other.
   - `salary_package_type` (text, nullable): The salary package inclusion type. One of: Including Incentive, T.A. & D.A., Excluding Incentive, T.A. & D.A., Including Incentive Only, Including T.A. & D.A. Only, Fixed Salary (No Additional Benefits), Other.
   - `salary_package_custom` (text, nullable): Custom package description shown when salary_package_type = 'Other'.

3. Data Safety
   - The existing `salary_honorarium` column is NOT removed or altered — it remains for backward compatibility. The new structured fields take priority in display logic.
   - No data loss. All additions are nullable with safe defaults.

4. Security
   - No RLS policy changes. Existing policies on rms_job_postings continue to govern access.
*/

ALTER TABLE public.rms_job_postings
  ADD COLUMN IF NOT EXISTS salary_amount         numeric(12,2),
  ADD COLUMN IF NOT EXISTS salary_type           text,
  ADD COLUMN IF NOT EXISTS salary_package_type   text,
  ADD COLUMN IF NOT EXISTS salary_package_custom text;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260714163628', 'rms_salary_configuration_fields', 2)
ON CONFLICT (version) DO NOTHING;

COMMIT;

