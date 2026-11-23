#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Verification Runner — Batch 2
 * Script: verify_batch2.mjs
 * Description:
 *   Performs comprehensive read-only architectural verification on MAHA-AGRI-STAGING:
 *   - 20 migration history records (Batch 1: 9, Batch 2: 11)
 *   - 5 new public domain tables (rms_application_notes, rms_job_badges, rms_recruitment_steps, rms_job_faqs, rms_job_analytics)
 *   - Total 46 public tables (45 domain + _maha_migration_history)
 *   - RLS enablement on all 5 new tables
 *   - Storage bucket candidate-docs and storage policies
 *   - Extended job posting and interview slot columns
 *   - 9 new/updated functions and triggers
 * ============================================================================
 */

import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, maskConnectionString } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`🚨 [VERIFICATION BLOCKED]: ${validation.error}`);
  process.exit(1);
}

console.log('====================================================================');
console.log('MAHA-AGRI: Batch 2 Comprehensive Architectural Verification');
console.log(`Target Database: ${maskConnectionString(dbUrl)}`);
console.log('====================================================================\n');

async function runVerification() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    // 1. History Verification
    console.log('=== 1. MIGRATION HISTORY (public._maha_migration_history) ===');
    const { rows: historyRows } = await client.query(`
      SELECT version, name, batch_id, applied_at
      FROM public._maha_migration_history
      ORDER BY version;
    `);
    console.table(historyRows);

    const b1Count = historyRows.filter(r => r.batch_id === 1).length;
    const b2Count = historyRows.filter(r => r.batch_id === 2).length;
    console.log(`Batch 1 Migrations: ${b1Count} / 9`);
    console.log(`Batch 2 Migrations: ${b2Count} / 11`);
    console.log(`Total Recorded:     ${historyRows.length} / 20`);

    // 2. Batch 2 Tables Audit
    console.log('\n=== 2. BATCH 2 NEW TABLES AUDIT ===');
    const expectedBatch2Tables = [
      'rms_application_notes',
      'rms_job_badges',
      'rms_recruitment_steps',
      'rms_job_faqs',
      'rms_job_analytics'
    ];

    const { rows: actualTableRows } = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `);
    const actualTableSet = new Set(actualTableRows.map(r => r.table_name));

    const b2Status = expectedBatch2Tables.map(t => ({
      table_name: t,
      exists: actualTableSet.has(t) ? '✅ PRESENT' : '❌ MISSING'
    }));
    console.table(b2Status);
    console.log(`Total Public Tables: ${actualTableRows.length} (45 Domain + _maha_migration_history)`);

    // 3. Storage Bucket & Policies Audit
    console.log('\n=== 3. STORAGE BUCKET & POLICIES AUDIT ===');
    const { rows: bucketRows } = await client.query(`
      SELECT id, name, public, file_size_limit, allowed_mime_types
      FROM storage.buckets
      WHERE id = 'candidate-docs';
    `);
    console.table(bucketRows);

    const { rows: storagePolicyRows } = await client.query(`
      SELECT policyname, cmd, roles, qual, with_check
      FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname IN ('candidate_docs_insert', 'candidate_docs_select');
    `);
    console.table(storagePolicyRows);

    // 4. Extended Columns Audit
    console.log('\n=== 4. EXTENDED COLUMNS AUDIT ===');
    const { rows: columnRows } = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable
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
    `);
    console.table(columnRows);

    // 5. RLS State & Policies Audit on Batch 2 Tables
    console.log('\n=== 5. ROW LEVEL SECURITY (RLS) ON BATCH 2 TABLES ===');
    const { rows: rlsRows } = await client.query(`
      SELECT tablename, rowsecurity AS rls_enabled
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename = ANY($1)
      ORDER BY tablename;
    `, [expectedBatch2Tables]);
    console.table(rlsRows);

    const { rows: b2PolicyRows } = await client.query(`
      SELECT tablename, policyname, roles, cmd, qual AS using_expr, with_check AS with_check_expr
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = ANY($1)
      ORDER BY tablename, policyname;
    `, [expectedBatch2Tables]);
    console.table(b2PolicyRows);

    // 6. Batch 2 Functions & Trigger Audit
    console.log('\n=== 6. BATCH 2 FUNCTIONS & TRIGGERS AUDIT ===');
    const { rows: procRows } = await client.query(`
      SELECT 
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
    `);
    console.table(procRows);

    const { rows: trgRows } = await client.query(`
      SELECT event_object_table, trigger_name, event_manipulation, action_timing
      FROM information_schema.triggers
      WHERE event_object_table = 'rms_job_postings' AND trigger_name = 'trg_ensure_job_analytics';
    `);
    console.table(trgRows);

  } finally {
    await client.end();
  }
}

runVerification().catch(err => {
  console.error('Verification error:', err);
  process.exit(1);
});
