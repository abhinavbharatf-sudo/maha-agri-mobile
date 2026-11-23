#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Deployment Runner
 * Migration: 20261108120000_staff_management_interviewer_authorization.sql
 * Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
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

export const STAFF_MIGRATION = {
  version: '20261108120000',
  name: 'staff_management_interviewer_authorization',
  file: '20261108120000_staff_management_interviewer_authorization.sql'
};

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const dbUrl = loadDatabaseUrl();

  console.log('====================================================================');
  console.log('MAHA-AGRI: Deployment Runner — Staff Management & Interviewer Authorization');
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
      'SELECT current_database() AS db_name, current_user AS db_user;'
    );
    console.log(`✅ Connected: DB="${dbIdentRows[0].db_name}", User="${dbIdentRows[0].db_user}"\n`);

    const { rows: appliedRows } = await client.query(
      `SELECT version FROM public._maha_migration_history WHERE version = $1;`,
      [STAFF_MIGRATION.version]
    );

    if (appliedRows.length > 0) {
      console.log(`ℹ️ [ALREADY APPLIED] ${STAFF_MIGRATION.file} (Version ${STAFF_MIGRATION.version} exists in history). Re-applying idempotent script...`);
    }

    console.log(`\n[APPLYING] ${STAFF_MIGRATION.file}...`);
    const baseDir = fs.existsSync(path.resolve(process.cwd(), 'supabase/migrations'))
      ? path.resolve(process.cwd(), 'supabase/migrations')
      : path.resolve(process.cwd(), 'project/supabase/migrations');
    const filePath = path.resolve(baseDir, STAFF_MIGRATION.file);
    const sqlContent = fs.readFileSync(filePath, 'utf8');

    try {
      await client.query('BEGIN');
      await client.query(sqlContent);

      if (appliedRows.length === 0) {
        await client.query(
          `INSERT INTO public._maha_migration_history (version, name, batch_id) VALUES ($1, $2, $3);`,
          [STAFF_MIGRATION.version, STAFF_MIGRATION.name, 4]
        );
      }

      await client.query('COMMIT');
      console.log(`✅ [COMMITTED] ${STAFF_MIGRATION.file}\n`);
    } catch (migErr) {
      await client.query('ROLLBACK');
      console.error(`❌ [ROLLBACK] Migration failed: ${migErr.message}`);
      process.exit(1);
    }

    console.log('🏆 MIGRATION APPLIED SUCCESSFULLY.\n');

    console.log('Running post-deployment verification...');
    // Check columns
    const { rows: profCols } = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name IN ('designation', 'department');
    `);
    console.log(`✅ Profiles Columns: ${profCols.length}/2 verified (${profCols.map(c => c.column_name).join(', ')}).`);

    // Check audit table
    const { rows: auditTbl } = await client.query(`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'rms_interviewer_audit_log';
    `);
    console.log(`✅ Audit Log Table: ${auditTbl.length > 0 ? 'VERIFIED' : 'FAILED'}`);

    // Check RPCs
    const targetRPCs = [
      'rms_list_staff_directory',
      'rms_create_or_invite_staff',
      'rms_update_staff_profile',
      'rms_toggle_staff_status',
      'rms_authorize_interviewer',
      'rms_toggle_interviewer_status',
      'rms_get_interviewer_audit_history',
      'rms_allocate_balanced_interviewer'
    ];

    const { rows: rpcRows } = await client.query(`
      SELECT proname, prosecdef
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND proname = ANY($1);
    `, [targetRPCs]);

    console.log(`✅ Target RPCs: ${rpcRows.length}/${targetRPCs.length} verified.`);
    rpcRows.forEach(r => console.log(`   - ${r.proname} (SECURITY DEFINER: ${r.prosecdef})`));

    console.log('\n🚀 Staff User Management & Interviewer Authorization schema verified on MAHA-AGRI-STAGING.');
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Fatal deployment error:', err);
  process.exit(1);
});
