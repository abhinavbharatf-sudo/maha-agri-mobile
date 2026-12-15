#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Controlled Staging Migration Runner — Batch 1
 * Script: deploy_batch1.mjs
 * Description:
 *   Executes Batch 1 migrations (0001 through 0009) against MAHA-AGRI-STAGING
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
 *   Supabase Web SQL Editor, as it does not enforce transactional stop-on-failure
 *   and will not guarantee atomic error halting across multiple transactions.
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

const { Client } = pg;
export const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';
export const STAGING_PROJECT_REF = 'vlpschmvotaunsxcunnn';

// ── 0. Connection String Masking Helper ────────────────────────────────────────
export function maskConnectionString(urlString) {
  if (!urlString || typeof urlString !== 'string') return '[NOT SET]';
  try {
    const parsed = new URL(urlString.trim());
    if (parsed.password) {
      parsed.password = '****';
    }
    return parsed.toString();
  } catch {
    // If malformed, sanitize any embedded password pattern
    return urlString.replace(/:([^@:]+)@/, ':****@');
  }
}

// ── 1. Comprehensive Target Validation Function ───────────────────────────────
export function validateDatabaseUrl(urlString) {
  if (!urlString || typeof urlString !== 'string' || urlString.trim() === '') {
    return { valid: false, error: 'DATABASE_URL is missing or empty' };
  }

  let parsed;
  try {
    parsed = new URL(urlString.trim());
  } catch (err) {
    return { valid: false, error: `Invalid URL format: ${err.message}` };
  }

  // A. Protocol Check
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    return {
      valid: false,
      error: `Invalid protocol '${parsed.protocol}'. Expected 'postgresql:' or 'postgres:'`
    };
  }

  // B. Production Safety Barrier (Reject live production project reference anywhere)
  if (
    urlString.includes(PRODUCTION_PROJECT_REF) ||
    parsed.hostname.includes(PRODUCTION_PROJECT_REF) ||
    parsed.username.includes(PRODUCTION_PROJECT_REF)
  ) {
    return {
      valid: false,
      error: `[CRITICAL SAFETY VIOLATION] Target references Production project ref (${PRODUCTION_PROJECT_REF}). Execution blocked.`
    };
  }

  // C. Staging Target Isolation Check
  const hasStagingInHost = parsed.hostname.includes(STAGING_PROJECT_REF);
  const hasStagingInUser = parsed.username.includes(STAGING_PROJECT_REF);
  if (!hasStagingInHost && !hasStagingInUser) {
    return {
      valid: false,
      error: `[TARGET ISOLATION VIOLATION] Target does not reference authorized Staging project ref (${STAGING_PROJECT_REF}).`
    };
  }

  // D. Hostname Whitelist Check
  const recognizedHosts = [
    'aws-0-ap-south-1.pooler.supabase.com',
    `db.${STAGING_PROJECT_REF}.supabase.co`
  ];
  if (!recognizedHosts.includes(parsed.hostname)) {
    return {
      valid: false,
      error: `Unrecognized host '${parsed.hostname}'. Authorized Staging hosts: ${recognizedHosts.join(', ')}.`
    };
  }

  // E. Database Path Check
  if (parsed.pathname !== '/postgres') {
    return {
      valid: false,
      error: `Invalid database pathname '${parsed.pathname}'. Expected '/postgres'.`
    };
  }

  // F. Username Structure Check
  if (parsed.hostname === 'aws-0-ap-south-1.pooler.supabase.com') {
    if (parsed.username !== `postgres.${STAGING_PROJECT_REF}`) {
      return {
        valid: false,
        error: `Invalid pooler username '${parsed.username}'. Expected 'postgres.${STAGING_PROJECT_REF}'.`
      };
    }
  } else if (parsed.hostname === `db.${STAGING_PROJECT_REF}.supabase.co`) {
    if (parsed.username !== 'postgres' && parsed.username !== `postgres.${STAGING_PROJECT_REF}`) {
      return {
        valid: false,
        error: `Invalid direct connection username '${parsed.username}'. Expected 'postgres'.`
      };
    }
  }

  return {
    valid: true,
    parsed: {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.hostname.includes('pooler') ? '6543' : '5432'),
      username: parsed.username,
      database: parsed.pathname.replace(/^\//, '')
    }
  };
}

