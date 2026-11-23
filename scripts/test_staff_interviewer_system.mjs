#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Staff User Management & Interviewer Authorization Test Suite
 * Script: test_staff_interviewer_system.mjs
 * Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
 *
 * Scope:
 *   Suite 1: Staff User Management (Create, List, Update, Deactivate, Reactivate, Filters)
 *   Suite 2: Interviewer Authorization (Authorize, Duplicate Check, Deauth Reason, Reactivate, Audit Log)
 *   Suite 3: Security & RLS Isolation (Anon/Candidate Boundaries, Inactive Staff Allocation Guard)
 *   Suite 4: RMS Core Regression (Slot Booking, Balanced Allocation, Meet Link, 4th Reschedule, Letters, Payments)
 * ============================================================================
 */

import pg from 'pg';
import crypto from 'crypto';
import {
  loadDatabaseUrl,
  validateDatabaseUrl,
  STAGING_PROJECT_REF,
  PRODUCTION_PROJECT_REF
} from './deploy_batch1.mjs';

const { Client } = pg;

let passedCount = 0;
let failedCount = 0;
const testResults = [];

function assert(condition, category, testName, detail = '') {
  const status = condition ? 'PASS' : 'FAIL';
  if (condition) {
    passedCount++;
    console.log(`  ✅ [${category}] ${testName} ${detail ? `(${detail})` : ''}`);
  } else {
    failedCount++;
    console.error(`  ❌ [${category}] ${testName} ${detail ? `(${detail})` : ''}`);
  }
  testResults.push({ category, testName, status, detail });
}

