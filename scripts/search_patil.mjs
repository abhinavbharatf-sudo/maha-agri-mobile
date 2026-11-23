import pg from 'pg';
import fs from 'fs';

async function searchPatil() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const u = new URL(dbUrl.trim().replace(/^postgres(ql)?:\/\//, 'http://'));
  const ref = u.username.split('.')[1];
  console.log('Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got: ' + ref);
  if (dbUrl.includes('dmtetjahbxedugszztla')) throw new Error('FAIL-CLOSED: Production reference detected!');

  const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

  console.log('\n--- 1. SEARCH FOR 574470 ---');
  const app574470 = await pool.query("SELECT * FROM public.rms_applications WHERE application_number LIKE '%574470%'");
  console.log('Found with 574470:', app574470.rows);

  console.log('\n--- 2. ALL RECENT APPLICATIONS ---');
  const allApps = await pool.query("SELECT id, application_number, candidate_id, status, created_at FROM public.rms_applications ORDER BY created_at DESC LIMIT 10");
  for (const r of allApps.rows) {
    console.log(`App: ${r.id} | Num: ${r.application_number} | Cand: ${r.candidate_id} | Status: ${r.status} | Created: ${r.created_at}`);
  }

  console.log('\n--- 3. ALL CANDIDATE PROFILES ---');
  const cands = await pool.query("SELECT id, candidate_id, user_id, full_name, mobile, email FROM public.rms_candidate_profiles");
  console.log(cands.rows);

  console.log('\n--- 4. ALL INTERVIEW BOOKINGS ---');
  const bookings = await pool.query("SELECT b.id, b.application_id, b.slot_id, b.attendance_status, b.booked_at, s.slot_date, s.slot_time, s.mode FROM public.rms_interview_bookings b LEFT JOIN public.rms_interview_slots s ON s.id = b.slot_id ORDER BY b.booked_at DESC");
  console.log(bookings.rows);

  await pool.end();
}

searchPatil().catch(console.error);