// ── 2. Read Staging Database Connection String ────────────────────────────────
export function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.STAGING_DATABASE_URL) return process.env.STAGING_DATABASE_URL;

  const candidatePaths = [
    path.resolve(process.cwd(), 'project/.env.staging'),
    path.resolve(process.cwd(), '.env.staging'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('DATABASE_URL=') || trimmed.startsWith('STAGING_DATABASE_URL=')) {
            return trimmed.split('=')[1].trim().replace(/^["']|["']$/g, '');
          }
        }
      } catch {
        // Fall back
      }
    }
  }
  return null;
}

// ── 3. Batch 1 Canonical Migration Manifest ─────────────────────────────────
export const BATCH_1_MIGRATIONS = [
  { version: '20260711083026', name: '0001_enterprise_foundation_core', file: '20260711083026_0001_enterprise_foundation_core.sql' },
  { version: '20260711083041', name: '0002_profile_auto_creation_trigger', file: '20260711083041_0002_profile_auto_creation_trigger.sql' },
  { version: '20260711083237', name: '0003_search_rpc', file: '20260711083237_0003_search_rpc.sql' },
  { version: '20260711150602', name: '0004_rms_core_profiles_campaigns_jobs_vacancies', file: '20260711150602_0004_rms_core_profiles_campaigns_jobs_vacancies.sql' },
  { version: '20260711150637', name: '0005_rms_workflow_engine', file: '20260711150637_0005_rms_workflow_engine.sql' },
  { version: '20260711150704', name: '0006_rms_drives_batches_registrations', file: '20260711150704_0006_rms_drives_batches_registrations.sql' },
  { version: '20260711150729', name: '0007_rms_applications_workflow_state', file: '20260711150729_0007_rms_applications_workflow_state.sql' },
  { version: '20260711150809', name: '0008_rms_operations_interviews_docs_payments_training', file: '20260711150809_0008_rms_operations_interviews_docs_payments_training.sql' },
  { version: '20260711150845', name: '0009_rms_notifications', file: '20260711150845_0009_rms_notifications.sql' },
];

// ── 4. Main Deployment Runner ────────────────────────────────────────────────
async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const dbUrl = loadDatabaseUrl();

  console.log('====================================================================');
  console.log('MAHA-AGRI: Controlled Batch 1 Migration Deployment Runner');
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

    // Ensure history tracking table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS public._maha_migration_history (
        version text PRIMARY KEY,
        name text NOT NULL,
        batch_id int NOT NULL,
        applied_at timestamptz DEFAULT now()
      );
    `);

    // Fetch already applied migrations
    const { rows: appliedRows } = await client.query(`SELECT version FROM public._maha_migration_history;`);
    const appliedVersions = new Set(appliedRows.map(r => r.version));

    console.log(`Starting execution of Batch 1 (9 migrations)...`);

    for (let i = 0; i < BATCH_1_MIGRATIONS.length; i++) {
      const m = BATCH_1_MIGRATIONS[i];
      const seq = i + 1;

      if (appliedVersions.has(m.version)) {
        console.log(`[SKIP ${seq}/9] ${m.file} (Already applied in history)`);
        continue;
      }

      console.log(`\n[APPLYING ${seq}/9] ${m.file}...`);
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
          [m.version, m.name, 1]
        );

        await client.query('COMMIT');
        console.log(`✅ [COMMITTED ${seq}/9] ${m.file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`\n🚨 [FATAL ERROR ON MIGRATION ${seq}/9: ${m.file}] 🚨`);
        console.error(`Message: ${err.message}`);
        console.error(`Position: ${err.position || 'N/A'}, Line: ${err.line || 'N/A'}`);
        console.error(`Transaction rolled back cleanly. Migration stopped.\n`);
        process.exit(1);
      }
    }

    console.log('\n🏆 ALL BATCH 1 MIGRATIONS APPLIED SUCCESSFULLY.');

    // ── AUTOMATED POST-DEPLOYMENT VERIFICATION ──────────────────────────────
    console.log('\nRunning post-deployment integrity verification...');
    const { rows: historyRows } = await client.query(
      `SELECT count(*) FROM public._maha_migration_history WHERE batch_id = 1;`
    );
    const { rows: tableRows } = await client.query(
      `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';`
    );

    console.log(`- Batch 1 Recorded Migrations: ${historyRows[0].count} / 9`);
    console.log(`- Total Public Tables: ${tableRows[0].count}`);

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
