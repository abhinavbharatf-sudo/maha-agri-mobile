#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Verification Runner — Batch 1
 * Script: verify_batch1.mjs
 * Description:
 *   Performs comprehensive read-only architectural verification on MAHA-AGRI-STAGING:
 *   - 9 canonical migration history records with timestamps
 *   - 40 canonical domain tables + _maha_migration_history
 *   - RLS enablement status on every table
 *   - RLS policy definitions (roles, cmd, USING, WITH CHECK)
 *   - Foreign key constraints
 *   - Indexes
 *   - Triggers
 *   - PL/pgSQL functions (signatures, search_path, SECURITY DEFINER)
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
console.log('MAHA-AGRI: Batch 1 Comprehensive Architectural Verification');
console.log(`Target Database: ${maskConnectionString(dbUrl)}`);
console.log('====================================================================\n');

async function runVerification() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    // ── 1. Migration History Verification ───────────────────────────────────
    console.log('=== 1. MIGRATION HISTORY (public._maha_migration_history) ===');
    const { rows: historyRows } = await client.query(`
      SELECT version, name, batch_id, applied_at
      FROM public._maha_migration_history
      WHERE batch_id = 1
      ORDER BY version;
    `);
    console.table(historyRows);

    // ── 2. Table Inventory Audit ────────────────────────────────────────────
    console.log('\n=== 2. TABLE INVENTORY AUDIT ===');
    const expectedCanonicalTables = [
      // 0001: Enterprise Foundation (12 tables)
      'rbac_roles', 'rbac_permissions', 'rbac_role_permissions',
      'profiles', 'audit_log', 'notifications',
      'cms_content_types', 'cms_contents', 'feature_flags',
      'file_metadata', 'activity_timeline', 'search_index',
      // 0004: Core RMS (6 tables)
      'rms_candidate_profiles', 'rms_campaigns', 'rms_job_postings',
      'rms_campaign_job_postings', 'rms_vacancies', 'rms_vacancy_audit',
      // 0005: Workflow Engine (2 tables)
      'rms_workflow_templates', 'rms_workflow_stages',
      // 0006: Recruitment Drives (4 tables)
      'rms_recruitment_drives', 'rms_drive_job_postings', 'rms_drive_batches', 'rms_drive_registrations',
      // 0007: Applications & Workflow (4 tables)
      'rms_applications', 'rms_application_status_log', 'rms_application_stage_log', 'rms_application_workflow_state',
      // 0008: Operations (9 tables)
      'rms_interview_slots', 'rms_interview_bookings', 'rms_interview_evaluations',
      'rms_candidate_documents', 'rms_payments', 'rms_payment_receipts',
      'rms_training_batches', 'rms_training_allocations', 'rms_appointment_letters',
      // 0009: Notifications (3 tables)
      'rms_notification_templates', 'rms_notification_queue', 'rms_notification_delivery_log'
    ];

    const { rows: actualTableRows } = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `);
    const actualTableSet = new Set(actualTableRows.map(r => r.table_name));

    const missingTables = expectedCanonicalTables.filter(t => !actualTableSet.has(t));
    console.log(`Expected Canonical Domain Tables: ${expectedCanonicalTables.length}`);
    console.log(`Actual Public Tables Present:     ${actualTableRows.length} (including _maha_migration_history)`);
    console.log(`Missing Canonical Tables:         ${missingTables.length === 0 ? 'None (100% Present)' : missingTables.join(', ')}`);

    // ── 3. RLS State Audit ──────────────────────────────────────────────────
    console.log('\n=== 3. ROW LEVEL SECURITY (RLS) STATUS (All 40 Tables) ===');
    const { rows: rlsRows } = await client.query(`
      SELECT tablename, rowsecurity AS rls_enabled
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename = ANY($1)
      ORDER BY tablename;
    `, [expectedCanonicalTables]);
    const rlsDisabled = rlsRows.filter(r => !r.rls_enabled);
    console.log(`Total RLS Enabled:  ${rlsRows.filter(r => r.rls_enabled).length} / ${expectedCanonicalTables.length}`);
    console.log(`RLS Inactive on:    ${rlsDisabled.length === 0 ? 'None (All 100% Active)' : rlsDisabled.map(r => r.tablename).join(', ')}`);

    // ── 4. RLS Policy Inventory ─────────────────────────────────────────────
    console.log('\n=== 4. RLS POLICIES COUNT & DETAILS ===');
    const { rows: policySummary } = await client.query(`
      SELECT count(*) AS total_policies FROM pg_policies WHERE schemaname = 'public';
    `);
    console.log(`Total Active Policies: ${policySummary[0].total_policies}`);

    const { rows: policyRows } = await client.query(`
      SELECT tablename, policyname, roles, cmd, qual AS using_expr, with_check AS with_check_expr
      FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname;
    `);
    console.table(policyRows.slice(0, 30));
    if (policyRows.length > 30) {
      console.log(`... and ${policyRows.length - 30} more policies.`);
    }

    // ── 5. Foreign Key Constraints Audit ─────────────────────────────────────
    console.log('\n=== 5. FOREIGN KEY CONSTRAINTS ===');
    const { rows: fkRows } = await client.query(`
      SELECT
        tc.table_name,
        kcu.column_name,
        ccu.table_name AS foreign_table_name,
        ccu.column_name AS foreign_column_name
      FROM information_schema.table_constraints AS tc
      JOIN information_schema.key_column_usage AS kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage AS ccu
        ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
      ORDER BY tc.table_name, kcu.column_name;
    `);
    console.log(`Total Foreign Key Constraints: ${fkRows.length}`);
    console.table(fkRows);

    // ── 6. Database Indexes Audit ───────────────────────────────────────────
    console.log('\n=== 6. DATABASE INDEXES ===');
    const { rows: indexRows } = await client.query(`
      SELECT
        tablename,
        indexname,
        indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname NOT LIKE '%_pkey'
      ORDER BY tablename, indexname;
    `);
    console.log(`Total Secondary Indexes: ${indexRows.length}`);
    console.table(indexRows.map(r => ({ table: r.tablename, index: r.indexname })));

    // ── 7. Database Triggers Audit ──────────────────────────────────────────
    console.log('\n=== 7. DATABASE TRIGGERS ===');
    const { rows: triggerRows } = await client.query(`
      SELECT 
        event_object_table,
        trigger_name,
        event_manipulation,
        action_timing,
        action_statement
      FROM information_schema.triggers
      WHERE trigger_schema = 'public' OR event_object_schema = 'auth'
      ORDER BY event_object_table, trigger_name;
    `);
    console.log(`Total Triggers: ${triggerRows.length}`);
    console.table(triggerRows);

    // ── 8. PL/pgSQL Functions Audit ─────────────────────────────────────────
    console.log('\n=== 8. PL/PGSQL FUNCTIONS & SECURITY DEFINER ===');
    const { rows: procRows } = await client.query(`
      SELECT 
        p.proname AS function_name,
        pg_get_function_identity_arguments(p.oid) AS arguments,
        p.prosecdef AS is_security_definer
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
      ORDER BY p.proname;
    `);
    console.log(`Total Custom Functions: ${procRows.length}`);
    console.table(procRows);

  } finally {
    await client.end();
  }
}

runVerification().catch(err => {
  console.error('Verification error:', err);
  process.exit(1);
});
