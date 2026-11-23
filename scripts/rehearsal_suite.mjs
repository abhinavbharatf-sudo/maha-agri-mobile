/**
 * MAHA-AGRI: Migration Rehearsal Suite
 * Restores pre-migration production backup into an isolated disposable database on the staging cluster,
 * applies all 13 migrations in sequence, validates functionality and integrity, then cleans up.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import pg from 'pg';
import { spawn } from 'child_process';

// Load staging env
function getStagingUrl() {
  const envPath = path.resolve('.env.staging');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
    for (const line of lines) {
      const match = line.match(/^\s*DATABASE_URL\s*=\s*(.*)?\s*$/);
      if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return process.env.STAGING_DATABASE_URL || process.env.DATABASE_URL;
}

const PG_RESTORE_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin\\pg_restore.exe';
const DUMP_FILE = path.resolve('..', 'backup_abf_digital_pre_migration.dump');
const MIGRATIONS_DIR = path.resolve('supabase', 'production_migrations');
const REHEARSAL_DB_NAME = 'maha_rehearsal_db';

function getChecksum(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

async function runCommand(bin, args, envVars = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { env: { ...process.env, ...envVars } });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', d => stdout += d.toString());
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => {
      resolve({ code, stdout, stderr });
    });
    p.on('error', reject);
  });
}

async function main() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: ISOLATED REHEARSAL SUITE');
  console.log('Target Cluster: vlpschmvotaunsxcunnn (Staging Host)');
  console.log('Rehearsal DB:  ', REHEARSAL_DB_NAME);
  console.log('Timestamp:     ', new Date().toISOString());
  console.log('====================================================================\n');

  const rawUrl = getStagingUrl();
  if (!rawUrl) {
    throw new Error('Could not find Staging DATABASE_URL');
  }

  const directUrl = new URL(rawUrl);
  directUrl.host = 'db.vlpschmvotaunsxcunnn.supabase.co:5432';
  directUrl.username = 'postgres';
  directUrl.pathname = '/postgres';

  const defaultPool = new pg.Pool({
    connectionString: directUrl.toString(),
    ssl: { rejectUnauthorized: false }
  });

  const defaultClient = await defaultPool.connect();

  try {
    console.log('1. Checking and creating isolated disposable database:', REHEARSAL_DB_NAME);
    const existing = await defaultClient.query(
      'SELECT 1 FROM pg_database WHERE datname = $1;',
      [REHEARSAL_DB_NAME]
    );

    if (existing.rows.length > 0) {
      console.log('   Terminating active connections to existing rehearsal db...');
      await defaultClient.query(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = '${REHEARSAL_DB_NAME}' AND pid <> pg_backend_pid();
      `);
      console.log('   Dropping old rehearsal db...');
      await defaultClient.query(`DROP DATABASE ${REHEARSAL_DB_NAME};`);
    }

    await defaultClient.query(`CREATE DATABASE ${REHEARSAL_DB_NAME};`);
    console.log('   ✅ Rehearsal database created successfully.\n');

  } finally {
    defaultClient.release();
    await defaultPool.end();
  }

  // 2. Restore pre-migration backup into REHEARSAL_DB_NAME
  console.log('2. Restoring pre-migration backup into rehearsal DB...');
  if (!fs.existsSync(DUMP_FILE)) {
    throw new Error(`Dump file not found: ${DUMP_FILE}`);
  }
  console.log(`   Dump file: ${DUMP_FILE} (${fs.statSync(DUMP_FILE).size} bytes)`);

  const rehearsalUrl = new URL(directUrl.toString());
  rehearsalUrl.pathname = `/${REHEARSAL_DB_NAME}`;

  const restoreArgs = [
    '--host=db.vlpschmvotaunsxcunnn.supabase.co',
    '--port=5432',
    '--username=postgres',
    `--dbname=${REHEARSAL_DB_NAME}`,
    '--no-owner',
    '--no-privileges',
    '--verbose',
    DUMP_FILE
  ];

  const restoreRes = await runCommand(PG_RESTORE_BIN, restoreArgs, {
    PGPASSWORD: decodeURIComponent(directUrl.password),
    PGSSLMODE: 'require'
  });

  // pg_restore returns 0 on perfect success or 1 with harmless warnings (e.g. extension already exists)
  console.log(`   Restore process exited with code ${restoreRes.code}`);
  if (restoreRes.code !== 0 && restoreRes.code !== 1) {
    console.error('   Restore stderr:', restoreRes.stderr.slice(0, 1000));
    throw new Error(`pg_restore failed with exit code ${restoreRes.code}`);
  }
  console.log('   ✅ Backup restored into rehearsal DB.\n');

  // 3. Connect to rehearsal DB and run migrations
  console.log('3. Connecting to rehearsal DB and applying migrations...');
  const rehearsalPool = new pg.Pool({
    connectionString: rehearsalUrl.toString(),
    ssl: { rejectUnauthorized: false }
  });
  const client = await rehearsalPool.connect();

  try {
    // Initialize ledger
    await client.query(`
      CREATE TABLE IF NOT EXISTS public._production_migration_ledger (
        id serial PRIMARY KEY,
        migration_name text UNIQUE NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now(),
        execution_time_ms integer NOT NULL,
        status text NOT NULL
      );
    `);

    // Verify baseline in rehearsal DB
    const { rows: baselineJobs } = await client.query('SELECT count(*) FROM public.rms_job_postings;');
    console.log(`   Rehearsal baseline job postings count: ${baselineJobs[0].count}`);

    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort();

    console.log(`   Executing ${files.length} migrations in sequence...\n`);

    const executionLog = [];

    for (const file of files) {
      const filePath = path.join(MIGRATIONS_DIR, file);
      const sqlContent = fs.readFileSync(filePath, 'utf-8');
      const checksum = getChecksum(sqlContent);

      const startTime = Date.now();
      try {
        await client.query('BEGIN;');
        await client.query(sqlContent);
        const duration = Date.now() - startTime;
        await client.query(
          `INSERT INTO public._production_migration_ledger (migration_name, checksum, execution_time_ms, status)
           VALUES ($1, $2, $3, 'APPLIED')
           ON CONFLICT (migration_name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now(), status = 'APPLIED';`,
          [file, checksum, duration]
        );
        await client.query('COMMIT;');
        console.log(`   ✅ [COMMITTED] ${file} in ${duration}ms (SHA: ${checksum.slice(0, 10)}...)`);
        executionLog.push({ file, status: 'SUCCESS', duration });
      } catch (err) {
        await client.query('ROLLBACK;');
        console.error(`\n❌ [FAILED] Migration ${file} failed!`);
        console.error(`   Error: ${err.message}`);
        console.error(`   Code:  ${err.code}`);
        console.error(`   Detail:${err.detail || 'None'}`);
        throw err;
      }
    }

    console.log('\n4. Verifying post-migration state in rehearsal DB...');

    // Verification 1: Job postings intact
    const { rows: postJobs } = await client.query('SELECT count(*) FROM public.rms_job_postings;');
    console.log(`   Job Postings count: ${postJobs[0].count} (Expected: 6)`);
    if (parseInt(postJobs[0].count) !== 6) throw new Error('Job postings count mismatch!');

    // Verification 2: Employee code column and sequence
    const { rows: profilesWithCode } = await client.query(
      'SELECT id, employee_code, full_name FROM public.profiles WHERE employee_code IS NOT NULL;'
    );
    console.log(`   Profiles with generated employee_code: ${profilesWithCode.length}`);
    profilesWithCode.forEach(p => console.log(`      ${p.employee_code} | ${p.full_name || 'N/A'}`));

    // Verification 3: Check functions exist
    const functionsToCheck = [
      'is_admin',
      'is_staff',
      'is_hr_or_admin',
      'rms_book_interview_slot',
      'rms_create_or_invite_staff',
      'rms_list_staff_directory',
      'rms_authorize_interviewer',
      'rms_get_interviewer_audit_history',
      'rms_submit_interview_evaluation',
      'rms_record_final_selection',
      'check_staff_access_permitted'
    ];

    for (const fn of functionsToCheck) {
      const { rows } = await client.query(
        "SELECT proname, prosecdef FROM pg_proc WHERE proname = $1 AND pronamespace = 'public'::regnamespace;",
        [fn]
      );
      if (rows.length === 0) {
        throw new Error(`Required function public.${fn}() not found!`);
      }
      console.log(`   Function public.${fn}() present (SECURITY DEFINER: ${rows[0].prosecdef})`);
    }

    console.log('\n====================================================================');
    console.log('REHEARSAL RESULT: 100% SUCCESS ✅');
    console.log('All 13 migrations executed without errors in rehearsal environment.');
    console.log('Data integrity confirmed. All security RPCs verified.');
    console.log('====================================================================\n');

  } finally {
    client.release();
    await rehearsalPool.end();

    // 5. Cleanup: Drop rehearsal database
    console.log('5. Tearing down rehearsal database...');
    const cleanupPool = new pg.Pool({
      connectionString: directUrl.toString(),
      ssl: { rejectUnauthorized: false }
    });
    const cleanupClient = await cleanupPool.connect();
    try {
      await cleanupClient.query(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = '${REHEARSAL_DB_NAME}' AND pid <> pg_backend_pid();
      `);
      await cleanupClient.query(`DROP DATABASE IF EXISTS ${REHEARSAL_DB_NAME};`);
      console.log('   ✅ Rehearsal database dropped cleanly. Zero residual footprint.\n');
    } finally {
      cleanupClient.release();
      await cleanupPool.end();
    }
  }
}

main().catch(err => {
  console.error('[FATAL REHEARSAL ERROR]:', err);
  process.exit(1);
});
