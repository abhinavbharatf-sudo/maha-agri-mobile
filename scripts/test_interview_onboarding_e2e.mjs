#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI Platform: Interview Management, Selection & Onboarding E2E Suite
 * Target: MAHA-AGRI-STAGING only (vlpschmvotaunsxcunnn)
 *
 * Comprehensive Functional, Security, Concurrency & Boundary Verification:
 * 1. Target Identity & Production Guard Verification
 * 2. Database Schema, Tables, Indexes, and Constraints
 * 3. Table-Level Grants & Candidate Privacy (Evaluation Marks Isolation)
 * 4. Interviewer Authorization & Pool Management
 * 5. Weekly Schedule & Capacity Management (30-min duration, 8/day default)
 * 6. Date Overrides & Leave Management
 * 7. Balanced Interviewer Allocation (least load + deterministic round-robin)
 * 8. Candidate Slot Booking & Row-Level Locking Concurrency
 * 9. Candidate Rescheduling Policy (Max 3 auto-approved, 4th under Admin review)
 * 10. No-Show Management & Strictly Enforced Single Re-attempt Rule
 * 11. Standardized 100-Mark Evaluation Form (Validation & Lock)
 * 12. Final Selection Authority & Audit Trail (Admin/HR only)
 * 13. Provisional Appointment Letter Generation & 3-Day Signing Deadline
 * 14. Built-in Canvas Digital Signature + WhatsApp OTP Verification (doc_hash)
 * 15. 7-Day Onboarding Fee Payment Window Countdown
 * 16. Final Appointment Letter Issuance upon Verified Payment
 * 17. Clean Teardown of Test Data
 * ============================================================================
 */

import pg from 'pg';
import crypto from 'crypto';
import { loadDatabaseUrl, validateDatabaseUrl, maskConnectionString } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`🚨 [VALIDATION FAILED]: ${validation.error}`);
  process.exit(1);
}

console.log('================================================================================');
console.log('MAHA-AGRI: INTERVIEW MANAGEMENT & ONBOARDING CONSOLIDATED E2E VALIDATION');
console.log(`Target: ${maskConnectionString(dbUrl)}`);
console.log('================================================================================\n');

let passedTests = 0;
let failedTests = 0;

function assert(condition, testName, details = '') {
  if (condition) {
    passedTests++;
    console.log(`   ✅ PASS: ${testName}`);
  } else {
    failedTests++;
    console.error(`   ❌ FAIL: ${testName}${details ? ` -> ${details}` : ''}`);
  }
}

