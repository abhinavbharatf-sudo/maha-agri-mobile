import pg from 'pg';
import { loadDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

const dbUrl = loadDatabaseUrl();
if (!dbUrl.includes(STAGING_PROJECT_REF) || dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Target is NOT Staging! Aborting.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function inspectBaseline() {
  await client.connect();

  console.log('================================================================================');
  console.log('MAHA-AGRI RMS: STAGING UAT BASELINE DATA AUDIT');
  console.log(`Target: ${STAGING_PROJECT_REF}`);
  console.log('================================================================================\n');

  // 1. Job Postings
  const { rows: jobs } = await client.query('SELECT id, title, slug, status FROM public.rms_job_postings');
  console.log(`1. Job Postings (${jobs.length}):`);
  console.table(jobs);

  // 2. Candidates
  const { rows: candidates } = await client.query('SELECT id, user_id, full_name, mobile, email FROM public.rms_candidate_profiles LIMIT 10');
  console.log(`\n2. Candidate Profiles (${candidates.length}):`);
  console.table(candidates);

  // 3. Applications
  const { rows: apps } = await client.query(`
    SELECT a.id, a.application_number, a.status, a.final_selection_status, p.title as job_title
    FROM public.rms_applications a
    LEFT JOIN public.rms_job_postings p ON p.id = a.job_posting_id
    LIMIT 10
  `);
  console.log(`\n3. Applications (${apps.length}):`);
  console.table(apps);

  // 4. Interviewers
  const { rows: intvs } = await client.query(`
    SELECT i.id, i.user_id, p.full_name, p.email, i.is_active, i.default_meet_link
    FROM public.rms_interviewers i
    LEFT JOIN public.profiles p ON p.id = i.user_id
  `);
  console.log(`\n4. Authorized Interviewers (${intvs.length}):`);
  console.table(intvs);

  // 5. Interview Slots
  const { rows: slots } = await client.query(`
    SELECT s.*
    FROM public.rms_interview_slots s
    ORDER BY s.slot_date DESC
    LIMIT 2
  `);
  console.log(`\n5. Interview Slots (${slots.length}):`);
  console.table(slots);

  // 6. Inspect columns of rms tables
  const { rows: tableCols } = await client.query(`
    SELECT table_name, column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' 
      AND table_name IN ('rms_interview_bookings', 'rms_interview_evaluations', 'rms_appointment_letters', 'rms_notification_queue')
    ORDER BY table_name, ordinal_position;
  `);
  console.log('\nColumn details:');
  const grouped = {};
  for (const row of tableCols) {
    grouped[row.table_name] = grouped[row.table_name] || [];
    grouped[row.table_name].push(`${row.column_name} (${row.data_type})`);
  }
  for (const [tbl, cols] of Object.entries(grouped)) {
    console.log(`\nTable ${tbl}:`);
    console.log(cols.join(', '));
  }

  // 7. Inspect RPCs
  const { rows: rpcs } = await client.query(`
    SELECT routine_name, routine_type, data_type 
    FROM information_schema.routines 
    WHERE specific_schema = 'public' 
      AND (routine_name LIKE '%rms%' OR routine_name LIKE '%interview%' OR routine_name LIKE '%candidate%' OR routine_name LIKE '%appointment%')
    ORDER BY routine_name;
  `);
  console.log(`\nOperational Functions/RPCs (${rpcs.length}):`);
  for (const r of rpcs) {
    console.log(`- ${r.routine_name} -> ${r.data_type}`);
  }

  await client.end();
}

inspectBaseline().catch(console.error);
