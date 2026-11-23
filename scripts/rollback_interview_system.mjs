import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PROD_REF = 'dmtetjahbxedugszztla';

// 1. Read and verify staging configuration
const envPath = path.resolve(__dirname, '../.env.staging');
if (!fs.existsSync(envPath)) {
  console.error(`FATAL: .env.staging not found at ${envPath}`);
  process.exit(1);
}

const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().split('=')[1].trim();
  }
}

if (!dbUrl) {
  console.error('FATAL: DATABASE_URL not found in .env.staging');
  process.exit(1);
}

// Strict Safety Guard: verify staging project ref
if (!dbUrl.includes(STAGING_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL does not match staging ref: ${STAGING_REF}`);
  process.exit(1);
}

if (dbUrl.includes(PROD_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL contains production ref: ${PROD_REF}! ABORTING.`);
  process.exit(1);
}

const isExecute = process.argv.includes('--execute');

if (!isExecute) {
  console.log('[ROLLBACK] DRY-RUN MODE: Pass --execute to execute database rollback.');
  console.log('[ROLLBACK] The following operations will be executed upon confirmation:');
  console.log(' 1. Drop created functions: rms_get_available_interview_slots, rms_request_reschedule, rms_mark_no_show, rms_submit_no_show_reattempt_request, rms_save_evaluation_draft, rms_submit_final_evaluation, rms_start_interview_session, rms_end_interview_session, rms_expire_pending_no_shows');
  console.log(' 2. Drop created tables: rms_technical_interruptions, rms_interview_sessions, rms_no_show_requests, rms_interview_rounds, rms_evaluation_criteria, rms_evaluation_templates');
  console.log(' 3. Drop newly added columns from rms_interview_bookings, rms_interview_slots, rms_interview_evaluations');
  process.exit(0);
}

console.log(`[ROLLBACK] EXECUTE MODE: Proceeding with rollback on STAGING (${STAGING_REF})...`);

const { Client } = pg;
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function runRollback() {
  await client.connect();
  console.log('[ROLLBACK] Connected to PostgreSQL staging database.');

  try {
    await client.query('BEGIN;');

    // 1. Drop functions
    console.log('[ROLLBACK] Dropping functions...');
    const functions = [
      'public.rms_get_available_interview_slots(uuid, text)',
      'public.rms_request_reschedule(uuid, uuid, text)',
      'public.rms_mark_no_show(uuid, text)',
      'public.rms_submit_no_show_reattempt_request(uuid, text)',
      'public.rms_save_evaluation_draft(uuid, jsonb, text, text, text, text)',
      'public.rms_submit_final_evaluation(uuid)',
      'public.rms_start_interview_session(uuid)',
      'public.rms_end_interview_session(uuid, text)',
      'public.rms_expire_pending_no_shows()'
    ];

    for (const fn of functions) {
      await client.query(`DROP FUNCTION IF EXISTS ${fn};`);
    }
    console.log(' - Functions dropped');

    // 2. Drop new tables
    console.log('[ROLLBACK] Dropping newly created tables...');
    const tables = [
      'public.rms_technical_interruptions',
      'public.rms_interview_sessions',
      'public.rms_no_show_requests',
      'public.rms_interview_rounds',
      'public.rms_evaluation_criteria',
      'public.rms_evaluation_templates'
    ];

    for (const tbl of tables) {
      await client.query(`DROP TABLE IF EXISTS ${tbl} CASCADE;`);
    }
    console.log(' - Tables dropped');

    // 3. Drop columns added to existing tables
    console.log('[ROLLBACK] Reverting columns added to existing tables...');
    await client.query(`
      ALTER TABLE public.rms_interview_bookings
        DROP COLUMN IF EXISTS reattempt_number,
        DROP COLUMN IF EXISTS is_reattempt,
        DROP COLUMN IF EXISTS no_show_count,
        DROP COLUMN IF EXISTS round_number,
        DROP COLUMN IF EXISTS cancelled_at,
        DROP COLUMN IF EXISTS cancellation_reason,
        DROP COLUMN IF EXISTS expiry_date;
    `);

    await client.query(`
      ALTER TABLE public.rms_interview_slots
        DROP COLUMN IF EXISTS round_number,
        DROP COLUMN IF EXISTS meeting_link;
    `);

    await client.query(`
      ALTER TABLE public.rms_interview_evaluations
        DROP COLUMN IF EXISTS template_id,
        DROP COLUMN IF EXISTS criteria_scores,
        DROP COLUMN IF EXISTS draft_saved_at,
        DROP COLUMN IF EXISTS is_draft,
        DROP COLUMN IF EXISTS final_submitted_at,
        DROP COLUMN IF EXISTS strengths,
        DROP COLUMN IF EXISTS improvements,
        DROP COLUMN IF EXISTS interviewer_id,
        DROP COLUMN IF EXISTS version;
    `);
    console.log(' - Columns reverted');

    await client.query('COMMIT;');
    console.log('[ROLLBACK] Rollback completed successfully.');
  } catch (err) {
    await client.query('ROLLBACK;');
    console.error('[ROLLBACK] Failed to rollback, transaction rolled back:', err);
    throw err;
  } finally {
    await client.end();
  }
}

runRollback().catch(err => {
  console.error('[ROLLBACK] Execution error:', err);
  process.exit(1);
});
