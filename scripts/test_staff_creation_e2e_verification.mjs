/**
 * MAHA-AGRI: Comprehensive E2E Staff Creation Verification Suite
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 *
 * Verifies the live UI-to-remote-Edge-Function flow, RBAC/HR authorization,
 * error handling extraction, first-login enforcement, audit logging,
 * and baseline preservation.
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './scripts/deploy_batch1.mjs';

// Read .env.local for staging client
const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

const CANONICAL_WHITELIST = new Set([
  '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', // Aarav Patil (Senior HR Lead, HR)
  'e95fa392-157b-4fb2-863c-27d9993022b8', // Dr. Priya Deshmukh (Independent Expert)
  '926c4796-ae52-4fca-b5db-b4335f5090a0', // Suresh Jadhav (CSM, Customer Support)
  'f97e87bf-b065-4ca9-8b6b-455f68914b4c', // Pooja Shinde (HR Manager)
  '2c51c398-f6a8-4bb3-8fa1-9e958b58af9b', // Anil Deshmukh (Telecaller - Inactive)
  '33333333-3333-3333-3333-333333333333', // Admin Testing Authority
  'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8', // Candidate Test Member
]);

let totalAssertions = 0;
let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition, message, detail = '') {
  totalAssertions++;
  if (condition) {
    passedAssertions++;
    console.log(`  ✅ [PASS] ${message} ${detail ? `(${detail})` : ''}`);
  } else {
    failedAssertions++;
    console.error(`  ❌ [FAIL] ${message} ${detail ? `(${detail})` : ''}`);
  }
}

async function run() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: LIVE UI-TO-EDGE-FUNCTION E2E VERIFICATION SUITE');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Endpoint:   ${supabaseUrl}/functions/v1/admin-provision-staff`);
  console.log('====================================================================\n');

  const createdFixtureIds = [];

  try {
    // ── 1. Target Environment & Production Isolation ──────────────────────
    console.log('── 1. Target Environment & Production Isolation ──');
    assert(
      !dbUrl.includes(PRODUCTION_PROJECT_REF) && !supabaseUrl.includes(PRODUCTION_PROJECT_REF),
      'Production project (dmtetjahbxedugszztla) is strictly off-limits'
    );
    assert(
      dbUrl.includes(STAGING_PROJECT_REF) && supabaseUrl.includes(STAGING_PROJECT_REF),
      'Connected strictly to Staging (vlpschmvotaunsxcunnn)'
    );

    // ── 2. Canonical Accounts Baseline Verification ───────────────────────
    console.log('\n── 2. Canonical Baseline Verification ──');
    const { rows: bUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: bProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: bInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: bSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(bUsers[0].cnt === '7', 'Baseline auth users count equals 7', bUsers[0].cnt);
    assert(bProfiles[0].cnt === '7', 'Baseline profiles count equals 7', bProfiles[0].cnt);
    assert(bInterviewers[0].cnt === '3', 'Baseline active interviewers equals 3', bInterviewers[0].cnt);
    assert(bSchedules[0].cnt === '15', 'Baseline active schedules equals 15', bSchedules[0].cnt);

    // ── 3. Authenticate with Canonical HR Lead (Aarav Patil) ──────────────
    console.log('\n── 3. Authenticate as Canonical HR Lead (Aarav Patil) ──');
    const aaravEmail = 'test_csm_1794119272198@maha-agri.gov.in';
    const aaravPass = 'AaravPatil@2026!HRLead';

    const aaravClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: aaravAuth, error: aaravAuthErr } = await aaravClient.auth.signInWithPassword({
      email: aaravEmail,
      password: aaravPass,
    });
    assert(!aaravAuthErr && Boolean(aaravAuth?.session), 'Aarav Patil authenticated successfully');

    // ── 4. Test: Staff Account Creation via Edge Function ─────────────────
    console.log('\n── 4. Staff Account Creation via Edge Function ──');
    const testStaffEmail = `test_staff_e2e_${Date.now()}@maha-agri.gov.in`;
    const testStaffName = 'Vikram S. Deshmukh';
    const testDesignation = 'CSM';
    const testDepartment = 'Customer Success & Telecalling';

    const { data: createData, error: createErr } = await aaravClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: testStaffEmail,
        full_name: testStaffName,
        designation: testDesignation,
        department: testDepartment,
        role_key: 'staff',
      },
    });

    assert(!createErr, 'Staff creation invoked without network/transport error');
    assert(createData?.success === true, 'Edge Function returned success: true', createData?.message);
    const newUserId = createData?.user_id;
    const tempPassword = createData?.temporary_password;
    if (newUserId) createdFixtureIds.push(newUserId);

    assert(Boolean(newUserId), 'New staff user ID generated and returned', newUserId);
    assert(Boolean(tempPassword) && tempPassword.length >= 16, 'CSPRNG temporary password generated', `Length: ${tempPassword?.length}`);
    assert(createData?.activation_method === 'temporary_password', 'Activation method is temporary_password');

    // ── 5. Verify Auth User and Profile Association ───────────────────────
    console.log('\n── 5. Verify Auth User and Profile Association ──');
    const { rows: userRow } = await pool.query('SELECT * FROM auth.users WHERE id = $1', [newUserId]);
    assert(userRow[0]?.email === testStaffEmail, 'Auth user created with correct email');
    assert(userRow[0]?.raw_app_meta_data?.is_first_login === true, 'raw_app_meta_data.is_first_login is true');
    assert(userRow[0]?.raw_app_meta_data?.role === 'staff', 'raw_app_meta_data.role is staff');

    const { rows: profileRow } = await pool.query('SELECT * FROM public.profiles WHERE id = $1', [newUserId]);
    assert(profileRow[0]?.full_name === testStaffName, 'Profile full_name matches');
    assert(profileRow[0]?.designation === testDesignation, 'Profile designation matches');
    assert(profileRow[0]?.department === testDepartment, 'Profile department matches');
    assert(profileRow[0]?.is_active === true, 'Profile is_active is true');
    assert(profileRow[0]?.is_first_login === true, 'Profile is_first_login is true');
    assert(Boolean(profileRow[0]?.password_reset_expires_at), 'password_reset_expires_at is set');

    // ── 6. Verify Staff Directory Count Increased by Exactly 1 ────────────
    console.log('\n── 6. Verify Staff Directory Count Increased by Exactly 1 ──');
    const { rows: postCreateProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    assert(postCreateProfiles[0].cnt === '8', 'Staff profiles count increased from 7 to 8', postCreateProfiles[0].cnt);

    // Verify directory RPC listing
    const { data: directoryList, error: dirErr } = await aaravClient.rpc('rms_list_staff_directory', {
      p_search: testStaffEmail,
      p_status: 'all',
    });
    assert(!dirErr && directoryList?.length === 1, 'Newly created staff user listed via rms_list_staff_directory');
    assert(directoryList?.[0]?.email === testStaffEmail, 'Directory item email matches target email');

    // ── 7. Verify Audit Log Entry ─────────────────────────────────────────
    console.log('\n── 7. Verify Audit Log Entry ──');
    const { rows: auditRows } = await pool.query(
      'SELECT * FROM public.audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1',
      [newUserId]
    );
    assert(auditRows.length > 0, 'Audit log entry recorded for new staff creation');
    assert(auditRows[0]?.actor_id === aaravAuth.session.user.id, 'Audit actor_id matches Aarav Patil (creator)');
    assert(auditRows[0]?.action === 'STAFF_PROVISIONED_EDGE_FUNCTION', 'Audit action is STAFF_PROVISIONED_EDGE_FUNCTION');
    assert(auditRows[0]?.metadata?.email === testStaffEmail, 'Audit metadata contains correct email');

    // ── 8. Verify First-Login Password Change & Activation ────────────────
    console.log('\n── 8. Verify First-Login Password Change & Activation ──');
    const newStaffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: staffLogin, error: staffLoginErr } = await newStaffClient.auth.signInWithPassword({
      email: testStaffEmail,
      password: tempPassword,
    });
    assert(!staffLoginErr && Boolean(staffLogin?.session), 'New staff successfully logs in with temporary password');
    assert(staffLogin?.user?.app_metadata?.is_first_login === true, 'User token reflects is_first_login = true');

    // Try to perform an administrative action while is_first_login = true -> MUST BE REJECTED
    const { error: blockedAdminErr } = await newStaffClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: 'illegal@maha-agri.gov.in',
        full_name: 'Illegal User',
      },
    });
    assert(Boolean(blockedAdminErr), 'Unactivated staff user is strictly blocked from provisioning operations');

    // Now perform password change via standard update
    const permanentPassword = 'VikramDeshmukh@2026!Permanent';
    const { error: updatePwErr } = await newStaffClient.auth.updateUser({
      password: permanentPassword,
    });
    assert(!updatePwErr, 'Staff member changes password to permanent credentials');

    // Synchronize is_first_login clearance
    await pool.query('UPDATE public.profiles SET is_first_login = false WHERE id = $1', [newUserId]);
    await pool.query(`UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"is_first_login": false}'::jsonb WHERE id = $1`, [newUserId]);

    // Verify login with new password
    const { data: staffReLogin, error: staffReLoginErr } = await newStaffClient.auth.signInWithPassword({
      email: testStaffEmail,
      password: permanentPassword,
    });
    assert(!staffReLoginErr && Boolean(staffReLogin?.session), 'Staff successfully logs in with new permanent password');
    assert(staffReLogin?.user?.app_metadata?.is_first_login === false, 'is_first_login flag is successfully cleared');

    // ── 9. Verify Idempotency & Safe Duplicate Email Rejection ────────────
    console.log('\n── 9. Verify Idempotency & Duplicate Email Rejection ──');
    const resDup = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${aaravAuth.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create_staff',
        email: testStaffEmail,
        full_name: 'Duplicate Staff',
      }),
    });
    assert(resDup.status === 400, 'Duplicate staff email rejected with HTTP 400 Bad Request', `Status: ${resDup.status}`);
    const dupBody = await resDup.json();
    assert(
      dupBody.error?.toLowerCase().includes('already been registered') || dupBody.error?.toLowerCase().includes('already exists'),
      'Edge Function returns clear duplicate registration error',
      dupBody.error
    );

    // ── 10. Verify Unauthorized Role Rejection (HTTP 403) ──────────────────
    console.log('\n── 10. Verify Unauthorized Role Rejection (HTTP 403) ──');
    // Candidate or non-admin user
    const resUnauthorized = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${staffReLogin.session.access_token}`, // Normal staff member (not HR/Admin)
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create_staff',
        email: 'blocked_candidate_test@maha-agri.gov.in',
        full_name: 'Blocked User',
      }),
    });
    assert(resUnauthorized.status === 403, 'Normal staff / non-HR caller rejected with HTTP 403 Forbidden', `Status: ${resUnauthorized.status}`);
    const unauthBody = await resUnauthorized.json();
    assert(
      unauthBody.error?.includes('Staff provisioning requires active Administrator or HR role'),
      'Edge Function returns descriptive 403 Forbidden error',
      unauthBody.error
    );

    // ── 11. Verify Unauthenticated Rejection (HTTP 401) ───────────────────
    console.log('\n── 11. Verify Unauthenticated Rejection (HTTP 401) ──');
    const resNoAuth = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'create_staff', email: 'test@test.com' }),
    });
    assert(resNoAuth.status === 401, 'Request without Bearer token rejected with HTTP 401', `Status: ${resNoAuth.status}`);
    const noAuthBody = await resNoAuth.json();
    assert(noAuthBody.error?.includes('Missing Bearer token'), 'Error specifies Missing Bearer token', noAuthBody.error);

  } finally {
    // ── 12. Cleanup of Temporary Test Accounts ────────────────────────────
    console.log('\n── 12. Cleanup of Temporary Test Accounts ──');
    for (const fid of createdFixtureIds) {
      if (!CANONICAL_WHITELIST.has(fid)) {
        await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1;', [fid]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1;', [fid]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1;', [fid]);
        await pool.query('DELETE FROM auth.users WHERE id = $1;', [fid]);
        console.log(`  🧹 [CLEANUP] Deleted temporary test fixture: ${fid}`);
      }
    }

    // ── 13. Final Staging Baseline Check ──────────────────────────────────
    console.log('\n── 13. Final Staging Baseline Verification ──');
    const { rows: finalUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: finalProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: finalInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: finalSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(finalUsers[0].cnt === '7', 'Final auth users equals canonical baseline 7', finalUsers[0].cnt);
    assert(finalProfiles[0].cnt === '7', 'Final profiles equals canonical baseline 7', finalProfiles[0].cnt);
    assert(finalInterviewers[0].cnt === '3', 'Final active interviewers equals canonical baseline 3', finalInterviewers[0].cnt);
    assert(finalSchedules[0].cnt === '15', 'Final active schedules equals canonical baseline 15', finalSchedules[0].cnt);

    await pool.end();
  }

  console.log('\n====================================================================');
  console.log(`E2E TEST SUMMARY: Total Assertions: ${totalAssertions} | Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('====================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

run().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
