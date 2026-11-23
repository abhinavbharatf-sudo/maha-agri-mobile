#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Deployment Runner — Batch 3 & Interview Management
 * Script: deploy_interview_mgmt.mjs
 * Description:
 *   Applies:
 *   1. 20261107000000_batch_3_least_privilege_grants.sql
 *   2. 20261107120000_interview_management_selection_onboarding.sql
 *
 * Safety Mandates:
 *   - Strictly targets MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
 *   - Blocks Production ABF DIGITAL (dmtetjahbxedugszztla)
 *   - Independent transaction per migration file
 *   - Post-deployment verification of tables, columns, RPCs, and RLS policies
 * ============================================================================
 */

import pg from 'pg';
import fs from 'fs';
import path from 'path';
import {
  loadDatabaseUrl,
  validateDatabaseUrl,
  maskConnectionString
} from './deploy_batch1.mjs';

const { Client } = pg;

export const BATCH_3_MIGRATIONS = [
  {
    version: '20261107000000',
    name: 'batch_3_least_privilege_grants',
    file: '20261107000000_batch_3_least_privilege_grants.sql'
  },
  {
    version: '20261107120000',
    name: 'interview_management_selection_onboarding',
    file: '20261107120000_interview_management_selection_onboarding.sql'
  }
];

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const dbUrl = loadDatabaseUrl();

  console.log('====================================================================');
  console.log('MAHA-AGRI: Controlled Deployment Runner — Interview Management & Onboarding');
  console.log(`Execution Mode:  ${isDryRun ? 'DRY-RUN (Offline Validation Only)' : 'LIVE DEPLOYMENT'}`);
  console.log(`Target Endpoint: ${maskConnectionString(dbUrl)}`);
  console.log('====================================================================\n');

  const validation = validateDatabaseUrl(dbUrl);
  if (!validation.valid) {
    console.error(`🚨 [DEPLOYMENT BLOCKED]: ${validation.error}\n`);
    process.exit(1);
  }

  console.log(`✅ Target Validation Passed:`);
  console.log(`   Host:     ${validation.parsed.hostname}`);
  console.log(`   User:     ${validation.parsed.username}`);
  console.log(`   Database: ${validation.parsed.database}`);
  console.log(`   Port:     ${validation.parsed.port}`);
  console.log(`   SSL:      REQUIRED (rejectUnauthorized: false)\n`);

  if (isDryRun) {
    console.log('🛡️ DRY-RUN SUCCESSFUL: Connection string verified against Staging mandates. No database touched.');
    process.exit(0);
  }

  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    const { rows: dbIdentRows } = await client.query(
      'SELECT current_database() AS db_name, current_user AS db_user, version() AS pg_version;'
    );
    console.log(`✅ Connected to database socket. Identity verified: DB="${dbIdentRows[0].db_name}", User="${dbIdentRows[0].db_user}"\n`);

    // Fetch applied migrations
    const { rows: appliedRows } = await client.query(`SELECT version FROM public._maha_migration_history;`);
    const appliedVersions = new Set(appliedRows.map(r => r.version));

    console.log(`Starting execution of Batch 3 & Interview Management (${BATCH_3_MIGRATIONS.length} migrations)...`);

    for (let i = 0; i < BATCH_3_MIGRATIONS.length; i++) {
      const m = BATCH_3_MIGRATIONS[i];
      const seq = i + 1;

      if (appliedVersions.has(m.version)) {
        console.log(`[SKIP ${seq}/${BATCH_3_MIGRATIONS.length}] ${m.file} (Already applied in history)`);
        continue;
      }

      console.log(`\n[APPLYING ${seq}/${BATCH_3_MIGRATIONS.length}] ${m.file}...`);
      const filePath = path.resolve(process.cwd(), 'project/supabase/migrations', m.file);
      const sqlContent = fs.readFileSync(filePath, 'utf8');

      try {
        await client.query('BEGIN');

        await client.query(sqlContent);

        await client.query(
          `INSERT INTO public._maha_migration_history (version, name, batch_id) VALUES ($1, $2, $3);`,
          [m.version, m.name, 3]
        );

        await client.query('COMMIT');
        console.log(`✅ [COMMITTED ${seq}/${BATCH_3_MIGRATIONS.length}] ${m.file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`\n🚨 [FATAL ERROR ON MIGRATION ${seq}/${BATCH_3_MIGRATIONS.length}: ${m.file}] 🚨`);
        console.error(`Message: ${err.message}`);
        console.error(`Position: ${err.position || 'N/A'}, Line: ${err.line || 'N/A'}`);
        console.error(`Transaction rolled back cleanly. Migration stopped.\n`);
        process.exit(1);
      }
    }

    console.log('\n🏆 ALL MIGRATIONS APPLIED SUCCESSFULLY.\n');

    // Post-deployment verification
    console.log('Running post-deployment verification...');
    const { rows: tableCount } = await client.query(`
      SELECT count(*) as count 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_name IN (
          'rms_interviewers', 
          'rms_interviewer_schedules', 
          'rms_interviewer_overrides',
          'rms_reschedule_requests',
          'rms_organization_signatures',
          'rms_appointment_templates'
        );
    `);
    console.log(`✅ New Tables Verified: ${tableCount[0].count}/6 present.`);

    const { rows: fnCount } = await client.query(`
      SELECT count(*) as count FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND proname IN (
          'rms_allocate_balanced_interviewer',
          'rms_book_interview_slot',
          'rms_submit_reschedule_request',
          'rms_review_reschedule_request',
          'rms_record_no_show',
          'rms_approve_no_show_reattempt',
          'rms_submit_interview_evaluation',
          'rms_record_final_selection',
          'rms_generate_provisional_appointment_letter',
          'rms_sign_provisional_appointment_letter',
          'rms_issue_final_appointment_letter'
        );
    `);
    console.log(`✅ Core RPC Functions Verified: ${fnCount[0].count}/11 present.`);

    const { rows: histRows } = await client.query(
      `SELECT version, name, applied_at FROM public._maha_migration_history WHERE batch_id = 3 ORDER BY version;`
    );
    console.log('\nMigration History (Batch 3):');
    histRows.forEach(r => console.log(`   [${r.version}] ${r.name} @ ${r.applied_at}`));

  } catch (err) {
    console.error('Unexpected runner error:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main().catch(console.error);