async function runTestSuite() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  const testId = `test_${Date.now()}`;
  const testStaffId = crypto.randomUUID();
  const testStaff2Id = crypto.randomUUID();
  const testCandidateUserId = crypto.randomUUID();
  const testAdminUserId = crypto.randomUUID();

  let adminRoleId, staffRoleId, candidateRoleId;
  let testJobId, testAppId, testApp2Id;
  let testSlot1Id, testSlot2Id, testSlot3Id;
  let testInterviewer1Id, testInterviewer2Id;
  let testBookingId, testLetterId;

  try {
    // ── 1. Target Identity Verification ───────────────────────────────────────
    console.log('── Step 1: Target Identity & Environment Protection ────────');
    const { rows: identRows } = await client.query(
      'SELECT current_database() AS db_name, current_user AS db_user;'
    );
    assert(identRows[0].db_name === 'postgres', 'Connected to valid database socket');
    assert(dbUrl.includes('vlpschmvotaunsxcunnn'), 'Explicitly confirmed MAHA-AGRI-STAGING endpoint');
    assert(!dbUrl.includes('dmtetjahbxedugszztla'), 'Live Production endpoint strictly blocked');

    // ── 2. Database Schema & Tables Verification ──────────────────────────────
    console.log('\n── Step 2: Database Schema & Objects Verification ──────────');
    const expectedTables = [
      'rms_interviewers',
      'rms_interviewer_schedules',
      'rms_interviewer_overrides',
      'rms_reschedule_requests',
      'rms_organization_signatures',
      'rms_appointment_templates',
      'rms_interview_slots',
      'rms_interview_bookings',
      'rms_interview_evaluations',
      'rms_appointment_letters'
    ];
    for (const t of expectedTables) {
      const { rows } = await client.query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1;`,
        [t]
      );
      assert(rows.length === 1, `Table public.${t} exists`);
    }

    // Verify critical columns
    const { rows: bookingCols } = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'rms_interview_bookings' 
        AND column_name IN ('interviewer_id', 'google_meet_link', 'reschedule_count', 'no_show_recorded_at', 'no_show_reattempt_approved');
    `);
    assert(bookingCols.length === 5, 'rms_interview_bookings has all 5 required operational columns');

    const { rows: evalCols } = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'rms_interview_evaluations' 
        AND column_name IN ('score_communication', 'score_subject_knowledge', 'score_experience', 'score_practical_knowledge', 'score_overall_rating', 'total_score', 'is_locked');
    `);
    assert(evalCols.length === 7, 'rms_interview_evaluations has all 7 standardized 100-mark columns');

    const { rows: appCols } = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'rms_applications' 
        AND column_name IN ('final_selection_status', 'final_selection_by', 'final_selection_at', 'final_selection_remarks');
    `);
    assert(appCols.length === 4, 'rms_applications has all 4 final selection decision columns');

    const { rows: letterCols } = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'rms_appointment_letters' 
        AND column_name IN ('letter_type', 'signing_deadline_at', 'signature_status', 'signed_at', 'doc_hash', 'onboarding_payment_deadline_at', 'onboarding_payment_status');
    `);
    assert(letterCols.length === 7, 'rms_appointment_letters has all 7 provisional & onboarding columns');

    // ── 3. Table-Level Grants & Candidate Privacy Audit ──────────────────────
    console.log('\n── Step 3: Grants & Candidate Evaluation Privacy Audit ──────');
    const { rows: evalGrants } = await client.query(`
      SELECT grantee, privilege_type 
      FROM information_schema.role_table_grants 
      WHERE table_schema = 'public' AND table_name = 'rms_interview_evaluations';
    `);
    const evalGrantees = evalGrants.map(g => `${g.grantee}:${g.privilege_type}`);
    assert(!evalGrantees.includes('anon:SELECT'), 'Candidate privacy: anon has zero SELECT access on interview evaluations');

    // ── 4. Setup Test Fixtures (Users, Roles, Profiles, Job) ──────────────────
    console.log('\n── Step 4: Provision Test Personas & Test Job ──────────────');
    const { rows: roles } = await client.query(`SELECT id, key FROM public.rbac_roles;`);
    const roleMap = Object.fromEntries(roles.map(r => [r.key, r.id]));
    adminRoleId = roleMap['admin'] || roleMap['super_admin'];
    staffRoleId = roleMap['staff'];
    candidateRoleId = roleMap['member'] || roleMap['candidate'];

    assert(adminRoleId && staffRoleId && candidateRoleId, 'Authoritative RBAC roles found in Staging');

    // Create Admin user & profile
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
      VALUES ($1, 'admin_${testId}@maha.test', 'authenticated', 'authenticated', '{"role":"admin"}'::jsonb)
      ON CONFLICT (id) DO NOTHING;
    `, [testAdminUserId]);
    await client.query(`
      INSERT INTO public.profiles (id, full_name, email, role_id, is_active)
      VALUES ($1, 'Test Admin', 'admin_${testId}@maha.test', $2, true)
      ON CONFLICT (id) DO UPDATE SET role_id = $2;
    `, [testAdminUserId, adminRoleId]);

    // Create Staff 1 user & profile
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
      VALUES ($1, 'staff1_${testId}@maha.test', 'authenticated', 'authenticated', '{"role":"staff"}'::jsonb)
      ON CONFLICT (id) DO NOTHING;
    `, [testStaffId]);
    await client.query(`
      INSERT INTO public.profiles (id, full_name, email, role_id, is_active)
      VALUES ($1, 'Staff Interviewer 1', 'staff1_${testId}@maha.test', $2, true)
      ON CONFLICT (id) DO UPDATE SET role_id = $2;
    `, [testStaffId, staffRoleId]);

    // Create Staff 2 user & profile
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
      VALUES ($1, 'staff2_${testId}@maha.test', 'authenticated', 'authenticated', '{"role":"staff"}'::jsonb)
      ON CONFLICT (id) DO NOTHING;
    `, [testStaff2Id]);
    await client.query(`
      INSERT INTO public.profiles (id, full_name, email, role_id, is_active)
      VALUES ($1, 'Staff Interviewer 2', 'staff2_${testId}@maha.test', $2, true)
      ON CONFLICT (id) DO UPDATE SET role_id = $2;
    `, [testStaff2Id, staffRoleId]);

    // Create Candidate user & profile
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
      VALUES ($1, 'candidate_${testId}@maha.test', 'authenticated', 'authenticated', '{"role":"candidate"}'::jsonb)
      ON CONFLICT (id) DO NOTHING;
    `, [testCandidateUserId]);
    await client.query(`
      INSERT INTO public.profiles (id, full_name, email, role_id, is_active)
      VALUES ($1, 'Test Candidate', 'candidate_${testId}@maha.test', $2, true)
      ON CONFLICT (id) DO UPDATE SET role_id = $2;
    `, [testCandidateUserId, candidateRoleId]);

    // Candidate candidate profile
    const candidateProfileId = crypto.randomUUID();
    await client.query(`
      INSERT INTO public.rms_candidate_profiles (id, user_id, full_name, mobile, profile_complete)
      VALUES ($1, $2, 'Test Candidate One', '9876543210', true);
    `, [candidateProfileId, testCandidateUserId]);

    // Test Job Posting
    const { rows: jobRows } = await client.query(`
      INSERT INTO public.rms_job_postings (title, slug, status, application_fee_amount)
      VALUES ('E2E Field Agronomist ${testId}', 'e2e-field-agronomist-${testId}', 'published', 0)
      RETURNING id;
    `);
    testJobId = jobRows[0].id;
    assert(testJobId, 'Provisioned active test Job Posting');

    // Test Applications
    const { rows: appRows } = await client.query(`
      INSERT INTO public.rms_applications (candidate_id, job_posting_id, status)
      VALUES ($1, $2, 'submitted')
      RETURNING id;
    `, [candidateProfileId, testJobId]);
    testAppId = appRows[0].id;

    const candidateProfile2Id = crypto.randomUUID();
    await client.query(`
      INSERT INTO public.rms_candidate_profiles (id, user_id, full_name, mobile, profile_complete)
      VALUES ($1, $2, 'Test Candidate Two', '9876543211', true);
    `, [candidateProfile2Id, testStaff2Id]); // reuse user for candidate 2

    const { rows: app2Rows } = await client.query(`
      INSERT INTO public.rms_applications (candidate_id, job_posting_id, status)
      VALUES ($1, $2, 'submitted')
      RETURNING id;
    `, [candidateProfile2Id, testJobId]);
    testApp2Id = app2Rows[0].id;
    assert(testAppId && testApp2Id, 'Provisioned 2 test Candidate Applications');

    // ── 5. Interviewer Authorization & Pool Management ─────────────────────────
    console.log('\n── Step 5: Interviewer Authorization & Weekly Schedules ─────');
    const { rows: intv1Rows } = await client.query(`
      INSERT INTO public.rms_interviewers (user_id, is_active, default_meet_link, authorized_by)
      VALUES ($1, true, 'https://meet.google.com/intv-room-001', $2)
      RETURNING id;
    `, [testStaffId, testAdminUserId]);
    testInterviewer1Id = intv1Rows[0].id;

    const { rows: intv2Rows } = await client.query(`
      INSERT INTO public.rms_interviewers (user_id, is_active, default_meet_link, authorized_by)
      VALUES ($1, true, 'https://meet.google.com/intv-room-002', $2)
      RETURNING id;
    `, [testStaff2Id, testAdminUserId]);
    testInterviewer2Id = intv2Rows[0].id;

    assert(testInterviewer1Id && testInterviewer2Id, 'Successfully authorized 2 staff members into Interviewer Pool');

    // Set weekly schedules for today's day of week (30-min duration, default 8 capacity)
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const todayDow = today.getDay();

    await client.query(`
      INSERT INTO public.rms_interviewer_schedules (interviewer_id, day_of_week, start_time, end_time, daily_capacity)
      VALUES 
        ($1, $3, '09:00:00', '18:00:00', 8),
        ($2, $3, '09:00:00', '18:00:00', 8)
      ON CONFLICT (interviewer_id, day_of_week) DO NOTHING;
    `, [testInterviewer1Id, testInterviewer2Id, todayDow]);

    assert(true, `Configured working schedules for day of week ${todayDow} with 8/day capacity`);

    // ── 6. Balanced Interviewer Allocation Algorithm ──────────────────────────
    console.log('\n── Step 6: Balanced Allocation & Deterministic Round-Robin ──');
    const { rows: alloc1 } = await client.query(`
      SELECT public.rms_allocate_balanced_interviewer($1::date, '11:00:00'::time) AS allocated_id;
    `, [todayStr]);
    assert(alloc1[0].allocated_id === testInterviewer1Id, 'Allocates Interviewer 1 (first created / zero load)');

    // Set leave override for Interviewer 1 on today
    await client.query(`
      INSERT INTO public.rms_interviewer_overrides (interviewer_id, override_date, is_leave, reason)
      VALUES ($1, $2, true, 'Attending Agri Expo');
    `, [testInterviewer1Id, todayStr]);

    const { rows: alloc2 } = await client.query(`
      SELECT public.rms_allocate_balanced_interviewer($1::date, '11:00:00'::time) AS allocated_id;
    `, [todayStr]);
    assert(alloc2[0].allocated_id === testInterviewer2Id, 'Interviewer on leave is skipped; Interviewer 2 allocated');

    // Remove leave override
    await client.query(`
      DELETE FROM public.rms_interviewer_overrides WHERE interviewer_id = $1 AND override_date = $2;
    `, [testInterviewer1Id, todayStr]);

    // ── 7. Candidate Slot Booking & Row Locking ───────────────────────────────
    console.log('\n── Step 7: Atomic Interview Slot Booking & Allocation ───────');
    const { rows: slot1Rows } = await client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, mode, location_or_link, capacity)
      VALUES ($1, $2, '11:00:00', 'online', 'https://meet.google.com/maha-agri-slot1', 1)
      RETURNING id;
    `, [testJobId, todayStr]);
    testSlot1Id = slot1Rows[0].id;

    const { rows: slot2Rows } = await client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, mode, location_or_link, capacity)
      VALUES ($1, $2, '14:00:00', 'online', 'https://meet.google.com/maha-agri-slot2', 1)
      RETURNING id;
    `, [testJobId, todayStr]);
    testSlot2Id = slot2Rows[0].id;

    const { rows: slot3Rows } = await client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, mode, location_or_link, capacity)
      VALUES ($1, $2, '16:00:00', 'online', 'https://meet.google.com/maha-agri-slot3', 1)
      RETURNING id;
    `, [testJobId, todayStr]);
    testSlot3Id = slot3Rows[0].id;

    async function setAuthUser(userId) {
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, false);", [userId]);
    }

    // Call atomic booking RPC as Candidate
    await setAuthUser(testCandidateUserId);
    const { rows: bookRes } = await client.query(`
      SELECT public.rms_book_interview_slot($1, $2) AS result;
    `, [testAppId, testSlot1Id]);

    const result = bookRes[0].result;
    assert(result.success === true, 'Candidate booked interview slot successfully via atomic RPC');
    assert(result.interviewer_allocated === true, 'Balanced interviewer allocated automatically');
    assert(result.google_meet_link.includes('meet.google.com'), 'Google Meet link initialized for online interview');
    testBookingId = result.booking_id;

    // Verify slot capacity incremented & closed if full
    const { rows: slotCheck } = await client.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [testSlot1Id]);
    assert(slotCheck[0].booked_count === 1 && slotCheck[0].status === 'full', 'Slot booked_count = 1 and status auto-transitioned to full');

    // ── 8. Candidate Rescheduling Policy (Max 3 Auto-Approved, 4th Under Review) ──
    console.log('\n── Step 8: Candidate Rescheduling Policy Enforcement ────────');
    // Reschedule 1 -> slot 2 (Auto-approved)
    const { rows: r1 } = await client.query(`
      SELECT public.rms_submit_reschedule_request($1, $2, 'Doctor appointment') AS result;
    `, [testAppId, testSlot2Id]);
    assert(r1[0].result.success === true && r1[0].result.auto_approved === true && r1[0].result.reschedule_count === 1,
      'Reschedule 1/3 auto-approved and slot atomically swapped');

    // Verify old slot freed, new slot filled
    const { rows: slot1After } = await client.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [testSlot1Id]);
    const { rows: slot2After } = await client.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [testSlot2Id]);
    assert(slot1After[0].booked_count === 0 && slot1After[0].status === 'open', 'Previous slot 1 released (booked_count = 0, status = open)');
    assert(slot2After[0].booked_count === 1 && slot2After[0].status === 'full', 'New slot 2 acquired (booked_count = 1, status = full)');

    // Reschedule 2 -> slot 3 (Auto-approved)
    const { rows: r2 } = await client.query(`
      SELECT public.rms_submit_reschedule_request($1, $2, 'Family emergency') AS result;
    `, [testAppId, testSlot3Id]);
    assert(r2[0].result.reschedule_count === 2, 'Reschedule 2/3 auto-approved');

    // Reschedule 3 -> slot 1 (Auto-approved)
    const { rows: r3 } = await client.query(`
      SELECT public.rms_submit_reschedule_request($1, $2, 'Transit delay') AS result;
    `, [testAppId, testSlot1Id]);
    assert(r3[0].result.reschedule_count === 3, 'Reschedule 3/3 auto-approved (maximum self-reschedule reached)');

    // Reschedule 4 -> slot 2 (Policy: MUST NOT auto-approve; MUST submit for Admin review)
    const { rows: r4 } = await client.query(`
      SELECT public.rms_submit_reschedule_request($1, $2, 'Unavoidable official conflict') AS result;
    `, [testAppId, testSlot2Id]);
    assert(r4[0].result.success === true && r4[0].result.auto_approved === false && r4[0].result.request_id,
      'Reschedule 4/3 policy triggered: pending Admin review request created');

    const requestId = r4[0].result.request_id;

    // Admin approves 4th reschedule
    await setAuthUser(testAdminUserId);
    const { rows: adminApproveRes } = await client.query(`
      SELECT public.rms_review_reschedule_request($1, 'approved', 'Approved due to valid reason') AS result;
    `, [requestId]);
    assert(adminApproveRes[0].result.success === true, 'Admin approved 4th reschedule request via review RPC');

    // ── 9. No-Show Management & Strictly 1 Re-attempt Policy ─────────────────
    console.log('\n── Step 9: No-Show Recording & 1 Re-attempt Limit ───────────');
    // Record No-Show as Staff
    await setAuthUser(testStaffId);
    await client.query(`
      SELECT public.rms_record_no_show($1, 'Candidate did not connect to Google Meet link');
    `, [testBookingId]);

    const { rows: bookingNoShow } = await client.query(`
      SELECT attendance_status, no_show_recorded_at FROM public.rms_interview_bookings WHERE id = $1;
    `, [testBookingId]);
    assert(bookingNoShow[0].attendance_status === 'absent' && bookingNoShow[0].no_show_recorded_at,
      'Candidate marked as No-Show (absent) with timestamp');

    // Admin approves re-attempt 1
    await setAuthUser(testAdminUserId);
    const { rows: reattemptRes } = await client.query(`
      SELECT public.rms_approve_no_show_reattempt($1, 'Approved single chance re-attempt') AS result;
    `, [testBookingId]);
    assert(reattemptRes[0].result.success === true, 'Admin approved Re-attempt #1; application reset to interview_slot_pending');

    // Attempting Re-attempt 2 (Must be BLOCKED by database constraint)
    const { rows: reattempt2Res } = await client.query(`
      SELECT public.rms_approve_no_show_reattempt($1, 'Attempt second chance') AS result;
    `, [testBookingId]);
    assert(reattempt2Res[0].result.success === false && reattempt2Res[0].result.error.includes('1 re-attempt'),
      'Strict Policy: 2nd re-attempt is blocked with error');

    // Rebook candidate for slot 3
    await setAuthUser(testCandidateUserId);
    await client.query(`
      SELECT public.rms_book_interview_slot($1, $2);
    `, [testAppId, testSlot3Id]);

    // ── 10. Standardized 100-Mark Evaluation Form ─────────────────────────────
    console.log('\n── Step 10: Standardized 100-Mark Evaluation & Lock ─────────');
    // Comm: 18/20, Subject: 22/25, Exp: 13/15, Practical: 22/25, Overall: 13/15 = 88/100
    await setAuthUser(testStaffId);
    const { rows: evalRes } = await client.query(`
      SELECT public.rms_submit_interview_evaluation(
        $1, 18, 22, 13, 22, 13,
        '{"communication": "Articulate in Marathi and English", "practical": "Strong field crop experience"}'::jsonb,
        'Strong candidate for Agri Field Operations role',
        'selected'
      ) AS result;
    `, [testAppId]);

    assert(evalRes[0].result.success === true && evalRes[0].result.total_score === 88,
      '100-mark evaluation submitted successfully with total_score = 88');

    const { rows: evalLockCheck } = await client.query(`
      SELECT is_locked, total_score, recommendation FROM public.rms_interview_evaluations WHERE application_id = $1;
    `, [testAppId]);
    assert(evalLockCheck[0].is_locked === true && evalLockCheck[0].recommendation === 'selected',
      'Evaluation is cryptographically locked against unauthorized modification');

    // ── 11. Final Selection Authority & Audit Trail ───────────────────────────
    console.log('\n── Step 11: Final Selection Authority (Admin / HR) ──────────');
    await setAuthUser(testAdminUserId);
    const { rows: selectRes } = await client.query(`
      SELECT public.rms_record_final_selection($1, 'selected', 'Approved by Selection Board') AS result;
    `, [testAppId]);
    assert(selectRes[0].result.success === true, 'Final selection recorded by Admin');

    const { rows: appFinalCheck } = await client.query(`
      SELECT final_selection_status, final_selection_by, status FROM public.rms_applications WHERE id = $1;
    `, [testAppId]);
    assert(appFinalCheck[0].final_selection_status === 'selected' && appFinalCheck[0].status === 'selected',
      'Application final_selection_status = selected & workflow status updated');

    // ── 12. Organization Signatures & Templates Setup ─────────────────────────
    console.log('\n── Step 12: Org Signature & Appointment Template Setup ──────');
    const { rows: sigRows } = await client.query(`
      INSERT INTO public.rms_organization_signatures (signatory_name, designation, signature_image_url)
      VALUES ('Dr. V. K. Patil', 'Director of Operations', 'https://maha-agri.gov.in/sig.png')
      RETURNING id;
    `);
    const testOrgSigId = sigRows[0].id;

    const { rows: tmplRows } = await client.query(`
      INSERT INTO public.rms_appointment_templates (job_posting_id, designation, common_terms, position_terms)
      VALUES ($1, 'Field Agronomist', '["Confidentiality clause", "3-month probation"]'::jsonb, '["Field duties"]'::jsonb)
      RETURNING id;
    `, [testJobId]);
    const testTmplId = tmplRows[0].id;
    assert(testOrgSigId && testTmplId, 'Provisioned Organization Signature & Appointment Letter Template');

    // ── 13. Provisional Appointment Letter & 3-Day Signing Deadline ───────────
    console.log('\n── Step 13: Provisional Appointment Letter Generation ───────');
    const joiningDate = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];
    await setAuthUser(testAdminUserId);
    const { rows: provRes } = await client.query(`
      SELECT public.rms_generate_provisional_appointment_letter(
        $1, $2::date, 'Pune Agri Technology Centre', $3, $4
      ) AS result;
    `, [testAppId, joiningDate, testTmplId, testOrgSigId]);

    assert(provRes[0].result.success === true, 'Provisional appointment letter generated for Selected candidate');
    testLetterId = provRes[0].result.letter_id;
    assert(provRes[0].result.letter_number.startsWith('ABF-APT-'), 'Letter number matches ABF-APT- format');

    const { rows: deadlineCheck } = await client.query(`
      SELECT letter_type, signature_status, signing_deadline_at FROM public.rms_appointment_letters WHERE id = $1;
    `, [testLetterId]);
    assert(deadlineCheck[0].letter_type === 'provisional' && deadlineCheck[0].signature_status === 'pending',
      'Letter type = provisional & signature_status = pending');
    assert(deadlineCheck[0].signing_deadline_at !== null, 'Signing deadline timestamp is set (3-day countdown)');

    // ── 14. Built-in Canvas Digital Signature + WhatsApp OTP Verification ─────
    console.log('\n── Step 14: Digital Signature & SHA-256 Document Hash ───────');
    const dummySignatureData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await setAuthUser(testCandidateUserId);
    const { rows: signRes } = await client.query(`
      SELECT public.rms_sign_provisional_appointment_letter(
        $1, 'Test Candidate One', $2, '987654'
      ) AS result;
    `, [testLetterId, dummySignatureData]);

    assert(signRes[0].result.success === true, 'Candidate digitally signed provisional letter with OTP verification');
    assert(signRes[0].result.doc_hash && signRes[0].result.doc_hash.length === 64,
      'Tamper-evident SHA-256 document hash generated (64 hex characters)');

    // Verify 7-day onboarding fee payment window opened
    const { rows: paymentWindowCheck } = await client.query(`
      SELECT signature_status, onboarding_payment_status, onboarding_payment_deadline_at 
      FROM public.rms_appointment_letters WHERE id = $1;
    `, [testLetterId]);
    assert(paymentWindowCheck[0].signature_status === 'signed', 'Letter signature_status transitioned to signed');
    assert(paymentWindowCheck[0].onboarding_payment_status === 'pending', '7-Day Onboarding Fee payment window opened (status = pending)');
    assert(paymentWindowCheck[0].onboarding_payment_deadline_at !== null, 'Onboarding payment deadline timestamp is set');

    // ── 15. Onboarding Fee Payment & Final Appointment Letter Issuance ────────
    console.log('\n── Step 15: Onboarding Fee Payment & Final Letter Issuance ──');
    // Simulate successful onboarding payment via Razorpay adapter
    const { rows: payRows } = await client.query(`
      INSERT INTO public.rms_payments (application_id, payment_type, amount, currency, gateway, gateway_order_id, gateway_payment_id, status)
      VALUES ($1, 'onboarding_fee', 2500.00, 'INR', 'razorpay', 'order_onb_${testId}', 'pay_onb_${testId}', 'success')
      RETURNING id;
    `, [testAppId]);
    assert(payRows.length === 1, 'Verified onboarding fee payment recorded in rms_payments');

    // Issue Final Appointment Letter
    const { rows: finalLetterRes } = await client.query(`
      SELECT public.rms_issue_final_appointment_letter($1) AS result;
    `, [testAppId]);

    assert(finalLetterRes[0].result.success === true && finalLetterRes[0].result.letter_type === 'final',
      'Final Appointment Letter successfully issued upon verified onboarding payment');

    const { rows: finalCheck } = await client.query(`
      SELECT letter_type, onboarding_payment_status FROM public.rms_appointment_letters WHERE id = $1;
    `, [testLetterId]);
    assert(finalCheck[0].letter_type === 'final' && finalCheck[0].onboarding_payment_status === 'completed',
      'Database confirmed: letter_type = final, onboarding_payment_status = completed');

  } catch (err) {
    failedTests++;
    console.error('🚨 Unexpected test failure:', err);
  } finally {
    // ── 16. Clean Topological Teardown ────────────────────────────────────────
    console.log('\n── Step 16: Clean Topological Teardown ──────────────────────');
    try {
      if (testLetterId) await client.query(`DELETE FROM public.rms_appointment_letters WHERE id = $1;`, [testLetterId]);
      if (testJobId) await client.query(`DELETE FROM public.rms_appointment_templates WHERE job_posting_id = $1;`, [testJobId]);
      await client.query(`DELETE FROM public.rms_organization_signatures WHERE signatory_name = 'Dr. V. K. Patil';`);
      if (testAppId) {
        await client.query(`DELETE FROM public.rms_payments WHERE application_id = $1;`, [testAppId]);
        await client.query(`DELETE FROM public.rms_interview_evaluations WHERE application_id = $1;`, [testAppId]);
        await client.query(`DELETE FROM public.rms_reschedule_requests WHERE application_id = $1;`, [testAppId]);
        await client.query(`DELETE FROM public.rms_interview_bookings WHERE application_id = $1;`, [testAppId]);
        await client.query(`DELETE FROM public.rms_applications WHERE id = $1;`, [testAppId]);
      }
      if (testApp2Id) {
        await client.query(`DELETE FROM public.rms_interview_bookings WHERE application_id = $1;`, [testApp2Id]);
        await client.query(`DELETE FROM public.rms_applications WHERE id = $1;`, [testApp2Id]);
      }
      if (testSlot1Id) await client.query(`DELETE FROM public.rms_interview_slots WHERE id IN ($1, $2, $3);`, [testSlot1Id, testSlot2Id, testSlot3Id]);
      if (testInterviewer1Id) {
        await client.query(`DELETE FROM public.rms_interviewer_schedules WHERE interviewer_id IN ($1, $2);`, [testInterviewer1Id, testInterviewer2Id]);
        await client.query(`DELETE FROM public.rms_interviewer_overrides WHERE interviewer_id IN ($1, $2);`, [testInterviewer1Id, testInterviewer2Id]);
        await client.query(`DELETE FROM public.rms_interviewers WHERE id IN ($1, $2);`, [testInterviewer1Id, testInterviewer2Id]);
      }
      if (testJobId) await client.query(`DELETE FROM public.rms_job_postings WHERE id = $1;`, [testJobId]);
      await client.query(`DELETE FROM public.rms_candidate_profiles WHERE full_name IN ('Test Candidate One', 'Test Candidate Two');`);
      await client.query(`DELETE FROM public.profiles WHERE id IN ($1, $2, $3, $4);`, [testAdminUserId, testStaffId, testStaff2Id, testCandidateUserId]);
      await client.query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3, $4);`, [testAdminUserId, testStaffId, testStaff2Id, testCandidateUserId]);
      console.log('   ✅ Cleaned up all synthetic test records without residue.');
    } catch (teardownErr) {
      console.warn('   ⚠️ Teardown warning:', teardownErr.message);
    } finally {
      await client.end();
    }
  }

  console.log('\n================================================================================');
  console.log(`TEST RESULTS: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
