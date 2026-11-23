-- ============================================================================
-- MAHA-AGRI STAGING: Batch 1 Comprehensive Read-Only Verification Script
-- Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
-- Description:
--   Executes a multi-layer architectural audit verifying all 34 tables,
--   critical columns, foreign key constraints, indexes, RLS policies,
--   triggers, and migration history entries.
-- Safety: 100% READ-ONLY. Zero writes, zero mutations.
-- ============================================================================

-- ── 1. Migration History Audit (Must be exactly 9 entries for Batch 1) ───────
SELECT 
  '1. Migration History Audit' AS test_category,
  count(*) AS total_recorded,
  CASE 
    WHEN count(*) = 9 THEN 'PASS: Exactly 9 migrations recorded'
    ELSE 'FAIL: Expected 9 migrations, found ' || count(*)
  END AS status
FROM public._maha_migration_history
WHERE batch_id = 1;

-- Detailed history entries:
SELECT version, name, batch_id, applied_at
FROM public._maha_migration_history
WHERE batch_id = 1
ORDER BY version;

-- ── 2. Table Inventory Audit (All 34 Tables Created in Batch 1) ──────────────
WITH expected_tables(name) AS (
  VALUES 
    -- 0001: Enterprise Foundation (12 tables)
    ('rbac_roles'), ('rbac_permissions'), ('rbac_role_permissions'),
    ('profiles'), ('audit_log'), ('notifications'),
    ('cms_content_types'), ('cms_contents'), ('feature_flags'),
    ('file_metadata'), ('activity_timeline'), ('search_index'),
    -- 0004: Core RMS (6 tables)
    ('rms_candidate_profiles'), ('rms_campaigns'), ('rms_job_postings'),
    ('rms_campaign_job_postings'), ('rms_vacancies'), ('rms_vacancy_audit'),
    -- 0005: Workflow Engine (2 tables)
    ('rms_workflow_templates'), ('rms_workflow_stages'),
    -- 0006: Recruitment Drives (3 tables)
    ('rms_recruitment_drives'), ('rms_drive_batches'), ('rms_batch_candidates'),
    -- 0007: Applications & Workflow (2 tables)
    ('rms_applications'), ('rms_application_status_log'),
    -- 0008: Operations (6 tables)
    ('rms_interview_slots'), ('rms_interview_bookings'), ('rms_interview_evaluations'),
    ('rms_candidate_documents'), ('rms_payments'), ('rms_appointment_letters'),
    -- 0009: Notifications (3 tables)
    ('rms_notification_templates'), ('rms_notification_logs'), ('rms_channel_dispatch')
),
actual_tables AS (
  SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
)
SELECT 
  '2. Table Inventory Audit' AS test_category,
  count(e.name) AS expected_count,
  count(a.table_name) AS found_count,
  CASE 
    WHEN count(e.name) = count(a.table_name) THEN 'PASS: All 34 Batch 1 tables present'
    ELSE 'FAIL: Missing ' || (count(e.name) - count(a.table_name)) || ' tables'
  END AS status
FROM expected_tables e
LEFT JOIN actual_tables a ON a.table_name = e.name;

-- ── 3. Critical Column & Constraint Verification ─────────────────────────────
SELECT 
  '3. Critical Column Audit' AS test_category,
  table_name,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'rms_candidate_profiles' AND column_name IN ('id', 'user_id', 'candidate_id', 'mobile', 'full_name', 'state', 'profile_complete')) OR
    (table_name = 'rms_applications' AND column_name IN ('id', 'application_number', 'candidate_id', 'job_posting_id', 'status')) OR
    (table_name = 'rms_interview_slots' AND column_name IN ('id', 'job_posting_id', 'slot_date', 'slot_time', 'capacity', 'booked_count', 'status')) OR
    (table_name = 'rms_interview_bookings' AND column_name IN ('id', 'application_id', 'slot_id', 'booked_at', 'attendance_status'))
  )
ORDER BY table_name, column_name;

-- ── 4. Foreign Key Constraints Audit ─────────────────────────────────────────
SELECT
  '4. Foreign Key Audit' AS test_category,
  tc.table_name,
  kcu.column_name,
  ccu.table_schema AS foreign_table_schema,
  ccu.table_name AS foreign_table_name,
  ccu.column_name AS foreign_column_name
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
  ON ccu.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name IN ('profiles', 'rms_candidate_profiles', 'rms_applications', 'rms_interview_slots', 'rms_interview_bookings')
ORDER BY tc.table_name, kcu.column_name;

-- ── 5. Row Level Security (RLS) State Audit ──────────────────────────────────
SELECT 
  '5. RLS State Audit' AS test_category,
  tablename,
  rowsecurity AS rls_enabled,
  CASE WHEN rowsecurity = true THEN 'PASS: RLS Active' ELSE 'FAIL: RLS Inactive' END AS status
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles', 'rbac_roles', 'audit_log', 'notifications',
    'rms_candidate_profiles', 'rms_campaigns', 'rms_job_postings',
    'rms_applications', 'rms_interview_slots', 'rms_interview_bookings',
    'rms_payments', 'rms_candidate_documents'
  )
ORDER BY tablename;

-- ── 6. RLS Policy Inventory (Roles, Commands & Expressions) ─────────────────
SELECT 
  '6. Policy Inventory' AS test_category,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('profiles', 'rms_candidate_profiles', 'rms_applications', 'rms_interview_slots', 'rms_interview_bookings')
ORDER BY tablename, policyname;

-- ── 7. Triggers and Event Verification ───────────────────────────────────────
SELECT 
  '7. Trigger Audit' AS test_category,
  event_object_table,
  trigger_name,
  event_manipulation,
  action_timing
FROM information_schema.triggers
WHERE (trigger_schema = 'public' OR event_object_schema = 'auth')
  AND event_object_table IN ('users', 'profiles', 'rms_candidate_profiles', 'rms_applications', 'rms_job_postings')
ORDER BY event_object_table, trigger_name;

-- ── 8. PL/pgSQL Function Signature & Security Audit ──────────────────────────
SELECT 
  '8. Function Security Audit' AS test_category,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  p.prosecdef AS is_security_definer,
  CASE WHEN p.prosecdef = true THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'handle_new_user', 'bump_updated_at', 'search_entities',
    'rms_generate_candidate_id', 'rms_generate_application_number'
  )
ORDER BY p.proname;
