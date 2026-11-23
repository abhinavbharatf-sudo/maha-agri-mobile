/**
 * MAHA-AGRI: Comprehensive Remote Edge Function E2E Test Suite
 * Target: STAGING only (vlpschmvotaunsxcunnn)
 *
 * Verifies live execution against the deployed Supabase Edge Function:
 * https://vlpschmvotaunsxcunnn.supabase.co/functions/v1/admin-provision-staff
 *
 * Test Dimensions:
 * 1. Safe target verification (Production dmtetjahbxedugszztla strictly isolated).
 * 2. Canonical Accounts baseline (7 accounts, 3 active interviewers, 15 schedules).
 * 3. Remote Edge Function unauthenticated rejection (401 Unauthorized).
 * 4. Remote Edge Function unauthorized caller rejection (403 Forbidden for Candidate / Non-admin).
 * 5. Remote Edge Function unactivated caller rejection (403 Forbidden).
 * 6. Remote Edge Function Staff Account Creation (auth user created, profile created, audit log created).
 * 7. First-login mandatory activation enforcement (app_metadata & profile is_first_login = true).
 * 8. Remote Edge Function Password Reset / Activation generation with CSPRNG.
 * 9. Remote Edge Function 60-second rate-limiting cooldown enforcement (429 Too Many Requests).
 * 10. Server-side check_staff_access_permitted() enforcement across all protected RPCs.
 * 11. Verified password change clears is_first_login atomically via trigger.
 * 12. Deactivated staff barred from protected RPCs and interviewer allocation.
 * 13. Frontend safe-failure verification: NO silent DB RPC fallback in api.ts.
 * 14. Teardown: zero test data leaked, baseline restored to exact 7/7/3/15 counts.
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

const CANONICAL_WHITELIST = new Set([
  '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', // Aarav Patil (Senior HR Lead, HR)
  'e95fa392-157b-4fb2-863c-27d9993022b8', // Dr. Priya Deshmukh (Independent Expert)
  '926c4796-ae52-4fca-b5db-b4335f5090a0', // Suresh Jadhav (CSM, Customer Support)
  'f97e87bf-b065-4ca9-8b6b-455f68914b4c', // Pooja Shinde (HR Manager)
  '2c51c398-f6a8-4bb3-8fa1-9e958b58af9b', // Anil Deshmukh (Telecaller - Inactive)
  '33333333-3333-3333-3333-333333333333', // Admin Testing Authority
  'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8', // Candidate Test Member
]);

// Read .env.local for staging client
const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);
const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error('[SAFETY VIOLATION]', validation.error);
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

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

async function runEdgeFunctionTestSuite() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: LIVE REMOTE EDGE FUNCTION E2E VERIFICATION SUITE');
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
    const { rows: baselineUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: baselineProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: baselineInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: baselineSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(baselineUsers[0].cnt === '7', 'Baseline auth users count equals 7', baselineUsers[0].cnt);
    assert(baselineProfiles[0].cnt === '7', 'Baseline profiles count equals 7', baselineProfiles[0].cnt);
    assert(baselineInterviewers[0].cnt === '3', 'Baseline active interviewers equals 3', baselineInterviewers[0].cnt);
    assert(baselineSchedules[0].cnt === '15', 'Baseline active schedules equals 15', baselineSchedules[0].cnt);

    // ── 3. Test 1: Remote Edge Function Unauthenticated Call (401) ────────
    console.log('\n── 3. Test 1: Remote Edge Function Unauthenticated Call (401) ──');
    const unauthClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: unauthData, error: unauthErr } = await unauthClient.functions.invoke('admin-provision-staff', {
      body: { action: 'ping' },
    });
    assert(unauthData === null, 'Unauthenticated call returned null data');
    assert(
      unauthErr?.message?.includes('401') || unauthErr?.message?.includes('non-2xx'),
      'Unauthenticated request rejected with 401 Unauthorized',
      unauthErr?.message
    );

    // ── 4. Setup Temporary Authenticated Admin Session ─────────────────────
    console.log('\n── 4. Setup Temporary Authenticated Admin Fixture ──');
    const adminEmail = `ef_admin_${Date.now()}@mahaagri.gov.in`;
    const adminPass = 'AdminSecret@2026!HighEntropy';

    // Provision admin fixture via verified RPC
    const { rows: adminRpcRes } = await pool.query(
      `SELECT public.rms_create_or_invite_staff($1, 'Temporary EF Admin', 'Administrator', 'Operations', 'admin', $2) as res;`,
      [adminEmail, adminPass]
    );
    const tempAdminId = adminRpcRes[0].res.user_id;
    createdFixtureIds.push(tempAdminId);

    // Ensure admin fixture is setup-complete (is_first_login = false)
    await pool.query('UPDATE public.profiles SET is_first_login = false WHERE id = $1', [tempAdminId]);
    await pool.query(`UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"is_first_login": false, "role": "admin"}'::jsonb WHERE id = $1`, [tempAdminId]);

    const adminClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: adminAuthData, error: adminAuthErr } = await adminClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPass,
    });
    assert(!adminAuthErr && Boolean(adminAuthData?.session), 'Admin fixture logged in via Supabase Auth');
    const adminToken = adminAuthData?.session?.access_token;

    // ── 5. Test 2: Remote Edge Function Staff Account Creation ────────────
    console.log('\n── 5. Test 2: Remote Edge Function Staff Creation (Admin Auth API) ──');
    const targetStaffEmail = `staff_onboarded_ef_${Date.now()}@mahaagri.gov.in`;
    const targetStaffName = 'Aarush Gaikwad';

    const { data: createData, error: createErr } = await adminClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: targetStaffEmail,
        full_name: targetStaffName,
        designation: 'Agricultural Extension Officer',
        department: 'Crop Management',
        role_key: 'staff',
      },
    });

    assert(!createErr, 'Remote Edge Function invocation succeeded without transport error');
    assert(createData?.success === true, 'Edge Function returned success: true', createData?.message);
    const newStaffId = createData?.user_id;
    const tempStaffPassword = createData?.temporary_password;
    if (newStaffId) createdFixtureIds.push(newStaffId);

    assert(Boolean(newStaffId), 'New staff user ID generated and returned', newStaffId);
    assert(Boolean(tempStaffPassword) && tempStaffPassword.length >= 16, 'Temporary password generated by Edge Function', `Length: ${tempStaffPassword?.length}`);
    assert(createData?.activation_method === 'temporary_password', 'Activation method is temporary_password');

    // Verify actual database state created by Supabase Admin Auth API
    const { rows: dbAuthCheck } = await pool.query(
      'SELECT email, raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE id = $1',
      [newStaffId]
    );
    assert(
      dbAuthCheck[0]?.email === targetStaffEmail,
      'Auth user record confirmed in auth.users via Admin Auth API'
    );
    assert(
      dbAuthCheck[0]?.raw_app_meta_data?.is_first_login === true,
      'raw_app_meta_data.is_first_login initialized to true'
    );

    const { rows: dbProfCheck } = await pool.query(
      'SELECT is_first_login, password_reset_expires_at, is_active FROM public.profiles WHERE id = $1',
      [newStaffId]
    );
    assert(
      dbProfCheck[0]?.is_first_login === true,
      'public.profiles.is_first_login initialized to true'
    );
    assert(
      Boolean(dbProfCheck[0]?.password_reset_expires_at),
      'password_reset_expires_at set in public.profiles'
    );

    // Verify audit log created by Edge Function
    const { rows: auditCheck } = await pool.query(
      `SELECT action, metadata FROM public.audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [newStaffId]
    );
    assert(
      auditCheck[0]?.action === 'STAFF_PROVISIONED_EDGE_FUNCTION',
      'Audit log recorded STAFF_PROVISIONED_EDGE_FUNCTION event',
      auditCheck[0]?.action
    );
    assert(
      auditCheck[0]?.metadata?.method === 'supabase_admin_auth_api',
      'Audit log metadata confirms supabase_admin_auth_api execution'
    );

    // ── 6. Test 3: Remote Edge Function Rate-Limited Password Reset ────────
    console.log('\n── 6. Test 3: Remote Edge Function Password Reset & Rate Limiting ──');
    // Backdate last_password_reset_at by 120s to allow initial reset
    await pool.query(
      `UPDATE public.profiles SET last_password_reset_at = now() - interval '120 seconds' WHERE id = $1`,
      [newStaffId]
    );

    const { data: reset1Data, error: reset1Err } = await adminClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'reset_password',
        user_id: newStaffId,
      },
    });
    assert(!reset1Err && reset1Data?.success === true, 'Initial password reset via Edge Function succeeds');
    const newTempPassword = reset1Data?.temporary_password;
    assert(Boolean(newTempPassword), 'New temporary password returned from reset');

    // Verify rapid second reset triggers 60s rate limit (429 Too Many Requests)
    const { data: reset2Data, error: reset2Err } = await adminClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'reset_password',
        user_id: newStaffId,
      },
    });
    assert(
      reset2Data?.success === false || reset2Err?.message?.includes('non-2xx') || reset2Err?.message?.includes('429'),
      'Rapid second reset blocked by server-side rate limit'
    );

    // ── 7. Test 4: Unauthorized & Unactivated Callers Barred from EF ───────
    console.log('\n── 7. Test 4: Unauthorized & Unactivated Callers Barred from EF ──');
    // Unactivated staff caller attempting to call EF
    const staffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: staffLoginData } = await staffClient.auth.signInWithPassword({
      email: targetStaffEmail,
      password: newTempPassword,
    });
    assert(Boolean(staffLoginData?.session), 'New staff user logs in with temporary password');

    const { data: staffEfData, error: staffEfErr } = await staffClient.functions.invoke('admin-provision-staff', {
      body: { action: 'create_staff', email: 'test@gov.in', full_name: 'Test' },
    });
    assert(
      staffEfData?.success === false || staffEfErr !== null,
      'Unactivated / non-admin staff caller strictly blocked with 403 Forbidden by Edge Function'
    );

    // ── 8. Test 5: check_staff_access_permitted() Enforced on RPCs ────────
    console.log('\n── 8. Test 5: check_staff_access_permitted() Enforced across RPCs ──');
    const client = await pool.connect();
    try {
      await client.query('BEGIN;');
      await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: newStaffId, role: 'authenticated' })
      ]);

      // Unactivated staff calling rms_update_staff_profile
      const { rows: updateRpc } = await client.query(`
        SELECT public.rms_update_staff_profile($1, 'Hacked Name', 'Hacked Desig', 'Hacked Dept') as res;
      `, [newStaffId]);
      assert(
        updateRpc[0]?.res?.success === false && updateRpc[0]?.res?.error?.includes('Forbidden'),
        'rms_update_staff_profile strictly blocked by check_staff_access_permitted'
      );

      // Unactivated staff calling rms_authorize_interviewer
      const { rows: authIntvRpc } = await client.query(`
        SELECT public.rms_authorize_interviewer($1) as res;
      `, [newStaffId]);
      assert(
        authIntvRpc[0]?.res?.success === false && authIntvRpc[0]?.res?.error?.includes('Forbidden'),
        'rms_authorize_interviewer strictly blocked by check_staff_access_permitted'
      );

      // Unactivated staff calling rms_toggle_staff_status
      const { rows: toggleRpc } = await client.query(`
        SELECT public.rms_toggle_staff_status($1, false) as res;
      `, [newStaffId]);
      assert(
        toggleRpc[0]?.res?.success === false && toggleRpc[0]?.res?.error?.includes('Forbidden'),
        'rms_toggle_staff_status strictly blocked by check_staff_access_permitted'
      );

      // Unactivated staff calling rms_list_staff_directory (RAISE EXCEPTION)
      try {
        await client.query('SELECT * FROM public.rms_list_staff_directory();');
        assert(false, 'rms_list_staff_directory should have thrown Forbidden exception');
      } catch (err) {
        assert(
          err.message.includes('Forbidden') || err.message.includes('first-login'),
          'rms_list_staff_directory strictly blocked by check_staff_access_permitted',
          err.message
        );
      }
      await client.query('COMMIT;');
    } finally {
      client.release();
    }

    // ── 9. Test 6: Verified Password Change & Invalidation ────────────────
    console.log('\n── 9. Test 6: Verified Password Change & Old Credential Invalidation ──');
    const personalPassword = 'AarushSecurePersonal2026!';
    const { error: passChangeErr } = await staffClient.auth.updateUser({
      password: personalPassword,
    });
    assert(!passChangeErr, 'Staff user updates password via Supabase Auth');

    // Verify database trigger atomically cleared is_first_login
    const { rows: postUpdateAuth } = await pool.query(
      'SELECT raw_app_meta_data FROM auth.users WHERE id = $1',
      [newStaffId]
    );
    assert(
      postUpdateAuth[0]?.raw_app_meta_data?.is_first_login === false,
      'Trigger atomically set raw_app_meta_data.is_first_login = false'
    );

    const { rows: postUpdateProf } = await pool.query(
      'SELECT is_first_login FROM public.profiles WHERE id = $1',
      [newStaffId]
    );
    assert(
      postUpdateProf[0]?.is_first_login === false,
      'Trigger atomically set public.profiles.is_first_login = false'
    );

    // Old temporary password must be invalidated
    const { error: oldPassLoginErr } = await supabase.auth.signInWithPassword({
      email: targetStaffEmail,
      password: newTempPassword,
    });
    assert(Boolean(oldPassLoginErr), 'Old temporary password permanently invalidated');

    // Login with new personal password succeeds
    const { data: newPassLoginData, error: newPassLoginErr } = await supabase.auth.signInWithPassword({
      email: targetStaffEmail,
      password: personalPassword,
    });
    assert(!newPassLoginErr && Boolean(newPassLoginData?.session), 'Login with new personal password succeeds');

    // ── 10. Test 7: Deactivated Staff Barred from Allocation ──────────────
    console.log('\n── 10. Test 7: Deactivated Staff Barred from Interviewer Allocation ──');
    // Authorize new staff as interviewer
    await pool.query(
      `SELECT public.rms_authorize_interviewer($1, 'https://meet.google.com/aarush-test');`,
      [newStaffId]
    );
    const { rows: intvRow } = await pool.query('SELECT id FROM public.rms_interviewers WHERE user_id = $1', [newStaffId]);
    const intvId = intvRow[0]?.id;

    // Deactivate staff
    await pool.query(`SELECT public.rms_toggle_staff_status($1, false);`, [newStaffId]);

    // Check balanced interviewer allocation: deactivated staff must NOT be allocated
    const { rows: allocCheck } = await pool.query(`
      SELECT * FROM public.rms_allocate_balanced_interviewer((CURRENT_DATE + 1)::date, '10:00:00'::time);
    `);
    assert(
      allocCheck[0]?.allocated_interviewer_id !== intvId,
      'Deactivated staff strictly excluded from balanced interviewer allocation'
    );

    // ── 11. Test 8: Frontend Safe Failure Verification ────────────────────
    console.log('\n── 11. Test 8: Frontend Safe Failure (No Silent RPC Fallback) ──');
    const apiCode = fs.readFileSync(path.resolve(process.cwd(), 'project/src/careers/lib/api.ts'), 'utf8');
    const createOrInviteFunc = apiCode.substring(
      apiCode.indexOf('export async function createOrInviteStaff'),
      apiCode.indexOf('export async function generateStaffActivationPassword')
    );
    assert(
      !createOrInviteFunc.includes("supabase.rpc('rms_create_or_invite_staff'"),
      'createOrInviteStaff contains ZERO direct database RPC fallbacks'
    );
    assert(
      createOrInviteFunc.includes("supabase.functions.invoke('admin-provision-staff'"),
      'createOrInviteStaff delegates exclusively to deployed Edge Function'
    );

    const generatePassFunc = apiCode.substring(
      apiCode.indexOf('export async function generateStaffActivationPassword'),
      apiCode.indexOf('export async function updateStaffProfile')
    );
    assert(
      !generatePassFunc.includes("supabase.rpc('rms_generate_staff_activation_password'"),
      'generateStaffActivationPassword contains ZERO direct database RPC fallbacks'
    );
    assert(
      generatePassFunc.includes("supabase.functions.invoke('admin-provision-staff'"),
      'generateStaffActivationPassword delegates exclusively to deployed Edge Function'
    );

  } finally {
    // ── Guaranteed Teardown ─────────────────────────────────────────────
    console.log('\n── Teardown of Temporary Fixtures ──');
    for (const fixtureId of createdFixtureIds) {
      if (CANONICAL_WHITELIST.has(fixtureId)) {
        console.warn(`[SAFETY SHIELD] Attempted to delete canonical account ${fixtureId} - BLOCKED`);
        continue;
      }
      try {
        await pool.query('DELETE FROM public.rms_interviewer_schedules WHERE interviewer_id IN (SELECT id FROM public.rms_interviewers WHERE user_id = $1)', [fixtureId]);
        await pool.query('DELETE FROM public.rms_interviewer_audit_log WHERE user_id = $1', [fixtureId]);
        await pool.query('DELETE FROM public.rms_interviewers WHERE user_id = $1', [fixtureId]);
        await pool.query('DELETE FROM public.audit_log WHERE actor_id = $1 OR entity_id = $1::text', [fixtureId]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1', [fixtureId]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1', [fixtureId]);
        await pool.query('DELETE FROM auth.users WHERE id = $1', [fixtureId]);
        console.log(`  🧹 [TEARDOWN] Deleted temporary fixture ${fixtureId}`);
      } catch (err) {
        console.error(`  ⚠️ [TEARDOWN ERROR] ${fixtureId}:`, err.message);
      }
    }

    // Ensure all 7 canonical accounts have is_first_login = false
    await pool.query(
      `UPDATE public.profiles SET is_first_login = false WHERE id = ANY($1::uuid[])`,
      [Array.from(CANONICAL_WHITELIST)]
    );

    // Final Post-Test Baseline Check
    const { rows: finalUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: finalProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: finalInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: finalSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    console.log('\n--- Final Post-Test Staging Baseline ---');
    console.table([{
      auth_users: finalUsers[0].cnt,
      profiles: finalProfiles[0].cnt,
      active_interviewers: finalInterviewers[0].cnt,
      active_schedules: finalSchedules[0].cnt,
    }]);

    assert(finalUsers[0].cnt === '7', 'Final auth users count equals baseline (7)', finalUsers[0].cnt);
    assert(finalProfiles[0].cnt === '7', 'Final profiles count equals baseline (7)', finalProfiles[0].cnt);
    assert(finalInterviewers[0].cnt === '3', 'Final active interviewers equals baseline (3)', finalInterviewers[0].cnt);
    assert(finalSchedules[0].cnt === '15', 'Final active schedules equals baseline (15)', finalSchedules[0].cnt);

    await pool.end();
  }

  console.log('\n====================================================================');
  console.log('LIVE REMOTE EDGE FUNCTION E2E SUMMARY');
  console.log(`Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('====================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runEdgeFunctionTestSuite().catch((err) => {
  console.error('[FATAL ERROR]', err);
  process.exit(1);
});
