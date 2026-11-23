import fs from 'fs';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const { Client } = pg;

async function runVerification() {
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

  console.log('================================================================');
  console.log('MAHA-AGRI STAGING — INTERVIEW BOOKING RPC VERIFICATION SUITE');
  console.log('================================================================');

  // Guard: Confirm strictly Staging project
  const u = new URL(supabaseUrl);
  const projectRef = u.hostname.split('.')[0];
  console.log('[SECURITY GUARD] Active Supabase URL:', supabaseUrl);
  console.log('[SECURITY GUARD] Project Reference:', projectRef);

  if (projectRef !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Expected Staging project vlpschmvotaunsxcunnn, got: ' + projectRef);
  }
  if (supabaseUrl.includes('dmtetjahbxedugszztla') || dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production project reference detected! Aborting.');
  }
  console.log('PASS: Exclusive connection to MAHA-AGRI STAGING verified.\n');

  const pgClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await pgClient.connect();

  const anonClient = createClient(supabaseUrl, anonKey);

  const testAppId = 'ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad'; // Existing app for Rohit Chavan
  const testSlotId = 'b0781eae-f78c-4643-aee4-3becd76bc458'; // Target test slot (Job 7a3601d6, Cap: 8)
  const validMobile = '9890001122'; // Rohit Chavan's mobile
  const wrongMobile = '9876543210'; // Attacker / other candidate mobile

  // Baseline Reset for Test Run
  await pgClient.query(`
    DELETE FROM public.rms_interview_bookings WHERE slot_id = $1 OR application_id = $2;
  `, [testSlotId, testAppId]);
  await pgClient.query(`
    UPDATE public.rms_interview_slots SET booked_count = 0, status = 'open' WHERE id = $1;
  `, [testSlotId]);
  await pgClient.query(`
    UPDATE public.rms_applications SET status = 'submitted' WHERE id = $1;
  `, [testAppId]);

  // Check 7: Verify unauthorized anonymous calls remain blocked
  console.log('--- CHECK 7: Verify Unauthorized Anonymous Call Remains Blocked ---');
  const { data: resAnonNoAuth, error: errAnonNoAuth } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: testAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: null
  });
  console.log('Anonymous call without mobile response:', { resAnonNoAuth, errAnonNoAuth });
  if (resAnonNoAuth?.success !== false || !resAnonNoAuth?.error?.includes('Authentication required')) {
    throw new Error('FAIL: Unauthorized anonymous call was not blocked with "Authentication required."');
  }
  console.log('PASS: Unauthorized anonymous call strictly blocked.\n');

  // Check 5: Verify another candidate cannot book using someone else's application
  console.log('--- CHECK 5: Verify Another Candidate Cannot Book Someone Else\'s Application ---');
  const { data: resWrongCandidate, error: errWrongCandidate } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: testAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: wrongMobile
  });
  console.log('Cross-candidate booking response:', { resWrongCandidate, errWrongCandidate });
  if (resWrongCandidate?.success !== false || !resWrongCandidate?.error?.includes('does not match')) {
    throw new Error('FAIL: Attacker with wrong mobile was able to book application!');
  }
  console.log('PASS: Cross-candidate booking strictly prevented.\n');

  // Check 1: Verify a valid test candidate can book the displayed slot
  console.log('--- CHECK 1: Verify Valid Test Candidate Can Book the Displayed Slot ---');
  const { data: resValidBooking, error: errValidBooking } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: testAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: validMobile
  });
  console.log('Valid candidate booking response:', { resValidBooking, errValidBooking });
  if (errValidBooking || !resValidBooking?.success) {
    throw new Error('FAIL: Valid test candidate booking failed: ' + (errValidBooking?.message || resValidBooking?.error));
  }
  console.log('PASS: Test candidate successfully booked the slot!\n');

  // Check 2: Verify the booking record is persisted correctly
  console.log('--- CHECK 2: Verify the Booking Record is Persisted Correctly ---');
  const bookingInDb = await pgClient.query(`
    SELECT id, application_id, slot_id, attendance_status, booked_at 
    FROM public.rms_interview_bookings 
    WHERE application_id = $1 AND slot_id = $2;
  `, [testAppId, testSlotId]);
  console.log('Database booking row:', bookingInDb.rows);
  if (bookingInDb.rows.length !== 1) {
    throw new Error('FAIL: Booking record not found in public.rms_interview_bookings table!');
  }
  console.log('PASS: Booking record successfully persisted in PostgreSQL.\n');

  // Check 3: Verify booked capacity changes from 0/8 to 1/8
  console.log('--- CHECK 3: Verify Booked Capacity Changed from 0/8 to 1/8 ---');
  const slotInDb = await pgClient.query(`
    SELECT id, capacity, booked_count, status 
    FROM public.rms_interview_slots 
    WHERE id = $1;
  `, [testSlotId]);
  console.log('Database slot row after booking:', slotInDb.rows[0]);
  if (slotInDb.rows[0].booked_count !== 1 || slotInDb.rows[0].capacity !== 8) {
    throw new Error('FAIL: Expected booked_count = 1, capacity = 8. Got: ' + JSON.stringify(slotInDb.rows[0]));
  }
  console.log('PASS: Slot booked_count accurately incremented from 0/8 to 1/8.\n');

  // Check 4: Verify the same candidate cannot book twice (Duplicate-booking prevention / Idempotent update)
  console.log('--- CHECK 4: Verify the Same Candidate Cannot Double-Book Capacity ---');
  const { data: resSecondBooking } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: testAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: validMobile
  });
  console.log('Second booking attempt response:', resSecondBooking);
  const slotAfterSecond = await pgClient.query(`
    SELECT capacity, booked_count FROM public.rms_interview_slots WHERE id = $1;
  `, [testSlotId]);
  const bookingsCount = await pgClient.query(`
    SELECT count(*)::int as count FROM public.rms_interview_bookings WHERE application_id = $1;
  `, [testAppId]);
  console.log('Total bookings for candidate:', bookingsCount.rows[0].count);
  console.log('Slot booked count after second booking:', slotAfterSecond.rows[0].booked_count);
  if (bookingsCount.rows[0].count !== 1) {
    throw new Error('FAIL: Duplicate booking record created in rms_interview_bookings!');
  }
  if (slotAfterSecond.rows[0].booked_count !== 1) {
    throw new Error('FAIL: Slot booked count double incremented on idempotent re-booking!');
  }
  console.log('PASS: Duplicate booking prevented. Exactly 1 booking record exists and capacity is preserved.\n');

  // Check 6: Verify a full slot cannot accept another booking
  console.log('--- CHECK 6: Verify a Full Slot Cannot Accept Another Booking ---');
  // Temporarily set slot booked_count = capacity (8/8) to test capacity guard
  await pgClient.query(`
    UPDATE public.rms_interview_slots SET booked_count = 8, status = 'full' WHERE id = $1;
  `, [testSlotId]);

  const { data: resFullSlot } = await anonClient.rpc('rms_book_interview_slot', {
    p_application_id: testAppId,
    p_slot_id: testSlotId,
    p_candidate_mobile: validMobile
  });
  console.log('Full slot booking attempt response:', resFullSlot);
  if (resFullSlot?.success !== false || (!resFullSlot?.error?.includes('full') && !resFullSlot?.error?.includes('no longer open'))) {
    throw new Error('FAIL: Full slot accepted a booking!');
  }
  console.log('PASS: Full slot strictly rejected with error message: "' + resFullSlot?.error + '"\n');

  // Restore slot back to valid 1/8 booked count
  await pgClient.query(`
    UPDATE public.rms_interview_slots SET booked_count = 1, status = 'open' WHERE id = $1;
  `, [testSlotId]);

  console.log('================================================================');
  console.log('ALL 7 VERIFICATION CRITERIA VERIFIED AND PASSED SUCCESSFULLY!');
  console.log('================================================================');

  await pgClient.end();
}

runVerification().catch(err => {
  console.error(err);
  process.exit(1);
});
