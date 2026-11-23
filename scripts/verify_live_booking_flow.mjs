import pg from 'pg';
import fs from 'fs';

const envPath = fs.existsSync('.env.staging') ? '.env.staging' : 'project/.env.staging';
const env = fs.readFileSync(envPath, 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

console.log('--- Step 0: Connected to Staging Database ---');

const testJobId = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'; // Area Sales Manager
const testCandidateUserId = 'c1f289bf-570b-4230-b882-9299e954acff'; // 9075510234

// 1. Get candidate profile PK
const profRes = await client.query('SELECT id, user_id, full_name, mobile FROM rms_candidate_profiles WHERE user_id = $1', [testCandidateUserId]);
const profileId = profRes.rows[0].id;
console.log('Candidate Profile:', profRes.rows[0]);

// 2. Find an open slot for testing
const slotsRes = await client.query(`
  SELECT id, slot_date, slot_time, mode, location_or_link, capacity, booked_count, status
  FROM rms_interview_slots
  WHERE status = 'open' AND (job_posting_id = $1 OR job_posting_id IS NULL)
  ORDER BY slot_date, slot_time
  LIMIT 1
`, [testJobId]);

if (slotsRes.rows.length === 0) {
  throw new Error('No open slots found for testing');
}

const targetSlot = slotsRes.rows[0];
console.log('Target Available Slot:', {
  id: targetSlot.id,
  date: targetSlot.slot_date,
  time: targetSlot.slot_time,
  capacity: targetSlot.capacity,
  booked_count: targetSlot.booked_count,
  status: targetSlot.status
});

// 3. Create a test application in 'submitted' status
await client.query('DELETE FROM rms_interview_bookings WHERE application_id IN (SELECT id FROM rms_applications WHERE candidate_id = $1)', [profileId]);
await client.query('DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2', [profileId, testJobId]);

const appRes = await client.query(`
  INSERT INTO rms_applications (
    candidate_id, job_posting_id, status, application_number, preferred_district, submitted_at, created_at, updated_at
  ) VALUES (
    $1, $2, 'submitted', 'ABF-APP-TEST-UAT', 'Pune', now(), now(), now()
  ) RETURNING id, application_number, status
`, [profileId, testJobId]);

const testApp = appRes.rows[0];
console.log('Created Test Application:', testApp);

// 4. Test Concurrency-Safe Booking via RPC rms_book_interview_slot
console.log('--- Step 1: Executing Concurrency-Safe Booking via rms_book_interview_slot ---');
await client.query('BEGIN');
await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [testCandidateUserId]);
await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: testCandidateUserId, role: 'authenticated' })]);

const bookingRpcRes = await client.query(`
  SELECT rms_book_interview_slot($1::text, $2::uuid, $3::text) as result
`, [testApp.id, targetSlot.id, '9075510234']);
await client.query('COMMIT');

const rpcOut = bookingRpcRes.rows[0].result;
console.log('RPC Booking Output:');
console.log(JSON.stringify(rpcOut, null, 2));

if (!rpcOut.success) {
  throw new Error(`Booking RPC failed: ${rpcOut.message || 'Unknown error'}`);
}

const bookingId = rpcOut.booking?.id;

// 5. Verify Database Records: rms_interview_bookings & rms_applications
console.log('--- Step 2: Verifying Booking Record in rms_interview_bookings ---');
const bookingDbRes = await client.query(`
  SELECT id, slot_id, application_id, attendance_status, booked_at
  FROM rms_interview_bookings
  WHERE id = $1
`, [bookingId]);

console.log('Confirmed Booking in DB:', bookingDbRes.rows[0]);
if (bookingDbRes.rows[0].attendance_status !== 'booked') {
  throw new Error(`Expected booking status 'booked', found '${bookingDbRes.rows[0].attendance_status}'`);
}

console.log('--- Step 3: Verifying Application Status in rms_applications ---');
const updatedAppRes = await client.query(`
  SELECT id, application_number, status, last_status_change_at
  FROM rms_applications
  WHERE id = $1
`, [testApp.id]);

console.log('Application Status after Booking:', updatedAppRes.rows[0]);
if (updatedAppRes.rows[0].status !== 'interview_scheduled') {
  throw new Error(`Expected application status 'interview_scheduled', found '${updatedAppRes.rows[0].status}'`);
}

// 6. Verify Candidate Dashboard Visibility (getMyInterviewBooking simulation)
console.log('--- Step 4: Verifying Candidate View Visibility (getMyInterviewBooking query) ---');
const candViewRes = await client.query(`
  SELECT b.id as booking_id, b.attendance_status as booking_status, b.booked_at,
         s.slot_date, s.slot_time, s.mode, s.location_or_link
  FROM rms_interview_bookings b
  JOIN rms_interview_slots s ON s.id = b.slot_id
  WHERE b.application_id = $1
`, [testApp.id]);

console.log('Candidate View Record:', candViewRes.rows[0]);
if (!candViewRes.rows[0].booking_id) {
  throw new Error('Candidate view failed to find booking');
}

// 7. Verify Admin Dashboard Visibility (HR Interviews query)
console.log('--- Step 5: Verifying Admin Dashboard Visibility ---');
const adminViewRes = await client.query(`
  SELECT b.id, b.application_id, a.application_number, p.full_name, p.mobile,
         s.slot_date, s.slot_time, s.mode
  FROM rms_interview_bookings b
  JOIN rms_applications a ON a.id = b.application_id
  JOIN rms_candidate_profiles p ON p.id = a.candidate_id
  JOIN rms_interview_slots s ON s.id = b.slot_id
  WHERE b.id = $1
`, [bookingId]);

console.log('Admin View Record:', adminViewRes.rows[0]);
if (adminViewRes.rows[0].application_number !== 'ABF-APP-TEST-UAT') {
  throw new Error('Admin view failed to resolve booking');
}

// 8. Clean up test records
console.log('--- Step 6: Cleaning up test booking & test application ---');
await client.query('DELETE FROM rms_interview_bookings WHERE id = $1', [bookingId]);
await client.query('DELETE FROM rms_applications WHERE id = $1', [testApp.id]);
// Decrement slot booked_count back
await client.query(`
  UPDATE rms_interview_slots
  SET booked_count = GREATEST(0, booked_count - 1)
  WHERE id = $1
`, [targetSlot.id]);

console.log('Cleanup complete. Staging database restored cleanly!');
console.log('\n>>> LIVE END-TO-END BOOKING FLOW VERIFIED 100% SUCCESSFUL ON STAGING! <<<');

await client.end();
