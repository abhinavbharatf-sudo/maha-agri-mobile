import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function checkCandidates() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const u = new URL(dbUrl.trim().replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;
  console.log('Target Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got: ' + ref);
  }
  if (dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production reference detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('=== CANDIDATES IN public.rms_candidate_profiles ===');
  const candidates = await client.query('SELECT id, candidate_id, user_id, full_name, mobile FROM public.rms_candidate_profiles LIMIT 10;');
  console.log(candidates.rows);

  console.log('\n=== APPLICATIONS IN public.rms_applications FOR JOB 7a3601d6-b285-4927-b3e1-60a37d049e31 ===');
  const apps = await client.query(`
    SELECT a.id, a.application_number, a.candidate_id, a.status, cp.full_name, cp.user_id, cp.mobile
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE a.job_posting_id = '7a3601d6-b285-4927-b3e1-60a37d049e31'
  `);
  console.log(apps.rows);

  console.log('\n=== COLUMNS OF public.rms_interview_bookings ===');
  const bCols = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_name = 'rms_interview_bookings';
  `);
  console.log(bCols.rows);

  console.log('\n=== ALL APPLICATIONS IN public.rms_applications ===');
  const allApps = await client.query(`
    SELECT a.id, a.application_number, a.job_posting_id, a.candidate_id, a.status, cp.full_name, cp.user_id, cp.mobile
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    LIMIT 10;
  `);
  console.log(allApps.rows);

  console.log('\n=== CURRENT BOOKINGS IN public.rms_interview_bookings FOR SLOT b0781eae-f78c-4643-aee4-3becd76bc458 ===');
  const bookings = await client.query(`
    SELECT * 
    FROM public.rms_interview_bookings 
    WHERE slot_id = 'b0781eae-f78c-4643-aee4-3becd76bc458'
  `);
  console.log(bookings.rows);

  console.log('\n=== FUNCTION DEFINITION AND GRANTS OF rms_book_interview_slot ===');
  const funcRes = await client.query(`
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef,
           p.proacl
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_book_interview_slot';
  `);
  console.log(funcRes.rows);

  console.log('\n=== SOURCE CODE OF rms_book_interview_slot ===');
  const srcRes = await client.query(`
    SELECT pg_get_functiondef(p.oid) as def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_book_interview_slot';
  `);
  if (srcRes.rows.length > 0) {
    console.log(srcRes.rows[0].def);
  }

  await client.end();
}

checkCandidates().catch(console.error);
