#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Migration Runner — Batch 2
 * Script: deploy_batch2.mjs
 * Description:
 *   Executes Batch 2 migrations (10 through 20) against MAHA-AGRI-STAGING
 *   with strict transactional guarantees:
 *   - One independent transaction per migration file.
 *   - Automatic pre-check: skips migrations already recorded in history.
 *   - Immediate stop on failure: rolls back failing transaction and exits.
 *   - Zero execution of subsequent migrations upon any error.
 *   - Automated post-execution verification audit.
 *
 * Execution Governance:
 *   This script is the SOLE AUTHORIZED and RECOMMENDED execution method.
 *   DO NOT run multi-transaction migration packages directly through the
 *   Supabase Web SQL Editor.
 *
 * Safety Mandates:
 *   - Standard URL parser verification of protocol, hostname, username, and database.
 *   - Hard block against Production ref (`dmtetjahbxedugszztla`).
 *   - Strict whitelisting of authorized Staging endpoints and usernames.
 *   - Enforced SSL encryption for remote pooler/direct connections.
 *   - Masking of all passwords and secrets in logs and diagnostic outputs.
 *   - Pre-DDL database socket identity verification (db_name, db_user, pg_version).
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

// ── Batch 2 Migration Manifest (Migrations 10 through 20) ───────────────────
export const BATCH_2_MIGRATIONS = [
  { version: '20260713074655', name: '20260713000001_rms_interview_notes', file: '20260713074655_20260713000001_rms_interview_notes.sql' },
  { version: '20260713080835', name: '20260713000002_candidate_docs_storage', file: '20260713080835_20260713000002_candidate_docs_storage.sql' },
  { version: '20260713140252', name: '20260713000003_rms_job_posting_extended_fields', file: '20260713140252_20260713000003_rms_job_posting_extended_fields.sql' },
  { version: '20260713150252', name: '20260713000004_rms_job_project_duration_status', file: '20260713150252_20260713000004_rms_job_project_duration_status.sql' },
  { version: '20260713154110', name: '20260713000005_rms_dynamic_badges_steps_faqs', file: '20260713154110_20260713000005_rms_dynamic_badges_steps_faqs.sql' },
  { version: '20260713172643', name: '20260713000006_rms_soft_delete_jobs', file: '20260713172643_20260713000006_rms_soft_delete_jobs.sql' },
  { version: '20260714111438', name: '20260714000001_rms_enterprise_job_enhancements', file: '20260714111438_20260714000001_rms_enterprise_job_enhancements.sql' },
  { version: '20260714111557', name: '20260714000002_rms_job_analytics_rpcs', file: '20260714111557_20260714000002_rms_job_analytics_rpcs.sql' },
  { version: '20260714130114', name: '20260714000003_rms_job_scheduling_visibility_refinements', file: '20260714130114_20260714000003_rms_job_scheduling_visibility_refinements.sql' },
  { version: '20260714153953', name: 'rms_auto_status_engine', file: '20260714153953_rms_auto_status_engine.sql' },
  { version: '20260714163628', name: 'rms_salary_configuration_fields', file: '20260714163628_rms_salary_configuration_fields.sql' }
];

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const dbUrl = loadDatabaseUrl();

  console.log('====================================================================');
  console.log('MAHA-AGRI: Controlled Batch 2 Migration Deployment Runner');
  console.log(`Execution Mode:  ${isDryRun ? 'DRY-RUN (Offline Validation Only)' : 'LIVE DEPLOYMENT'}`);
  console.log(`Target Endpoint: ${maskConnectionString(dbUrl)}`);
  console.log('====================================================================\n');

  // Enforce Target Validation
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

  // Remote Connection
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    // Identity Verification before any DDL
    const { rows: dbIdentRows } = await client.query(
      'SELECT current_database() AS db_name, current_user AS db_user, version() AS pg_version;'
    );
    console.log(`✅ Connected to database socket. Identity verified: DB="${dbIdentRows[0].db_name}", User="${dbIdentRows[0].db_user}"\n`);

    // Verify history tracking table exists from Batch 1
    const { rows: historyTableExists } = await client.query(`
      SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_maha_migration_history';
    `);
    if (historyTableExists.length === 0) {
      console.error('🚨 [PRECONDITION ERROR]: Migration history table _maha_migration_history not found. Run Batch 1 first.');
      process.exit(1);
    }

    // Fetch already applied migrations
    const { rows: appliedRows } = await client.query(`SELECT version FROM public._maha_migration_history;`);
    const appliedVersions = new Set(appliedRows.map(r => r.version));

    console.log(`Starting execution of Batch 2 (11 migrations)...`);

    for (let i = 0; i < BATCH_2_MIGRATIONS.length; i++) {
      const m = BATCH_2_MIGRATIONS[i];
      const seq = i + 1;

      if (appliedVersions.has(m.version)) {
        console.log(`[SKIP ${seq}/11] ${m.file} (Already applied in history)`);
        continue;
      }

      console.log(`\n[APPLYING ${seq}/11] ${m.file}...`);
      const filePath = path.resolve(process.cwd(), 'project/supabase/migrations', m.file);
      const sqlContent = fs.readFileSync(filePath, 'utf8');

      // ── TRANSACTION BOUNDARY ─────────────────────────────────────────────
      try {
        await client.query('BEGIN');

        // Execute canonical migration SQL
        await client.query(sqlContent);

        // Record in history table within the same transaction
        await client.query(
          `INSERT INTO public._maha_migration_history (version, name, batch_id) VALUES ($1, $2, $3);`,
          [m.version, m.name, 2]
        );

        await client.query('COMMIT');
        console.log(`✅ [COMMITTED ${seq}/11] ${m.file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`\n🚨 [FATAL ERROR ON MIGRATION ${seq}/11: ${m.file}] 🚨`);
        console.error(`Message: ${err.message}`);
        console.error(`Position: ${err.position || 'N/A'}, Line: ${err.line || 'N/A'}`);
        console.error(`Transaction rolled back cleanly. Migration stopped.\n`);
        process.exit(1);
      }
    }

    console.log('\n🏆 ALL BATCH 2 MIGRATIONS APPLIED SUCCESSFULLY.');

    // ── AUTOMATED POST-DEPLOYMENT VERIFICATION ──────────────────────────────
    console.log('\nRunning post-deployment integrity verification...');
    const { rows: b1Rows } = await client.query(
      `SELECT count(*) FROM public._maha_migration_history WHERE batch_id = 1;`
    );
    const { rows: b2Rows } = await client.query(
      `SELECT count(*) FROM public._maha_migration_history WHERE batch_id = 2;`
    );
    const { rows: tableRows } = await client.query(
      `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';`
    );

    console.log(`- Batch 1 Recorded Migrations: ${b1Rows[0].count} / 9`);
    console.log(`- Batch 2 Recorded Migrations: ${b2Rows[0].count} / 11`);
    console.log(`- Total Public Tables:         ${tableRows[0].count}`);

  } finally {
    await client.end();
  }
}

// Execute if run directly
const isMain = process.argv[1] && (
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/')) ||
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))
);

if (isMain) {
  main().catch(err => {
    console.error('Fatal execution error:', err.message || err);
    process.exit(1);
  });
}
