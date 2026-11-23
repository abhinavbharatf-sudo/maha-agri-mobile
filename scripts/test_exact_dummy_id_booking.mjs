import fs from 'fs';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const { Client } = pg;

async function testExactDummy() {
  const envLocal = fs.readFileSync('.env.local', 'utf8');
  let supabaseUrl = '';
  let anonKey = '';

  for (const line of envLocal.split('\n')) {
    if (line.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = line.split('=')[1].trim();
    if (line.startsWith('VITE_SUPABASE_ANON_KEY=')) anonKey = line.split('=')[1].trim();
  }

  const envStaging = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envStaging.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const pgClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await pgClient.connect();

  const anonClient = createClient(supabaseUrl, anonKey);

  const testSlotId = 'b0781eae-f78c-4643-aee4-3becd76bc458';
  const dummyAppId = 'dummy-app-1794425235088'; // Exact dummy ID from user's screenshot
  const validMobile = '9890001122';

  // Reset booking baseline
  await pgClient.query(`DELETE FROM public.rms_interview_bookings WHERE slot_id = $1;`, [testSlotId]);
  await pgClient.query(`UPDATE public.rms_interview_slots SET booked_count = 0, status = 'open' WHERE id = $1;`, [testSlotId]);

  console.log('Testing booking with EXACT string from screenshot: "' + dummyAppId + '"...');
  const { data: res, error: err } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: dummyAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: validMobile
  });

  console.log('RPC Response:', { res, err });

  if (err || !res?.success) {
    throw new Error('FAIL: Booking with dummyAppId failed: ' + (err?.message || res?.error));
  }

  // Verify in PostgreSQL
  const checkBooking = await pgClient.query(`
    SELECT b.id, b.application_id, b.slot_id, s.booked_count, s.capacity
    FROM public.rms_interview_bookings b
    JOIN public.rms_interview_slots s ON s.id = b.slot_id
    WHERE b.slot_id = $1;
  `, [testSlotId]);

  console.log('PostgreSQL verification:', checkBooking.rows);
  if (checkBooking.rows.length !== 1 || checkBooking.rows[0].booked_count !== 1) {
    throw new Error('FAIL: Database booking record not properly persisted!');
  }

  console.log('\nSUCCESS: Dummy application string "' + dummyAppId + '" resolved and booked flawlessly!');
  await pgClient.end();
}

testExactDummy().catch(err => {
  console.error(err);
  process.exit(1);
});