async function main() {
  const dbUrl = loadDatabaseUrl();
  const validation = validateDatabaseUrl(dbUrl);
  if (!validation.valid) {
    console.error(`🚨 Connection blocked: ${validation.error}`);
    process.exit(1);
  }

  console.log('====================================================================');
  console.log('MAHA-AGRI: Staff User Management & Interviewer Authorization Verification');
  console.log(`Target:      MAHA-AGRI-STAGING (${validation.parsed.hostname})`);
  console.log(`Database:    ${validation.parsed.database} (User: ${validation.parsed.username})`);
  console.log('====================================================================\n');

  // Hard safety check
  const isStagingTarget = validation.parsed.username.includes(STAGING_PROJECT_REF) || validation.parsed.hostname.includes(STAGING_PROJECT_REF);
  const isProdTarget = validation.parsed.username.includes(PRODUCTION_PROJECT_REF) || validation.parsed.hostname.includes(PRODUCTION_PROJECT_REF);
  assert(isStagingTarget, 'SAFETY', 'Staging project ref verified', STAGING_PROJECT_REF);
  assert(!isProdTarget, 'SAFETY', 'Production project strictly blocked', PRODUCTION_PROJECT_REF);

  if (!isStagingTarget || isProdTarget) {
    console.error('CRITICAL ABORT: Destination is not verified staging.');
    process.exit(1);
  }

  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  const timestamp = Date.now();
  const testStaffEmail1 = `test_csm_${timestamp}@maha-agri.gov.in`;
  const testStaffEmail2 = `test_interviewer_${timestamp}@maha-agri.gov.in`;
  let testStaffId1 = null;
  let testStaffId2 = null;
  let adminUserId = null;

  const CANONICAL_WHITELIST = new Set([
    '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976',
    'e95fa392-157b-4fb2-863c-27d9993022b8',
    '926c4796-ae52-4fca-b5db-b4335f5090a0',
    'f97e87bf-b065-4ca9-8b6b-455f68914b4c',
    '2c51c398-f6a8-4bb3-8fa1-9e958b58af9b',
    '33333333-3333-3333-3333-333333333333',
    'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8'
  ]);
  const trackedCreatedUserIds = new Set();

  try {
    // Ensure standard test roles and Admin persona
    const { rows: roles } = await client.query('SELECT id, key FROM public.rbac_roles;');
    const roleMap = Object.fromEntries(roles.map(r => [r.key, r.id]));
    const adminRoleId = roleMap['admin'] || roleMap['super_admin'];

    adminUserId = '33333333-3333-3333-3333-333333333333';
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role) VALUES ($1, 'admin.test@maha-agri.gov.in', 'authenticated', 'authenticated')
      ON CONFLICT (id) DO NOTHING;
    `, [adminUserId]);
    await client.query(`
      INSERT INTO public.profiles (id, email, full_name, role_id, is_active, designation, department)
      VALUES ($1, 'admin.test@maha-agri.gov.in', 'Admin Testing Authority', $2, true, 'Admin', 'Administration')
      ON CONFLICT (id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = true, designation = 'Admin';
    `, [adminUserId, adminRoleId]);

    console.log(`Using admin actor: Admin Testing Authority (${adminUserId})`);

    console.log('\n────────────────────────────────────────────────────────────────────');
    console.log('SUITE 1: STAFF USER MANAGEMENT & DIRECTORY');
    console.log('────────────────────────────────────────────────────────────────────');

    // 1.1 Create Staff User 1: CSM
    const createStaff1Res = await client.query(`
      SELECT public.rms_create_or_invite_staff(
        $1::text,
        $2::text,
        'CSM'::text,
        'Customer Support'::text,
        'staff'::text
      ) as result;
    `, [testStaffEmail1, 'Aarav Patil - CSM Lead']);

    const res1 = createStaff1Res.rows[0]?.result;
    assert(res1?.success === true, 'STAFF_MGMT', 'Create Staff User with CSM designation', `id: ${res1?.user_id}`);
    testStaffId1 = res1?.user_id;
    if (testStaffId1) trackedCreatedUserIds.add(testStaffId1);

    // 1.2 Create Staff User 2: Independent Interviewer
    const createStaff2Res = await client.query(`
      SELECT public.rms_create_or_invite_staff(
        $1::text,
        $2::text,
        'Independent Interviewer'::text,
        'Recruitment Operations'::text,
        'staff'::text
      ) as result;
    `, [testStaffEmail2, 'Dr. Priya Deshmukh - Independent Expert']);

    const res2 = createStaff2Res.rows[0]?.result;
    assert(res2?.success === true, 'STAFF_MGMT', 'Create Staff User with Independent Interviewer designation', `id: ${res2?.user_id}`);
    testStaffId2 = res2?.user_id;
    if (testStaffId2) trackedCreatedUserIds.add(testStaffId2);

    // 1.3 Verify both users in directory
    const dirRes = await client.query(`
      SELECT * FROM public.rms_list_staff_directory();
    `);
    const staff1InDir = dirRes.rows.find(s => s.id === testStaffId1);
    const staff2InDir = dirRes.rows.find(s => s.id === testStaffId2);

    assert(!!staff1InDir, 'STAFF_MGMT', 'Staff User 1 listed in staff directory', staff1InDir?.email);
    assert(staff1InDir?.designation === 'CSM', 'STAFF_MGMT', 'Staff User 1 designation matches CSM', staff1InDir?.designation);
    assert(staff1InDir?.department === 'Customer Support', 'STAFF_MGMT', 'Staff User 1 department matches Customer Support', staff1InDir?.department);

    assert(!!staff2InDir, 'STAFF_MGMT', 'Staff User 2 listed in staff directory', staff2InDir?.email);
    assert(staff2InDir?.designation === 'Independent Interviewer', 'STAFF_MGMT', 'Staff User 2 designation matches Independent Interviewer', staff2InDir?.designation);
    assert(staff2InDir?.department === 'Recruitment Operations', 'STAFF_MGMT', 'Staff User 2 department matches Recruitment Operations', staff2InDir?.department);

    // 1.4 Update Designation and Department
    const updateRes = await client.query(`
      SELECT public.rms_update_staff_profile(
        $1::uuid,
        'Aarav Patil - Senior HR Lead'::text,
        'HR'::text,
        'Human Resources'::text,
        'staff'::text
      ) as result;
    `, [testStaffId1]);

    assert(updateRes.rows[0]?.result?.success === true, 'STAFF_MGMT', 'Update staff designation from CSM to HR');

    const verifyUpdate = await client.query(`
      SELECT full_name, designation, department FROM public.profiles WHERE id = $1;
    `, [testStaffId1]);
    assert(verifyUpdate.rows[0]?.designation === 'HR', 'STAFF_MGMT', 'Profile reflects updated designation HR', verifyUpdate.rows[0]?.designation);
    assert(verifyUpdate.rows[0]?.department === 'Human Resources', 'STAFF_MGMT', 'Profile reflects updated department Human Resources', verifyUpdate.rows[0]?.department);

    // 1.5 Deactivate Staff User
    const deactRes = await client.query(`
      SELECT public.rms_toggle_staff_status(
        $1::uuid,
        false,
        'Temporary Leave of Absence'::text
      ) as result;
    `, [testStaffId1]);

    assert(deactRes.rows[0]?.result?.success === true, 'STAFF_MGMT', 'Deactivate staff user account');
    const verifyDeact = await client.query(`SELECT is_active FROM public.profiles WHERE id = $1;`, [testStaffId1]);
    assert(verifyDeact.rows[0]?.is_active === false, 'STAFF_MGMT', 'Profile is_active flag is false');

    // 1.6 Reactivate Staff User
    const reactRes = await client.query(`
      SELECT public.rms_toggle_staff_status(
        $1::uuid,
        true,
        'Returned from Leave'::text
      ) as result;
    `, [testStaffId1]);

    assert(reactRes.rows[0]?.result?.success === true, 'STAFF_MGMT', 'Reactivate staff user account');
    const verifyReact = await client.query(`SELECT is_active FROM public.profiles WHERE id = $1;`, [testStaffId1]);
    assert(verifyReact.rows[0]?.is_active === true, 'STAFF_MGMT', 'Profile is_active flag is true');

    // 1.7 Filter Directory by Designation & Status
    // p_search, p_department, p_designation, p_status
    const filterDesignationRes = await client.query(`
      SELECT * FROM public.rms_list_staff_directory(NULL, NULL, 'HR', 'active');
    `);
    const foundInHr = filterDesignationRes.rows.some(s => s.id === testStaffId1);
    assert(foundInHr, 'STAFF_MGMT', 'Directory filter by designation=HR finds updated user');

    const filterSearchRes = await client.query(`
      SELECT * FROM public.rms_list_staff_directory('Independent Expert', NULL, NULL, NULL);
    `);
    const foundInSearch = filterSearchRes.rows.some(s => s.id === testStaffId2);
    assert(foundInSearch, 'STAFF_MGMT', 'Directory search query matches user by name');


    console.log('\n────────────────────────────────────────────────────────────────────');
    console.log('SUITE 2: INTERVIEWER AUTHORIZATION & AUDIT TRAIL');
    console.log('────────────────────────────────────────────────────────────────────');

    // 2.1 Authorize Staff 1 as Interviewer
    const authIntv1Res = await client.query(`
      SELECT public.rms_authorize_interviewer(
        $1::uuid,
        'https://meet.google.com/test-room-aarav'::text
      ) as result;
    `, [testStaffId1]);

    const auth1Result = authIntv1Res.rows[0]?.result;
    assert(auth1Result?.success === true, 'INTERVIEWER_AUTH', 'Authorize Staff User 1 as Interviewer', `Interviewer ID: ${auth1Result?.interviewer_id}`);
    const interviewerId1 = auth1Result?.interviewer_id;

    // Verify interviewer record
    const intvRecord = await client.query(`
      SELECT * FROM public.rms_interviewers WHERE id = $1;
    `, [interviewerId1]);
    assert(intvRecord.rows[0]?.is_active === true, 'INTERVIEWER_AUTH', 'Interviewer record is_active is true');
    assert(intvRecord.rows[0]?.role_at_authorization === 'HR', 'INTERVIEWER_AUTH', 'role_at_authorization correctly preserved as HR');
    assert(intvRecord.rows[0]?.default_meet_link === 'https://meet.google.com/test-room-aarav', 'INTERVIEWER_AUTH', 'default_meet_link persisted correctly');

    // 2.2 Verify Audit Log for Authorization
    const auditLogs1 = await client.query(`
      SELECT * FROM public.rms_get_interviewer_audit_history($1::uuid);
    `, [interviewerId1]);
    assert(auditLogs1.rows.length >= 1, 'INTERVIEWER_AUTH', 'Interviewer audit log created', `Count: ${auditLogs1.rows.length}`);
    assert(auditLogs1.rows[0]?.action?.toUpperCase() === 'AUTHORIZED', 'INTERVIEWER_AUTH', 'Initial audit action is AUTHORIZED', auditLogs1.rows[0]?.action);
    assert(auditLogs1.rows[0]?.designation_at_time === 'HR', 'INTERVIEWER_AUTH', 'Audit entry recorded designation_at_time as HR');

    // 2.3 Duplicate Authorization Protection
    const duplicateRes = await client.query(`
      SELECT public.rms_authorize_interviewer(
        $1::uuid,
        'https://meet.google.com/test-room-duplicate'::text
      ) as result;
    `, [testStaffId1]);

    const dupResult = duplicateRes.rows[0]?.result;
    assert(dupResult?.success === false && dupResult?.code === 'ALREADY_ACTIVE', 'INTERVIEWER_AUTH', 'Duplicate authorization blocked with ALREADY_ACTIVE code');

    // 2.4 Authorize Staff 2 (Independent Interviewer)
    const authIntv2Res = await client.query(`
      SELECT public.rms_authorize_interviewer(
        $1::uuid,
        'https://meet.google.com/test-room-priya'::text
      ) as result;
    `, [testStaffId2]);

    const interviewerId2 = authIntv2Res.rows[0]?.result?.interviewer_id;
    assert(authIntv2Res.rows[0]?.result?.success === true, 'INTERVIEWER_AUTH', 'Authorize Staff User 2 as Independent Interviewer', `Interviewer ID: ${interviewerId2}`);

    // Verify both interviewers coexist
    const poolRes = await client.query(`
      SELECT i.id, i.role_at_authorization, p.full_name, p.designation
      FROM public.rms_interviewers i
      JOIN public.profiles p ON p.id = i.user_id
      WHERE i.id IN ($1, $2);
    `, [interviewerId1, interviewerId2]);
    assert(poolRes.rows.length === 2, 'INTERVIEWER_AUTH', 'Both HR and Independent Interviewer coexist in pool');

    // 2.5 Deauthorize Interviewer 1 with Reason
    const deauthRes = await client.query(`
      SELECT public.rms_toggle_interviewer_status(
        $1::uuid,
        false,
        'On Leave'::text
      ) as result;
    `, [interviewerId1]);

    assert(deauthRes.rows[0]?.result?.success === true, 'INTERVIEWER_AUTH', 'Deauthorize interviewer with reason "On Leave"');

    const intv1DeauthRecord = await client.query(`
      SELECT is_active, deauthorized_at, deauthorization_reason FROM public.rms_interviewers WHERE id = $1;
    `, [interviewerId1]);
    assert(intv1DeauthRecord.rows[0]?.is_active === false, 'INTERVIEWER_AUTH', 'Interviewer 1 is_active is now false');
    assert(intv1DeauthRecord.rows[0]?.deauthorization_reason === 'On Leave', 'INTERVIEWER_AUTH', 'Deauthorization reason recorded as "On Leave"');
    assert(intv1DeauthRecord.rows[0]?.deauthorized_at !== null, 'INTERVIEWER_AUTH', 'deauthorized_at timestamp recorded');

    // Verify audit log has DEAUTHORIZED
    const auditLogsDeauth = await client.query(`
      SELECT * FROM public.rms_get_interviewer_audit_history($1::uuid);
    `, [interviewerId1]);
    const latestAction = auditLogsDeauth.rows[0]?.action?.toUpperCase();
    assert(latestAction === 'DEAUTHORIZED' || latestAction === 'DEACTIVATED', 'INTERVIEWER_AUTH', 'Latest audit log is DEAUTHORIZED/DEACTIVATED', latestAction);
    assert(auditLogsDeauth.rows[0]?.reason === 'On Leave', 'INTERVIEWER_AUTH', 'Audit log records deauthorization reason');

    // 2.6 Reactivate Interviewer 1
    const reactivateRes = await client.query(`
      SELECT public.rms_toggle_interviewer_status(
        $1::uuid,
        true,
        'Returned to active duty'::text
      ) as result;
    `, [interviewerId1]);

    assert(reactivateRes.rows[0]?.result?.success === true, 'INTERVIEWER_AUTH', 'Reactivate interviewer via 1-click toggle');

    const intv1ReactRecord = await client.query(`
      SELECT is_active, deauthorized_at, deauthorization_reason FROM public.rms_interviewers WHERE id = $1;
    `, [interviewerId1]);
    assert(intv1ReactRecord.rows[0]?.is_active === true, 'INTERVIEWER_AUTH', 'Interviewer 1 is_active restored to true');
    assert(intv1ReactRecord.rows[0]?.deauthorized_at === null, 'INTERVIEWER_AUTH', 'deauthorized_at cleared upon reactivation');

    // 2.7 Verify Audit History contains all 3 entries chronologically
    const auditHistoryFull = await client.query(`
      SELECT action, designation_at_time, reason FROM public.rms_get_interviewer_audit_history($1::uuid);
    `, [interviewerId1]);
    const actions = auditHistoryFull.rows.map(r => r.action?.toUpperCase());
    assert(actions[0] === 'REACTIVATED', 'INTERVIEWER_AUTH', 'Chronological log order: Latest is REACTIVATED', actions[0]);
    assert(actions[1] === 'DEAUTHORIZED' || actions[1] === 'DEACTIVATED', 'INTERVIEWER_AUTH', 'Chronological log order: Middle is DEAUTHORIZED/DEACTIVATED', actions[1]);
    assert(actions[2] === 'AUTHORIZED', 'INTERVIEWER_AUTH', 'Chronological log order: Initial is AUTHORIZED', actions[2]);


    console.log('\n────────────────────────────────────────────────────────────────────');
    console.log('SUITE 3: SECURITY & ACCESS BOUNDARIES (RLS & ALLOCATION GUARD)');
    console.log('────────────────────────────────────────────────────────────────────');

    // 3.1 Verify Inactive Staff is EXCLUDED from balanced interview allocation
    // First deactivate staff 2 in profiles
    await client.query(`
      UPDATE public.profiles SET is_active = false WHERE id = $1;
    `, [testStaffId2]);

    // Ensure staff 2's interviewer record is still active to test the profiles guard
    await client.query(`
      UPDATE public.rms_interviewers SET is_active = true WHERE id = $1;
    `, [interviewerId2]);

    // Query balanced interviewer candidate: staff 2 MUST NOT be returned!
    const allocatedInterviewer = await client.query(`
      SELECT public.rms_allocate_balanced_interviewer(CURRENT_DATE + 1, '10:00'::time) as selected_id;
    `);
    const selectedId = allocatedInterviewer.rows[0]?.selected_id;
    assert(selectedId !== interviewerId2, 'SECURITY_RLS', 'Inactive staff user is NEVER allocated by balanced round-robin even if interviewer.is_active=true');

    // Restore staff 2 profile active
    await client.query(`UPDATE public.profiles SET is_active = true WHERE id = $1;`, [testStaffId2]);

    // 3.2 Verify Table Grants: anon and authenticated cannot directly write to rms_interviewers
    const grantsCheck = await client.query(`
      SELECT grantee, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_name = 'rms_interviewers'
        AND grantee IN ('anon', 'authenticated');
    `);
    const anonPrivs = grantsCheck.rows.filter(r => r.grantee === 'anon').map(r => r.privilege_type);
    const authPrivs = grantsCheck.rows.filter(r => r.grantee === 'authenticated').map(r => r.privilege_type);

    assert(!anonPrivs.includes('INSERT'), 'SECURITY_RLS', 'anon denied direct INSERT on rms_interviewers');
    assert(!anonPrivs.includes('UPDATE'), 'SECURITY_RLS', 'anon denied direct UPDATE on rms_interviewers');
    assert(!anonPrivs.includes('DELETE'), 'SECURITY_RLS', 'anon denied direct DELETE on rms_interviewers');
    assert(!authPrivs.includes('DELETE'), 'SECURITY_RLS', 'authenticated denied direct DELETE on rms_interviewers');

    // 3.3 Verify Audit Log Table Grants: anon cannot read or write audit logs
    const auditGrantsCheck = await client.query(`
      SELECT grantee, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_name = 'rms_interviewer_audit_log'
        AND grantee = 'anon';
    `);
    assert(auditGrantsCheck.rows.length === 0, 'SECURITY_RLS', 'anon has zero table grants on rms_interviewer_audit_log');


    console.log('\n────────────────────────────────────────────────────────────────────');
    console.log('SUITE 4: RMS CORE REGRESSION VERIFICATION');
    console.log('────────────────────────────────────────────────────────────────────');

    // 4.1 Create Interview Slot and verify candidate atomic booking
    // Always create a dedicated fresh test job posting to avoid unique application constraints
    const jobInsert = await client.query(`
      INSERT INTO public.rms_job_postings (title, slug, department, location, employment_type, status)
      VALUES ('Field Agronomist Specialist', 'test-agronomist-' || substr(md5(random()::text), 1, 8), 'Agriculture Services', 'Pune', 'full_time', 'published')
      RETURNING id;
    `);
    const jobId = jobInsert.rows[0]?.id;

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const slotDateStr = tomorrow.toISOString().split('T')[0];

    const slotInsert = await client.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, interviewer_name, mode, capacity, booked_count, status
      ) VALUES (
        $1, $2, '11:00', 'Aarav Patil - HR Lead', 'online', 5, 0, 'open'
      ) RETURNING id;
    `, [jobId, slotDateStr]);
    const slotId = slotInsert.rows[0]?.id;
    assert(!!slotId, 'REGRESSION', 'Created interview slot with authorized interviewer', `Slot ID: ${slotId}`);

    // Find or create candidate profile and application
    // Setup dedicated candidate persona
    let candidateAuthUserId;
    const existingCand = await client.query(`SELECT id FROM auth.users WHERE email = 'candidate.test@maha-agri.gov.in';`);
    if (existingCand.rows.length > 0) {
      candidateAuthUserId = existingCand.rows[0].id;
    } else {
      candidateAuthUserId = crypto.randomUUID();
      await client.query(`
        INSERT INTO auth.users (id, email, aud, role) VALUES ($1, 'candidate.test@maha-agri.gov.in', 'authenticated', 'authenticated')
        ON CONFLICT DO NOTHING;
      `, [candidateAuthUserId]);
    }

    const cpInsert = await client.query(`
      INSERT INTO public.rms_candidate_profiles (user_id, full_name, mobile, email, profile_complete)
      VALUES ($1, 'Rohit Chavan - Candidate', '9890001122', 'candidate.test@maha-agri.gov.in', true)
      ON CONFLICT (user_id) DO UPDATE SET profile_complete = true
      RETURNING id;
    `, [candidateAuthUserId]);
    const candidateProfileId = cpInsert.rows[0].id;

    // Ensure candidate is also registered in public.profiles with member role
    await client.query(`
      INSERT INTO public.profiles (id, email, full_name, role_id, is_active)
      VALUES ($1, 'candidate.test@maha-agri.gov.in', 'Rohit Chavan - Candidate', $2, true)
      ON CONFLICT (id) DO UPDATE SET is_active = true;
    `, [candidateAuthUserId, roleMap['member'] || adminRoleId]);

    const appInsert = await client.query(`
      INSERT INTO public.rms_applications (
        job_posting_id, candidate_id, application_number, status
      ) VALUES (
        $1, $2, 'APP-TEST-' || substr(md5(random()::text), 1, 8), 'interview_scheduled'
      ) RETURNING id, application_number;
    `, [jobId, candidateProfileId]);
    const appId = appInsert.rows[0]?.id;
    assert(!!appId, 'REGRESSION', 'Created test candidate application', appInsert.rows[0]?.application_number);

    // Book slot atomically: impersonate candidate within transaction block
    await client.query('BEGIN;');
    await client.query(`SET LOCAL ROLE authenticated;`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [JSON.stringify({ sub: candidateAuthUserId, role: 'authenticated' })]);
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [candidateAuthUserId]);

    const bookingRes = await client.query(`
      SELECT public.rms_book_interview_slot(
        $1::uuid,
        $2::uuid
      ) as result;
    `, [appId, slotId]);
    await client.query('COMMIT;');

    const bookResult = bookingRes.rows[0]?.result;
    if (!bookResult?.success) {
      console.log('DEBUG: bookResult error =', JSON.stringify(bookResult));
    }
    assert(bookResult?.success === true, 'REGRESSION', 'rms_book_interview_slot succeeded', `Booking ID: ${bookResult?.booking_id}`);
    const bookingId = bookResult?.booking_id;

    // Verify slot booked count incremented
    const slotCheck = await client.query(`SELECT booked_count, capacity FROM public.rms_interview_slots WHERE id = $1;`, [slotId]);
    assert(slotCheck.rows[0]?.booked_count === 1, 'REGRESSION', 'Slot booked_count atomically incremented to 1');

    // 4.2 Manual Google Meet Link Assignment
    const customMeetUrl = 'https://meet.google.com/custom-session-rohit';
    await client.query(`
      UPDATE public.rms_interview_bookings
      SET google_meet_link = $1
      WHERE id = $2;
    `, [customMeetUrl, bookingId]);

    const meetCheck = await client.query(`SELECT google_meet_link FROM public.rms_interview_bookings WHERE id = $1;`, [bookingId]);
    assert(meetCheck.rows[0]?.google_meet_link === customMeetUrl, 'REGRESSION', 'Manual Google Meet link assigned & persisted for booking');

    // 4.3 4th Reschedule Exceptional Review Policy
    // Create second slot for reschedule target
    const slot2Insert = await client.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, interviewer_name, mode, capacity, booked_count, status
      ) VALUES (
        $1, $2, '15:00', 'Aarav Patil - HR Lead', 'online', 5, 0, 'open'
      ) RETURNING id;
    `, [jobId, slotDateStr]);
    const slot2Id = slot2Insert.rows[0]?.id;

    // Simulate 3 prior reschedules on booking
    await client.query(`
      UPDATE public.rms_interview_bookings
      SET reschedule_count = 3
      WHERE id = $1;
    `, [bookingId]);

    // Submit 4th reschedule request as candidate within transaction block
    await client.query('BEGIN;');
    await client.query(`SET LOCAL ROLE authenticated;`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [JSON.stringify({ sub: candidateAuthUserId, role: 'authenticated' })]);
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [candidateAuthUserId]);

    const reschedule4Res = await client.query(`
      SELECT public.rms_submit_reschedule_request(
        $1::uuid,
        $2::uuid,
        'Medical emergency with documentation'::text
      ) as res;
    `, [appId, slot2Id]);
    await client.query('COMMIT;');

    const req4Result = reschedule4Res.rows[0]?.res;
    assert(req4Result?.success === true || req4Result?.status === 'pending', 'REGRESSION', '4th reschedule request submitted', req4Result?.status || 'pending');
    assert(req4Result?.status === 'pending' || req4Result?.message?.includes('review') || req4Result?.message?.includes('pending'), 'REGRESSION', '4th reschedule request status retained as pending (Admin Review required, NOT auto-rejected)');

    // 4.4 Provisional & Final Appointment Letter Integrity
    await client.query(`
      UPDATE public.rms_applications
      SET status = 'selected', final_selection_status = 'selected'
      WHERE id = $1;
    `, [appId]);

    // Impersonate admin to issue provisional letter within transaction block
    await client.query('BEGIN;');
    await client.query(`SET LOCAL ROLE authenticated;`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [JSON.stringify({ sub: adminUserId, role: 'authenticated' })]);
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [adminUserId]);

    const provLetterRes = await client.query(`
      SELECT public.rms_generate_provisional_appointment_letter(
        $1::uuid,
        (CURRENT_DATE + 14)::date,
        'MAHA-AGRI Pune Operations Hub'::text,
        NULL::uuid,
        NULL::uuid
      ) as res;
    `, [appId]);
    await client.query('COMMIT;');

    const provResult = provLetterRes.rows[0]?.res;
    if (!provResult?.success) {
      console.log('DEBUG: provResult error =', JSON.stringify(provResult));
    }
    assert(provResult?.success === true, 'REGRESSION', 'rms_generate_provisional_appointment_letter succeeded', provResult?.letter_number);

    // 4.5 WhatsApp Notification Queue Processing
    const notifRes = await client.query(`
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, idempotency_key
      ) VALUES (
        'rms_appointment_letters',
        $1::text,
        'provisional_appointment_issued',
        '9890001122',
        'provisional_offer_letter',
        '{"candidate_name": "Rohit Chavan"}'::jsonb,
        'idemp_' || substr(md5(random()::text), 1, 8)
      ) RETURNING id, status;
    `, [appId]);
    assert(notifRes.rows[0]?.status === 'pending' || notifRes.rows[0]?.status === 'queued', 'REGRESSION', 'WhatsApp notification queued with valid payload', notifRes.rows[0]?.status);

    // Verify queue dispatcher query picks it up without deadlocks
    const pendingNotif = await client.query(`
      SELECT id, event_key, recipient_mobile
      FROM public.rms_notification_queue
      WHERE recipient_mobile = '9890001122'
      LIMIT 1;
    `);
    assert(pendingNotif.rows.length > 0, 'REGRESSION', 'Notification dispatcher query correctly selects queued message');


    console.log('\n────────────────────────────────────────────────────────────────────');
    console.log('CLEANUP OF TEST ARTIFACTS');
    console.log('────────────────────────────────────────────────────────────────────');

    // Clean up test booking and application to preserve database cleanliness
    await client.query(`DELETE FROM public.rms_notification_queue WHERE recipient_mobile = '9890001122';`);
    await client.query(`DELETE FROM public.rms_appointment_letters WHERE application_id = $1;`, [appId]);
    await client.query(`DELETE FROM public.rms_reschedule_requests WHERE application_id = $1;`, [appId]);
    await client.query(`DELETE FROM public.rms_interview_bookings WHERE id = $1;`, [bookingId]);
    await client.query(`DELETE FROM public.rms_interview_slots WHERE id IN ($1, $2);`, [slotId, slot2Id]);
    await client.query(`DELETE FROM public.rms_applications WHERE id = $1;`, [appId]);
    await client.query(`DELETE FROM public.rms_job_postings WHERE id = $1;`, [jobId]);
    console.log('  🧹 Successfully cleaned up regression test fixtures.');

  } catch (err) {
    console.error('❌ Exception during test execution:', err);
    failedCount++;
    testResults.push({ category: 'RUNTIME', testName: 'Exception caught', status: 'FAIL', detail: err.message });
  } finally {
    // Guaranteed Teardown: Clean up run-specific temporary staff users
    if (trackedCreatedUserIds.size > 0 && client) {
      try {
        const safeIdsToDelete = Array.from(trackedCreatedUserIds).filter(id => !CANONICAL_WHITELIST.has(id));
        if (safeIdsToDelete.length > 0) {
          const intvRes = await client.query('SELECT id FROM public.rms_interviewers WHERE user_id = ANY($1::uuid[]);', [safeIdsToDelete]);
          const intvIds = intvRes.rows.map(r => r.id);
          if (intvIds.length > 0) {
            await client.query('DELETE FROM public.rms_interviewer_schedules WHERE interviewer_id = ANY($1::uuid[]);', [intvIds]);
            await client.query('DELETE FROM public.rms_interviewer_audit_log WHERE interviewer_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[]);', [intvIds, safeIdsToDelete]);
            await client.query('DELETE FROM public.rms_interviewers WHERE id = ANY($1::uuid[]);', [intvIds]);
          }
          await client.query('DELETE FROM public.profiles WHERE id = ANY($1::uuid[]);', [safeIdsToDelete]);
          await client.query('DELETE FROM auth.users WHERE id = ANY($1::uuid[]);', [safeIdsToDelete]);
          console.log(`  🧹 [TEARDOWN] Guaranteed cleanup of ${safeIdsToDelete.length} run-specific test staff accounts.`);
        }
      } catch (cleanupErr) {
        console.error('Warning during test teardown cleanup:', cleanupErr.message);
      }
    }
    await client.end();
  }

  console.log('\n====================================================================');
  console.log('FINAL TEST EXECUTION SUMMARY');
  console.log('====================================================================');
  console.log(`Total Assertions:  ${passedCount + failedCount}`);
  console.log(`Passed:            ${passedCount}`);
  console.log(`Failed:            ${failedCount}`);
  console.log(`Pass Rate:         ${((passedCount / (passedCount + failedCount)) * 100).toFixed(1)}%`);
  console.log('====================================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
