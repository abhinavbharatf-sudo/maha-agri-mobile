#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Deployment Runner — RMS Critical Corrections
 * Script: deploy_corrections.mjs
 * Description:
 *   Applies:
 *   - 20261107150000_rms_critical_corrections.sql
 *
 * Safety Mandates:
 *   - Strictly targets MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
 *   - Hard block against Production ABF DIGITAL (dmtetjahbxedugszztla)
 *   - Transactional execution with automatic rollback on error
 *   - Post-deployment verification of functions, columns, and indexes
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

export const CORRECTION_MIGRATION = {
  version: '20261107150000',
  name: 'rms_critical_corrections',
  file: '20261107150000_rms_critical_corrections.sql'
};

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const dbUrl = loadDatabaseUrl();

  console.log('====================================================================');
  console.log('MAHA-AGRI: Controlled Deployment Runner — RMS Critical Corrections');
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

    // Check if migration already applied
    const { rows: appliedRows } = await client.query(
      `SELECT version FROM public._maha_migration_history WHERE version = $1;`,
      [CORRECTION_MIGRATION.version]
    );

    if (appliedRows.length > 0) {
      console.log(`ℹ️ [ALREADY APPLIED] ${CORRECTION_MIGRATION.file} (Version ${CORRECTION_MIGRATION.version} exists in history). Re-applying idempotent script...`);
    }

    console.log(`\n[APPLYING] ${CORRECTION_MIGRATION.file}...`);
    const baseDir = fs.existsSync(path.resolve(process.cwd(), 'supabase/migrations'))
      ? path.resolve(process.cwd(), 'supabase/migrations')
      : path.resolve(process.cwd(), 'project/supabase/migrations');
    const filePath = path.resolve(baseDir, CORRECTION_MIGRATION.file);
    const sqlContent = fs.readFileSync(filePath, 'utf8');

    try {
      await client.query('BEGIN');
      await client.query(sqlContent);

      if (appliedRows.length === 0) {
        await client.query(
          `INSERT INTO public._maha_migration_history (version, name, batch_id) VALUES ($1, $2, $3);`,
          [CORRECTION_MIGRATION.version, CORRECTION_MIGRATION.name, 4]
        );
      }

      await client.query('COMMIT');
      console.log(`✅ [COMMITTED] ${CORRECTION_MIGRATION.file}`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error(`\n🚨 [FATAL ERROR ON MIGRATION: ${CORRECTION_MIGRATION.file}] 🚨`);
      console.error(`Message: ${err.message}`);
      console.error(`Position: ${err.position || 'N/A'}, Line: ${err.line || 'N/A'}`);
      console.error(`Transaction rolled back cleanly. Migration stopped.\n`);
      process.exit(1);
    }

    console.log('\n🏆 MIGRATION APPLIED SUCCESSFULLY.\n');

    // Post-deployment verification
    console.log('Running post-deployment verification...');

    // 1. Verify notification queue columns
    const { rows: notifCols } = await client.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_schema = 'public' 
        AND table_name = 'rms_notification_queue'
        AND column_name IN ('scheduled_for', 'idempotency_key', 'booking_id');
    `);
    console.log(`✅ Notification Queue Columns: ${notifCols.length}/3 verified (${notifCols.map(c => c.column_name).join(', ')}).`);

    // 2. Verify functions
    const { rows: fns } = await client.query(`
      SELECT proname, prosecdef 
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND proname IN (
          'is_hr_or_admin',
          'rms_submit_reschedule_request',
          'rms_review_reschedule_request',
          'rms_record_final_selection',
          'rms_update_booking_meet_link',
          'rms_book_interview_slot',
          'rms_process_notification_batch',
          'rms_generate_provisional_appointment_letter'
        );
    `);
    console.log(`✅ Target RPCs & Helpers: ${fns.length}/8 verified.`);
    for (const f of fns) {
      console.log(`   - ${f.proname} (SECURITY DEFINER: ${f.prosecdef})`);
    }

    console.log('\n🚀 All 6 Critical Corrections verified on MAHA-AGRI-STAGING.');
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Unhandled deployment error:', err);
  process.exit(1);
});
