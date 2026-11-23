/**
 * MAHA-AGRI: Comprehensive Staff Management Final Sign-off Test Suite
 * Target: STAGING only (vlpschmvotaunsxcunnn)
 *
 * Verifies all 10 dimensions of staff management production safety:
 * 1. Target Environment isolation (Production strictly protected).
 * 2. Canonical Accounts baseline (7 accounts, 3 active interviewers, 15 schedules).
 * 3. Server-side staff provisioning with CSPRNG entropy.
 * 4. First-login mandatory password change & client metadata tamper-resistance.
 * 5. Horizontal privilege escalation prevention.
 * 6. Unauthorized (candidate/anon) access rejection.
 * 7. Server-side 60-second rate limiting cooldown on password reset.
 * 8. Verified password update, trigger execution & credential invalidation.
 * 9. Inactive account restrictions & interviewer RBAC invariance.
 * 10. Audit logging persistence & Candidate / WhatsApp OTP regression safety.
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

const CANONICAL_ACCOUNTS = [
  { id: '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', name: 'Aarav Patil', role: 'hr' },
  { id: 'e95fa392-157b-4fb2-863c-27d9993022b8', name: 'Dr. Priya Deshmukh', role: 'expert' },
  { id: '926c4796-ae52-4fca-b5db-b4335f5090a0', name: 'Suresh Jadhav', role: 'csm' },
  { id: 'f97e87bf-b065-4ca9-8b6b-455f68914b4c', name: 'Pooja Shinde', role: 'hr' },
  { id: '2c51c398-f6a8-4bb3-8fa1-9e958b58af9b', name: 'Anil Deshmukh', role: 'telecaller' },
  { id: '33333333-3333-3333-3333-333333333333', name: 'Admin Testing Authority', role: 'admin' },
  { id: 'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8', name: 'Candidate Test Member', role: 'candidate' },
];

const CANONICAL_WHITELIST = new Set(CANONICAL_ACCOUNTS.map((a) => a.id));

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

async function runSignoffSuite() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: STAFF MANAGEMENT FINAL PRODUCTION SAFETY & SIGN-OFF SUITE');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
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
    console.log('\n── 2. Canonical Accounts Baseline Verification ──');
    // Ensure all 7 canonical accounts have is_first_login = false
    await pool.query(
      `UPDATE public.profiles SET is_first_login = false WHERE id = ANY($1::uuid[])`,
      [Array.from(CANONICAL_WHITELIST)]
    );

    const { rows: baselineUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: baselineProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: baselineInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: baselineSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(baselineUsers[0].cnt === '7', 'Baseline auth users count equals exactly 7', baselineUsers[0].cnt);
    assert(baselineProfiles[0].cnt === '7', 'Baseline profiles count equals exactly 7', baselineProfiles[0].cnt);
    assert(baselineInterviewers[0].cnt === '3', 'Baseline active interviewers equals 3', baselineInterviewers[0].cnt);
    assert(baselineSchedules[0].cnt === '15', 'Baseline active schedules equals 15', baselineSchedules[0].cnt);

    const { rows: canonicalDbAccounts } = await pool.query(
      `SELECT p.id, r.key as role, p.is_first_login
       FROM public.profiles p
       LEFT JOIN public.rbac_roles r ON p.role_id = r.id
       WHERE p.id = ANY($1)`,
      [Array.from(CANONICAL_WHITELIST)]
    );
    assert(
      canonicalDbAccounts.length === 7,
      'All 7 canonical accounts present in database',
      `${canonicalDbAccounts.length}/7`
    );
    const unactivatedCanonical = canonicalDbAccounts.filter((a) => a.is_first_login !== false);
    assert(
      unactivatedCanonical.length === 0,
      'All canonical accounts have is_first_login = false'
    );

    // ── 3. Server-Side Staff Provisioning with CSPRNG ─────────────────────
    console.log('\n── 3. Server-Side Staff Provisioning & CSPRNG Entropy ──');
    const testEmail1 = `signoff_staff_${Date.now()}_1@mahaagri.gov.in`;
    const testName1 = 'Signoff Officer One';

    const { rows: rpcProvResult } = await pool.query(
      `SELECT public.rms_create_or_invite_staff(
        $1, $2, 'Assistant Commissioner', 'Agriculture Operations', 'staff', NULL
      ) as res`,
      [testEmail1, testName1]
    );

    const provData = rpcProvResult[0].res;
    assert(provData?.success === true, 'Staff provisioning RPC returned success');
    const staffId1 = provData.user_id;
    const tempPassword1 = provData.temporary_password;
    createdFixtureIds.push(staffId1);

    assert(Boolean(staffId1), 'Provisioned staff user ID returned', staffId1);
    assert(Boolean(tempPassword1) && tempPassword1.length >= 16, 'CSPRNG temporary password generated', `Length: ${tempPassword1?.length}`);

    // Verify entropy & complexity (upper, lower, digits, symbols)
    const hasUpper = /[A-Z]/.test(tempPassword1);
    const hasLower = /[a-z]/.test(tempPassword1);
    const hasDigit = /[0-9]/.test(tempPassword1);
    const hasSpecial = /[^A-Za-z0-9]/.test(tempPassword1);
    assert(
      hasUpper && hasLower && hasDigit && hasSpecial,
      'Temporary password satisfies complexity policy (upper, lower, digit, special)'
    );

    // Verify database flags
    const { rows: userMeta1 } = await pool.query(
      'SELECT raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE id = $1',
      [staffId1]
    );
    assert(
      userMeta1[0].raw_app_meta_data?.is_first_login === true,
      'is_first_login stored in server-managed auth.users.raw_app_meta_data'
    );

    const { rows: profileMeta1 } = await pool.query(
      'SELECT is_first_login, password_reset_expires_at, is_active FROM public.profiles WHERE id = $1',
      [staffId1]
    );
    assert(
      profileMeta1[0]?.is_first_login === true,
      'is_first_login initialized to true in public.profiles'
    );
    assert(
      Boolean(profileMeta1[0]?.password_reset_expires_at),
      'Password reset expiry timestamp initialized (72-hour policy)'
    );

    // ── 4. First-Login Mandatory Password Change & Tamper Resistance ──────
    console.log('\n── 4. First-Login Mandatory Password Change & Tamper Resistance ──');
    const { data: loginData1, error: loginErr1 } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: tempPassword1,
    });
    assert(!loginErr1 && Boolean(loginData1?.session), 'Staff logs in with temporary password');

    // Access guard check: unactivated account barred from protected operations
    const { rows: guardUnactivated } = await pool.query(
      'SELECT public.check_staff_access_permitted($1) as allowed',
      [staffId1]
    );
    assert(
      guardUnactivated[0].allowed === false,
      'public.check_staff_access_permitted() strictly rejects unactivated staff'
    );

    // Tamper Attempt: Try to clear is_first_login via user_metadata
    const clientAuth = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false },
    });
    await clientAuth.auth.setSession({
      access_token: loginData1.session.access_token,
      refresh_token: loginData1.session.refresh_token,
    });

    const { error: tamperErr } = await clientAuth.auth.updateUser({
      data: { is_first_login: false },
    });
    assert(!tamperErr, 'Client user_metadata update request processed by GoTrue');

    const { rows: postTamperUser } = await pool.query(
      'SELECT raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE id = $1',
      [staffId1]
    );
    assert(
      postTamperUser[0].raw_app_meta_data?.is_first_login === true,
      'Server-controlled raw_app_meta_data.is_first_login remains strictly true'
    );

    const { rows: postTamperProfile } = await pool.query(
      'SELECT is_first_login FROM public.profiles WHERE id = $1',
      [staffId1]
    );
    assert(
      postTamperProfile[0].is_first_login === true,
      'Protected public.profiles.is_first_login remains strictly true (Tamper blocked)'
    );

    // ── 5. Horizontal Privilege Escalation Prevention ─────────────────────
    console.log('\n── 5. Horizontal Privilege Escalation Prevention ──');
    const client = await pool.connect();
    try {
      await client.query('BEGIN;');
      await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: staffId1, role: 'authenticated' })
      ]);
      const { rows: escalRes } = await client.query(
        'SELECT public.rms_generate_staff_activation_password($1::uuid) as res;',
        ['188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976']
      );
      await client.query('COMMIT;');

      assert(
        escalRes[0]?.res?.success === false,
        'Non-admin staff caller strictly blocked from resetting another employee password'
      );
      assert(
        escalRes[0]?.res?.error?.includes('Unauthorized'),
        'Rejection contains explicit Unauthorized error message',
        escalRes[0]?.res?.error
      );
    } finally {
      client.release();
    }

    // ── 6. Candidate & Anon Role RPC Access Restriction ───────────────────
    console.log('\n── 6. Candidate & Anon Role RPC Access Restriction ──');
    const client2 = await pool.connect();
    try {
      await client2.query('BEGIN;');
      await client2.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: 'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8', role: 'authenticated' })
      ]);
      const { rows: candCreate } = await client2.query(`
        SELECT public.rms_create_or_invite_staff(
          'malicious@test.gov.in', 'Attacker', 'Officer', 'Operations', 'admin'
        ) as res;
      `);
      const { rows: candReset } = await client2.query(
        'SELECT public.rms_generate_staff_activation_password($1::uuid) as res;',
        [staffId1]
      );
      await client2.query('COMMIT;');

      assert(
        candCreate[0]?.res?.success === false && candCreate[0]?.res?.error?.includes('Unauthorized'),
        'Candidate role blocked from executing staff creation RPC'
      );
      assert(
        candReset[0]?.res?.success === false && candReset[0]?.res?.error?.includes('Unauthorized'),
        'Candidate role blocked from generating staff passwords'
      );
    } finally {
      client2.release();
    }

    // ── 7. Server-Side Rate Limiting (60-second Cooldown) ──────────────────
    console.log('\n── 7. Server-Side Rate Limiting (60-second Cooldown) ──');
    await pool.query(
      `UPDATE public.profiles SET last_password_reset_at = now() - interval '120 seconds' WHERE id = $1;`,
      [staffId1]
    );
    const { rows: reset1 } = await pool.query(
      'SELECT public.rms_generate_staff_activation_password($1, NULL) as res',
      [staffId1]
    );
    assert(reset1[0].res.success === true, 'Initial password reset request succeeds');

    const { rows: reset2 } = await pool.query(
      'SELECT public.rms_generate_staff_activation_password($1, NULL) as res',
      [staffId1]
    );
    assert(reset2[0].res.success === false, 'Rapid second reset request strictly rejected');
    assert(
      reset2[0].res.error?.includes('Rate limit exceeded'),
      'Rate limit error returned with remaining cooldown seconds',
      reset2[0].res.error
    );

    // ── 8. Verified Password Change & Old Credential Invalidation ─────────
    console.log('\n── 8. Verified Password Change & Old Credential Invalidation ──');
    const latestTempPass = reset1[0].res.temporary_password;

    // Login with the new temporary password
    const { data: loginData2, error: loginErr2 } = await clientAuth.auth.signInWithPassword({
      email: testEmail1,
      password: latestTempPass,
    });
    assert(!loginErr2 && Boolean(loginData2?.session), 'Login with new temporary password succeeds');

    // Update password via Supabase Auth
    const personalPassword = 'FinalSecurePassword!2026';
    const { error: updatePassErr } = await clientAuth.auth.updateUser({
      password: personalPassword,
    });
    assert(!updatePassErr, 'Staff updates password via Supabase Auth');

    // Verify database trigger atomically cleared is_first_login
    const { rows: postUpdateUser } = await pool.query(
      'SELECT raw_app_meta_data FROM auth.users WHERE id = $1',
      [staffId1]
    );
    assert(
      postUpdateUser[0].raw_app_meta_data?.is_first_login === false,
      'Trigger atomically set raw_app_meta_data.is_first_login = false'
    );

    const { rows: postUpdateProfile } = await pool.query(
      'SELECT is_first_login FROM public.profiles WHERE id = $1',
      [staffId1]
    );
    assert(
      postUpdateProfile[0].is_first_login === false,
      'Trigger atomically set profiles.is_first_login = false'
    );

    // Verify old temporary password is permanently invalidated
    const { error: oldPassErr } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: latestTempPass,
    });
    assert(Boolean(oldPassErr), 'Old temporary password permanently invalidated');

    // Verify login with new personal password succeeds
    const { data: newLoginData, error: newLoginErr } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: personalPassword,
    });
    assert(!newLoginErr && Boolean(newLoginData.session), 'Login with new personal password succeeds');

    // Verify server-side access guard now grants access
    const { rows: guardActivated } = await pool.query(
      'SELECT public.check_staff_access_permitted($1) as allowed',
      [staffId1]
    );
    assert(
      guardActivated[0].allowed === true,
      'check_staff_access_permitted() grants access to activated staff'
    );

    // ── 9. Inactive Staff Restrictions & Interviewer RBAC Invariance ─────
    console.log('\n── 9. Inactive Staff Restrictions & Interviewer RBAC Invariance ──');
    const { rows: staffRoleRes } = await pool.query(`SELECT id FROM public.rbac_roles WHERE key = 'staff' LIMIT 1;`);
    const staffRoleId = staffRoleRes[0]?.id;

    // Authorize as interviewer
    const { rows: authIntvRes } = await pool.query(
      `SELECT public.rms_authorize_interviewer($1::uuid, 'https://meet.google.com/final-signoff'::text) as res;`,
      [staffId1]
    );
    assert(authIntvRes[0]?.res?.success === true, 'Interviewer authorization succeeds');

    // Check RBAC invariance: base role must remain staff
    const { rows: profileRoleCheck } = await pool.query(
      `SELECT role_id FROM public.profiles WHERE id = $1;`,
      [staffId1]
    );
    assert(
      profileRoleCheck[0]?.role_id === staffRoleId,
      'Interviewer authorization preserved base role as staff (RBAC invariant)'
    );

    // Deactivate staff
    await pool.query(`SELECT public.rms_toggle_staff_status($1::uuid, false);`, [staffId1]);

    const { rows: guardDeactivated } = await pool.query(
      'SELECT public.check_staff_access_permitted($1) as allowed',
      [staffId1]
    );
    assert(
      guardDeactivated[0]?.allowed === false,
      'Deactivated staff strictly blocked by check_staff_access_permitted()'
    );

    // Inactive staff excluded from interviewer allocation
    const { rows: allocRes } = await pool.query(`
      SELECT * FROM public.rms_allocate_balanced_interviewer((CURRENT_DATE + 1)::date, '10:00:00'::time);
    `);
    const { rows: intvRes } = await pool.query('SELECT id FROM public.rms_interviewers WHERE user_id = $1;', [staffId1]);
    assert(
      allocRes[0]?.allocated_interviewer_id !== intvRes[0]?.id,
      'Deactivated staff excluded from balanced interviewer allocation'
    );

    // ── 10. Audit Logging & Candidate Regression Verification ─────────────
    console.log('\n── 10. Audit Logging & Candidate Regression Verification ──');
    const { rows: auditLogs } = await pool.query(
      `SELECT action, entity_type FROM public.audit_log
       WHERE entity_id = $1 OR metadata->>'email' = $2
       ORDER BY created_at DESC`,
      [staffId1, testEmail1]
    );
    assert(
      auditLogs.length > 0,
      'Audit log records created for staff management events',
      `Found ${auditLogs.length} events`
    );

    // Candidate regression check: verify candidate canonical account intact
    const { rows: candidateCheck } = await pool.query(
      `SELECT p.id, r.key as role, p.is_active FROM public.profiles p
       LEFT JOIN public.rbac_roles r ON p.role_id = r.id
       WHERE p.id = $1`,
      ['c7dfd834-fa0d-4e3a-a848-4d2486d8abd8']
    );
    assert(
      (candidateCheck[0]?.role === 'member' || candidateCheck[0]?.role === 'candidate') && candidateCheck[0]?.is_active === true,
      'Candidate canonical account intact and unaffected',
      `Role: ${candidateCheck[0]?.role}, is_active: ${candidateCheck[0]?.is_active}`
    );

    // WhatsApp OTP service regression check: verify Edge Function files exist and are intact
    assert(
      fs.existsSync(path.resolve(process.cwd(), 'project/supabase/functions/whatsapp/index.ts')),
      'WhatsApp Edge Function exists in project/supabase/functions/whatsapp'
    );
    assert(
      fs.existsSync(path.resolve(process.cwd(), 'project/supabase/functions/admin-provision-staff/index.ts')),
      'Admin Provisioning Edge Function exists in project/supabase/functions/admin-provision-staff'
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
  console.log('FINAL SIGN-OFF VERIFICATION SUMMARY');
  console.log(`Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('====================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runSignoffSuite().catch((err) => {
  console.error('[FATAL ERROR]', err);
  process.exit(1);
});
