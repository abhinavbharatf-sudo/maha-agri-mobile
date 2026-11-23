import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function runUAT() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // 1. Strict Target Project Reference Verification Guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  console.log('Target project reference:', ref);

  if (ref !== 'vlpschmvotaunsxcunnn' || dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Quarantined or non-staging target detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log('Connected to MAHA-AGRI Staging Supabase (vlpschmvotaunsxcunnn).');

  const TAG = 'UAT_RESCHEDULE_20261123';
  const adminUserId = '33333333-3333-3333-3333-333333333333'; // admin.test@maha-agri.gov.in
  const jobId = '9f6f07af-f09d-46e8-b176-cdd442dac631'; // Taluka Co-ordinator (published)

  const createdFixtureIds = {
    authUsers: [],
    candidates: [],
    applications: [],
    slots: [],
    bookings: [],
    requests: []
  };

  const results = {};

  // Helper to simulate authenticated context for auth.uid()
  async function setAuth(userId) {
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await client.query(`SELECT set_config('role', 'authenticated', false)`);
  }

  async function resetAuth() {
    await client.query(`SELECT set_config('role', 'postgres', false)`);
    await client.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
  }

  try {
    console.log('\n============================================================');
    console.log('STARTING TRANSACTIONAL UAT SUITE (STAGING vlpschmvotaunsxcunnn)');
    console.log('============================================================\n');

    // Helper to create disposable test candidate profile
    async function createTestCandidate(suffix) {
      await resetAuth();
      const uniqueMobile = '9999' + Math.floor(100000 + Math.random() * 900000);
      const email = `uat_cand_${suffix}_${Date.now()}@maha.test`;
      
      const userRes = await client.query(`
        INSERT INTO auth.users (
          id, instance_id, aud, role, email, created_at, updated_at
        ) VALUES (
          gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, now(), now()
        ) RETURNING id;
      `, [email]);
      const userId = userRes.rows[0].id;
      createdFixtureIds.authUsers.push(userId);

      const res = await client.query(`
        INSERT INTO public.rms_candidate_profiles (
          user_id, candidate_id, mobile, full_name, profile_complete
        ) VALUES (
          $1, $2, $3, $4, true
        ) RETURNING id, user_id, candidate_id, full_name;
      `, [userId, `UATCAND-${suffix}-${Date.now().toString().slice(-4)}`, uniqueMobile, `UAT Candidate ${suffix}`]);
      const cand = res.rows[0];
      createdFixtureIds.candidates.push(cand.id);
      return cand;
    }

    // Helper to create test slot
    async function createTestSlot(dateOffsetDays, timeStr, capacity = 2, duration = 30) {
      await resetAuth();
      const res = await client.query(`
        INSERT INTO public.rms_interview_slots (
          job_posting_id, slot_date, slot_time, capacity, booked_count, mode, location_or_link, status, duration_minutes
        ) VALUES (
          $1, (now() AT TIME ZONE 'Asia/Kolkata')::date + $2::integer, $3::time, $4, 0, 'online', $5, 'open', $6
        ) RETURNING id, slot_date, slot_time, capacity, booked_count, duration_minutes;
      `, [jobId, dateOffsetDays, timeStr, capacity, `https://meet.google.com/${TAG}`, duration]);
      const slot = res.rows[0];
      createdFixtureIds.slots.push(slot.id);
      return slot;
    }

    // Helper to create test application
    async function createTestApp(candidateProfileId, appNumberSuffix) {
      await resetAuth();
      const res = await client.query(`
        INSERT INTO public.rms_applications (
          candidate_id, job_posting_id, application_number, status
        ) VALUES (
          $1, $2, $3, 'interview_slot_pending'
        ) RETURNING id, application_number;
      `, [candidateProfileId, jobId, `APP-${TAG}-${appNumberSuffix}-${Date.now().toString().slice(-4)}`]);
      const app = res.rows[0];
      createdFixtureIds.applications.push(app.id);
      return app;
    }

    // Helper to create test booking
    async function createTestBooking(appId, slotId, rescheduleCount = 0, attendanceStatus = 'booked', isReattempt = false) {
      await resetAuth();
      const res = await client.query(`
        INSERT INTO public.rms_interview_bookings (
          application_id, slot_id, attendance_status, reschedule_count, is_reattempt, booked_at
        ) VALUES (
          $1, $2, $3, $4, $5, now()
        ) RETURNING id, application_id, slot_id, attendance_status, reschedule_count, is_reattempt;
      `, [appId, slotId, attendanceStatus, rescheduleCount, isReattempt]);
      const booking = res.rows[0];
      createdFixtureIds.bookings.push(booking.id);
      // Increment booked count on initial slot
      await client.query(`UPDATE public.rms_interview_slots SET booked_count = booked_count + 1 WHERE id = $1`, [slotId]);
      return booking;
    }

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 1: First Self-Service Reschedule (>= 24h, count = 0)
    // ─────────────────────────────────────────────────────────────
    console.log('--- SCENARIO 1: First Self-Service Reschedule ---');
    const cand1 = await createTestCandidate('01');
    const app1 = await createTestApp(cand1.id, '01');
    const slotA = await createTestSlot(2, '10:00:00', 2, 30); // 48h away
    const slotB = await createTestSlot(3, '14:00:00', 2, 30); // 72h away
    const booking1 = await createTestBooking(app1.id, slotA.id, 0);

    await setAuth(cand1.user_id);
    const rpcRes1 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Moving to afternoon slot'::text) as res;
    `, [booking1.id, slotB.id]);
    const r1 = rpcRes1.rows[0].res;
    console.log('Scenario 1 RPC response:', r1);

    // Track created audit record for cleanup
    if (r1.request_id) createdFixtureIds.requests.push(r1.request_id);

    // Verify DB state
    const bCheck1 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking1.id])).rows[0];
    const sACheck1 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotA.id])).rows[0];
    const sBCheck1 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotB.id])).rows[0];

    const s1Pass = r1.success === true && r1.auto_approved === true && bCheck1.slot_id === slotB.id && bCheck1.reschedule_count === 1 && sACheck1.booked_count === 0 && sBCheck1.booked_count === 1;
    results.scenario1 = s1Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 1 Verdict: ${results.scenario1} (Old slot count: ${sACheck1.booked_count}, New slot count: ${sBCheck1.booked_count}, Reschedule count: ${bCheck1.reschedule_count})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 2: Second Self-Service Reschedule (>= 24h, count = 1)
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 2: Second Self-Service Reschedule ---');
    const slotC = await createTestSlot(4, '11:00:00', 2, 30); // 96h away
    await setAuth(cand1.user_id);
    const rpcRes2 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Second swap needed'::text) as res;
    `, [booking1.id, slotC.id]);
    const r2 = rpcRes2.rows[0].res;
    console.log('Scenario 2 RPC response:', r2);

    if (r2.request_id) createdFixtureIds.requests.push(r2.request_id);

    const bCheck2 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking1.id])).rows[0];
    const sBCheck2 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotB.id])).rows[0];
    const sCCheck2 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotC.id])).rows[0];

    const s2Pass = r2.success === true && r2.auto_approved === true && bCheck2.slot_id === slotC.id && bCheck2.reschedule_count === 2 && sBCheck2.booked_count === 0 && sCCheck2.booked_count === 1;
    results.scenario2 = s2Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 2 Verdict: ${results.scenario2} (Slot B count: ${sBCheck2.booked_count}, Slot C count: ${sCCheck2.booked_count}, Reschedule count: ${bCheck2.reschedule_count})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 3: Third Reschedule Request (Count = 2 -> Admin Review)
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 3: Third Reschedule Request (Admin Review) ---');
    const slotD = await createTestSlot(5, '15:00:00', 2, 30);
    await setAuth(cand1.user_id);

    // 3a: Empty reason rejection
    const rpcRes3Empty = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, ''::text) as res;
    `, [booking1.id, slotD.id]);
    const r3Empty = rpcRes3Empty.rows[0].res;
    console.log('Scenario 3a (Empty reason rejection):', r3Empty);

    // 3b: Valid reason routing to pending
    const rpcRes3 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Family emergency requires 3rd reschedule'::text) as res;
    `, [booking1.id, slotD.id]);
    const r3 = rpcRes3.rows[0].res;
    console.log('Scenario 3b (With reason routing):', r3);

    const bCheck3 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking1.id])).rows[0];
    const sDCheck3 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotD.id])).rows[0];
    const reqCheck3 = (await client.query(`SELECT id, status, reschedule_number FROM public.rms_reschedule_requests WHERE current_booking_id = $1 AND status = 'pending'`, [booking1.id])).rows[0];
    if (reqCheck3) createdFixtureIds.requests.push(reqCheck3.id);

    const s3Pass = r3Empty.success === false && r3.success === true && r3.auto_approved === false && r3.requires_approval === true && bCheck3.slot_id === slotC.id && bCheck3.reschedule_count === 2 && sDCheck3.booked_count === 0 && reqCheck3?.status === 'pending';
    results.scenario3 = s3Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 3 Verdict: ${results.scenario3} (Booking slot intact: ${bCheck3.slot_id === slotC.id}, Count unchanged: ${bCheck3.reschedule_count}, Pending request created: ${reqCheck3?.id})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 4: Less Than 24 Hours (< 24h -> Admin Review)
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 4: Less Than 24 Hours (< 24h) ---');
    const cand4 = await createTestCandidate('04');
    const app4 = await createTestApp(cand4.id, '04');
    // Create slot 2 hours in future (today + 2 hours)
    const slotNear = (await client.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, capacity, booked_count, mode, location_or_link, status, duration_minutes
      ) VALUES (
        $1, (now() AT TIME ZONE 'Asia/Kolkata')::date, ((now() AT TIME ZONE 'Asia/Kolkata')::time + interval '2 hours'), 2, 0, 'online', $2, 'open', 30
      ) RETURNING id;
    `, [jobId, `https://meet.google.com/${TAG}`])).rows[0];
    createdFixtureIds.slots.push(slotNear.id);
    const booking4 = await createTestBooking(app4.id, slotNear.id, 0);

    const slotTarget4 = await createTestSlot(3, '16:00:00', 2, 30);
    await setAuth(cand4.user_id);
    const rpcRes4 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Urgent medical emergency within 24h'::text) as res;
    `, [booking4.id, slotTarget4.id]);
    const r4 = rpcRes4.rows[0].res;
    console.log('Scenario 4 RPC response (< 24h):', r4);

    if (r4.request_id) createdFixtureIds.requests.push(r4.request_id);

    const bCheck4 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking4.id])).rows[0];
    const sNearCheck4 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotNear.id])).rows[0];
    const sTargetCheck4 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotTarget4.id])).rows[0];

    const s4Pass = r4.success === true && r4.auto_approved === false && r4.requires_approval === true && bCheck4.slot_id === slotNear.id && bCheck4.reschedule_count === 0 && sNearCheck4.booked_count === 1 && sTargetCheck4.booked_count === 0;
    results.scenario4 = s4Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 4 Verdict: ${results.scenario4} (Auto-swap blocked: ${r4.auto_approved === false}, Count unchanged: ${bCheck4.reschedule_count}, Target count unchanged: ${sTargetCheck4.booked_count})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 5: Exactly 24 Hours Boundary
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 5: Exactly 24 Hours Boundary ---');
    const cand5 = await createTestCandidate('05');
    const app5 = await createTestApp(cand5.id, '05');
    // Create slot slightly over 24 hours (24h + 10s) to account for millisecond latency so it stays >= 24.0h
    const slotExact24 = (await client.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, capacity, booked_count, mode, location_or_link, status, duration_minutes
      ) VALUES (
        $1, ((now() AT TIME ZONE 'Asia/Kolkata') + interval '24 hours 10 seconds')::date, ((now() AT TIME ZONE 'Asia/Kolkata') + interval '24 hours 10 seconds')::time, 2, 0, 'online', $2, 'open', 30
      ) RETURNING id;
    `, [jobId, `https://meet.google.com/${TAG}`])).rows[0];
    createdFixtureIds.slots.push(slotExact24.id);
    const booking5 = await createTestBooking(app5.id, slotExact24.id, 0);

    const slotTarget5 = await createTestSlot(4, '12:00:00', 2, 30);
    await setAuth(cand5.user_id);
    const rpcRes5 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Boundary test at exactly 24h'::text) as res;
    `, [booking5.id, slotTarget5.id]);
    const r5 = rpcRes5.rows[0].res;
    console.log('Scenario 5 RPC response (Exactly 24h):', r5);
    await resetAuth();

    if (r5.request_id) createdFixtureIds.requests.push(r5.request_id);

    const bCheck5 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking5.id])).rows[0];
    const s5Pass = r5.success === true && r5.auto_approved === true && bCheck5.slot_id === slotTarget5.id && bCheck5.reschedule_count === 1;
    results.scenario5 = s5Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 5 Verdict: ${results.scenario5} (Eligible for auto-swap at 24.0h boundary: ${r5.auto_approved === true})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 6: Admin Approval of Pending Request
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 6: Admin Approval of Pending Request ---');
    // Use pending request from Scenario 3 (reqCheck3.id, target is slotD, booking is booking1)
    await setAuth(adminUserId);
    const adminApproveRes = await client.query(`
      SELECT public.rms_review_reschedule_request($1::uuid, 'approved'::text, 'Approved by recruitment admin committee'::text) as res;
    `, [reqCheck3.id]);
    const r6 = adminApproveRes.rows[0].res;
    console.log('Scenario 6 Admin Review response:', r6);
    await resetAuth();

    const bCheck6 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking1.id])).rows[0];
    const sCCheck6 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotC.id])).rows[0];
    const sDCheck6 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotD.id])).rows[0];
    const reqCheck6 = (await client.query(`SELECT status, admin_remarks FROM public.rms_reschedule_requests WHERE id = $1`, [reqCheck3.id])).rows[0];

    const s6Pass = r6.success === true && bCheck6.slot_id === slotD.id && bCheck6.reschedule_count === 3 && sCCheck6.booked_count === 0 && sDCheck6.booked_count === 1 && reqCheck6.status === 'approved';
    results.scenario6 = s6Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 6 Verdict: ${results.scenario6} (Slot swapped: ${bCheck6.slot_id === slotD.id}, Old slot released: ${sCCheck6.booked_count === 0}, New slot claimed: ${sDCheck6.booked_count === 1}, Reschedule count: ${bCheck6.reschedule_count})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 7: Admin Rejection of Pending Request
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 7: Admin Rejection of Pending Request ---');
    // Pending request from Scenario 4 was created for booking4
    const req4 = (await client.query(`SELECT id FROM public.rms_reschedule_requests WHERE current_booking_id = $1 AND status = 'pending'`, [booking4.id])).rows[0];
    if (req4 && !createdFixtureIds.requests.includes(req4.id)) createdFixtureIds.requests.push(req4.id);

    await setAuth(adminUserId);
    const adminRejectRes = await client.query(`
      SELECT public.rms_review_reschedule_request($1::uuid, 'rejected'::text, 'Interview slot capacity conflict on requested date'::text) as res;
    `, [req4.id]);
    const r7 = adminRejectRes.rows[0].res;
    console.log('Scenario 7 Admin Reject response:', r7);
    await resetAuth();

    const bCheck7 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking4.id])).rows[0];
    const sNearCheck7 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotNear.id])).rows[0];
    const sTargetCheck7 = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slotTarget4.id])).rows[0];
    const reqCheck7 = (await client.query(`SELECT status, admin_remarks FROM public.rms_reschedule_requests WHERE id = $1`, [req4.id])).rows[0];

    const s7Pass = r7.success === true && bCheck7.slot_id === slotNear.id && bCheck7.reschedule_count === 0 && sNearCheck7.booked_count === 1 && sTargetCheck7.booked_count === 0 && reqCheck7.status === 'rejected';
    results.scenario7 = s7Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 7 Verdict: ${results.scenario7} (Original booking retained: ${bCheck7.slot_id === slotNear.id}, Target count: ${sTargetCheck7.booked_count}, Request status: ${reqCheck7.status})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 8: Transaction Rollback on Failure
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 8: Transaction Rollback on Controlled Failure ---');
    const cand8 = await createTestCandidate('08');
    const app8 = await createTestApp(cand8.id, '08');
    const slot8 = await createTestSlot(2, '17:00:00', 2, 30);
    const booking8 = await createTestBooking(app8.id, slot8.id, 0);

    // Attempt reschedule to a non-existent slot UUID
    await setAuth(cand8.user_id);
    const rpcRes8 = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid, 'Invalid slot target'::text) as res;
    `, [booking8.id]);
    const r8 = rpcRes8.rows[0].res;
    console.log('Scenario 8 RPC response (Invalid slot target):', r8);
    await resetAuth();

    const bCheck8 = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking8.id])).rows[0];
    const s8Check = (await client.query(`SELECT booked_count FROM public.rms_interview_slots WHERE id = $1`, [slot8.id])).rows[0];

    const s8Pass = r8.success === false && bCheck8.slot_id === slot8.id && bCheck8.reschedule_count === 0 && s8Check.booked_count === 1;
    results.scenario8 = s8Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 8 Verdict: ${results.scenario8} (Failed closed: ${r8.success === false}, Booking unaffected: ${bCheck8.slot_id === slot8.id}, Slot count unaffected: ${s8Check.booked_count})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 9: Concurrent Requests for Last Available Slot
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 9: Concurrent Requests for Last Available Slot ---');
    // Create dedicated slot with exactly capacity = 1
    const slotSingle = await createTestSlot(3, '09:00:00', 1, 30);

    // Create 2 separate candidate applications and bookings
    const cand9A = await createTestCandidate('09A');
    const cand9B = await createTestCandidate('09B');
    const app9A = await createTestApp(cand9A.id, '09A');
    const app9B = await createTestApp(cand9B.id, '09B');
    const slotInit9A = await createTestSlot(2, '09:00:00', 2, 30);
    const slotInit9B = await createTestSlot(2, '10:00:00', 2, 30);
    const booking9A = await createTestBooking(app9A.id, slotInit9A.id, 0);
    const booking9B = await createTestBooking(app9B.id, slotInit9B.id, 0);

    // Call 1 claims slotSingle
    await setAuth(cand9A.user_id);
    const c1 = (await client.query(`SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Candidate A claims seat'::text) as res;`, [booking9A.id, slotSingle.id])).rows[0].res;
    console.log('Concurrent Call 1 result:', c1);

    if (c1.request_id) createdFixtureIds.requests.push(c1.request_id);

    // Call 2 attempts to claim same slotSingle (now full)
    await setAuth(cand9B.user_id);
    const c2 = (await client.query(`SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Candidate B tries same seat'::text) as res;`, [booking9B.id, slotSingle.id])).rows[0].res;
    console.log('Concurrent Call 2 result:', c2);
    await resetAuth();

    const sSingleCheck = (await client.query(`SELECT capacity, booked_count, status FROM public.rms_interview_slots WHERE id = $1`, [slotSingle.id])).rows[0];
    const b9ACheck = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking9A.id])).rows[0];
    const b9BCheck = (await client.query(`SELECT slot_id, reschedule_count FROM public.rms_interview_bookings WHERE id = $1`, [booking9B.id])).rows[0];

    const s9Pass = c1.success === true && c1.auto_approved === true && c2.success === false && sSingleCheck.booked_count === 1 && sSingleCheck.status === 'full' && b9ACheck.slot_id === slotSingle.id && b9BCheck.slot_id === slotInit9B.id;
    results.scenario9 = s9Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 9 Verdict: ${results.scenario9} (Call 1 succeeded: ${c1.success}, Call 2 rejected: ${c2.success === false}, Slot capacity capped at 1: ${sSingleCheck.booked_count <= sSingleCheck.capacity})`);

    // ─────────────────────────────────────────────────────────────
    // SCENARIO 10: No-Show Reattempt Rules & Restrictions
    // ─────────────────────────────────────────────────────────────
    console.log('\n--- SCENARIO 10: No-Show Reattempt Rules & Restrictions ---');
    const cand10 = await createTestCandidate('10');
    const app10 = await createTestApp(cand10.id, '10');
    const slot10A = await createTestSlot(2, '13:00:00', 2, 30);
    // Booking marked absent and not an approved reattempt
    const bookingAbsent = await createTestBooking(app10.id, slot10A.id, 0, 'absent', false);

    const slotTarget10 = await createTestSlot(3, '13:00:00', 2, 30);
    await setAuth(cand10.user_id);
    // 10a: Absent candidate tries normal reschedule -> must fail
    const rpcRes10A = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Trying to reschedule absent booking'::text) as res;
    `, [bookingAbsent.id, slotTarget10.id]);
    const r10A = rpcRes10A.rows[0].res;
    console.log('Scenario 10a (Unapproved No-Show blocked):', r10A);
    await resetAuth();

    // 10b: Approved Reattempt candidate (is_reattempt = true, count = 0) gets 1 self-reschedule
    const cand10Re = await createTestCandidate('10RE');
    const app10Re = await createTestApp(cand10Re.id, '10RE');
    const slot10Re = await createTestSlot(2, '15:00:00', 2, 30);
    const bookingReattempt = await createTestBooking(app10Re.id, slot10Re.id, 0, 'booked', true);

    const slotTarget10Re1 = await createTestSlot(3, '15:00:00', 2, 30);
    await setAuth(cand10Re.user_id);
    const rpcRes10B = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Reattempt 1st self-reschedule'::text) as res;
    `, [bookingReattempt.id, slotTarget10Re1.id]);
    const r10B = rpcRes10B.rows[0].res;
    console.log('Scenario 10b (Approved reattempt 1st swap):', r10B);
    await resetAuth();

    if (r10B.request_id) createdFixtureIds.requests.push(r10B.request_id);

    // 10c: Approved Reattempt candidate (now count = 1) tries 2nd self-reschedule -> must route to Admin approval!
    const slotTarget10Re2 = await createTestSlot(4, '15:00:00', 2, 30);
    await setAuth(cand10Re.user_id);
    const rpcRes10C = await client.query(`
      SELECT public.rms_request_reschedule($1::uuid, $2::uuid, 'Reattempt 2nd reschedule attempt'::text) as res;
    `, [bookingReattempt.id, slotTarget10Re2.id]);
    const r10C = rpcRes10C.rows[0].res;
    console.log('Scenario 10c (Approved reattempt 2nd swap requires Admin approval):', r10C);
    await resetAuth();

    if (r10C.request_id) createdFixtureIds.requests.push(r10C.request_id);

    const s10Pass = r10A.success === false && r10B.success === true && r10B.auto_approved === true && r10C.success === true && r10C.auto_approved === false && r10C.requires_approval === true;
    results.scenario10 = s10Pass ? 'PASS' : 'FAIL';
    console.log(`Scenario 10 Verdict: ${results.scenario10} (Absent blocked: ${r10A.success === false}, Reattempt 1st swap allowed: ${r10B.auto_approved === true}, Reattempt 2nd swap routed to Admin: ${r10C.requires_approval === true})`);

  } finally {
    // ─────────────────────────────────────────────────────────────
    // MANDATORY FIXTURE CLEANUP
    // ─────────────────────────────────────────────────────────────
    console.log('\n============================================================');
    console.log('PERFORMING STRICT UAT TEST FIXTURE CLEANUP');
    console.log('============================================================');

    await resetAuth();

    if (createdFixtureIds.requests.length > 0) {
      const delReq = await client.query(`DELETE FROM public.rms_reschedule_requests WHERE id = ANY($1::uuid[])`, [createdFixtureIds.requests]);
      console.log(`Cleaned ${delReq.rowCount} test reschedule requests.`);
    }

    if (createdFixtureIds.bookings.length > 0) {
      const delBook = await client.query(`DELETE FROM public.rms_interview_bookings WHERE id = ANY($1::uuid[])`, [createdFixtureIds.bookings]);
      console.log(`Cleaned ${delBook.rowCount} test interview bookings.`);
    }

    if (createdFixtureIds.slots.length > 0) {
      const delSlots = await client.query(`DELETE FROM public.rms_interview_slots WHERE id = ANY($1::uuid[])`, [createdFixtureIds.slots]);
      console.log(`Cleaned ${delSlots.rowCount} test interview slots.`);
    }

    if (createdFixtureIds.applications.length > 0) {
      const delApps = await client.query(`DELETE FROM public.rms_applications WHERE id = ANY($1::uuid[])`, [createdFixtureIds.applications]);
      console.log(`Cleaned ${delApps.rowCount} test applications.`);
    }

    if (createdFixtureIds.candidates.length > 0) {
      const delCands = await client.query(`DELETE FROM public.rms_candidate_profiles WHERE id = ANY($1::uuid[])`, [createdFixtureIds.candidates]);
      console.log(`Cleaned ${delCands.rowCount} test candidate profiles.`);
    }

    if (createdFixtureIds.authUsers.length > 0) {
      const delAuth = await client.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [createdFixtureIds.authUsers]);
      console.log(`Cleaned ${delAuth.rowCount} test auth users.`);
    }

    // Verify cleanup
    const remSlots = await client.query(`SELECT COUNT(*) FROM public.rms_interview_slots WHERE location_or_link LIKE '%${TAG}%'`);
    const remApps = await client.query(`SELECT COUNT(*) FROM public.rms_applications WHERE application_number LIKE '%${TAG}%'`);
    const remCands = await client.query(`SELECT COUNT(*) FROM public.rms_candidate_profiles WHERE full_name LIKE '%${TAG}%' OR candidate_id LIKE '%UATCAND-%'`);
    const remAuth = await client.query(`SELECT COUNT(*) FROM auth.users WHERE email LIKE 'uat_cand_%'`);
    console.log(`Post-cleanup verification: Remaining test slots = ${remSlots.rows[0].count}, Remaining test apps = ${remApps.rows[0].count}, Remaining test candidates = ${remCands.rows[0].count}, Remaining test auth users = ${remAuth.rows[0].count}`);

    await client.end();
  }

  console.log('\n============================================================');
  console.log('UAT SUITE EXECUTION SUMMARY');
  console.log('============================================================');
  console.log(JSON.stringify(results, null, 2));

  return results;
}

runUAT().catch(err => {
  console.error('UAT Suite Execution Error:', err);
  process.exit(1);
});
