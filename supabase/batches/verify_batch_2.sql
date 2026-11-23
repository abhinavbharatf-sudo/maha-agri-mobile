-- ============================================================================
-- MAHA-AGRI STAGING: Batch 2 Comprehensive Read-Only Verification Script
-- Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
-- Safety: 100% READ-ONLY. Zero writes, zero mutations.
-- ============================================================================

-- ── 1. Migration History Audit (Batch 1: 9, Batch 2: 11 -> Total: 20) ───────
SELECT 
  '1. Migration History Audit' AS test_category,
  count(*) FILTER (WHERE batch_id = 1) AS batch_1_count,
  count(*) FILTER (WHERE batch_id = 2) AS batch_2_count,
  count(*) AS total_recorded,
  CASE 
    WHEN count(*) = 20 THEN 'PASS: Exactly 20 migrations recorded'
    ELSE 'FAIL: Expected 20 migrations, found ' || count(*)
  END AS status
FROM public._maha_migration_history;

SELECT version, name, batch_id, applied_at
FROM public._maha_migration_history
ORDER BY version;

-- ── 2. Batch 2 New Tables Audit (5 New Public Tables) ───────────────────────
WITH expected_batch2_tables(name) AS (
  VALUES 
    ('rms_application_notes'),
    ('rms_job_badges'),
    ('rms_recruitment_steps'),
    ('rms_job_faqs'),
    ('rms_job_analytics')
),
actual_tables AS (
  SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
)
SELECT 
  '2. Batch 2 Tables Audit' AS test_category,
  count(e.name) AS expected_count,
  count(a.table_name) AS found_count,
  CASE 
    WHEN count(e.name) = count(a.table_name) THEN 'PASS: All 5 Batch 2 tables present'
    ELSE 'FAIL: Missing tables'
  END AS status
FROM expected_batch2_tables e
LEFT JOIN actual_tables a ON a.table_name = e.name;

-- ── 3. Storage Bucket & Policies Audit ──────────────────────────────────────
SELECT 
  '3. Storage Bucket Audit' AS test_category,
  id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'candidate-docs';

SELECT 
  '3. Storage Policies Audit' AS test_category,
  policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
  AND policyname IN ('candidate_docs_insert', 'candidate_docs_select');

-- ── 4. Extended Columns Audit ───────────────────────────────────────────────
SELECT 
  '4. Extended Columns Audit' AS test_category,
  table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'rms_interview_slots' AND column_name = 'interviewer_name') OR
    (table_name = 'rms_job_postings' AND column_name IN (
      'total_vacancies', 'vacancies_per_district', 'vacancies_per_taluka',
      'min_age', 'max_age', 'salary_honorarium', 'recruitment_mode',
      'project_pdf_url', 'project_video_url', 'jd_pdf_url', 'project_overview',
      'project_duration', 'recruitment_status', 'acknowledgement_text',
      'project_pdf_enabled', 'project_video_enabled', 'is_trashed', 'trashed_at',
      'is_featured', 'is_urgent', 'sort_order', 'publish_date', 'closing_date',
      'application_close_date', 'never_close_applications', 'display_deadline_public',
      'salary_amount', 'salary_type', 'salary_package_type', 'salary_package_custom'
    ))
  )
ORDER BY table_name, column_name;

-- ── 5. RLS State & Policies Audit on Batch 2 Tables ─────────────────────────
SELECT 
  '5. Batch 2 RLS Audit' AS test_category,
  tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('rms_application_notes', 'rms_job_badges', 'rms_recruitment_steps', 'rms_job_faqs', 'rms_job_analytics')
ORDER BY tablename;

-- ── 6. Batch 2 Functions & Triggers Audit ───────────────────────────────────
SELECT 
  '6. Functions Audit' AS test_category,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  p.prosecdef AS is_security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'rms_auto_close_jobs', 'rms_job_stats', 'rms_bulk_job_status',
    'rms_bulk_archive_jobs', 'rms_bulk_restore_jobs', 'rms_ensure_job_analytics',
    'rms_increment_job_views', 'rms_increment_apply_clicks', 'rms_auto_update_job_statuses'
  )
ORDER BY p.proname;

SELECT 
  '6. Trigger Audit' AS test_category,
  event_object_table, trigger_name, event_manipulation, action_timing
FROM information_schema.triggers
WHERE event_object_table = 'rms_job_postings' AND trigger_name = 'trg_ensure_job_analytics';
