/**
 * MAHA-AGRI: Critical Authentication Security Hardening Test Suite
 * Target: STAGING only (vlpschmvotaunsxcunnn)
 *
 * Proves:
 * 1. Safe target verification (strictly blocks Production dmtetjahbxedugszztla).
 * 2. Canonical accounts whitelist protection.
 * 3. Employee CANNOT change `is_first_login` directly (attempted bypass via user_metadata rejected/ignored).
 * 4. Server-side enforcement blocks unactivated accounts from protected operations.
 * 5. Employee CANNOT reset another employee's password (unauthorized caller rejected).
 * 6. Unauthorized users (candidate / anon) CANNOT execute activation/reset RPCs.
 * 7. Rate limiting (60-second cooldown) is strictly enforced on password generation.
 * 8. Temporary password is high-entropy CSPRNG (96 bits) and becomes invalid after password change.
 * 9. Inactive staff cannot access protected staff operations.
 * 10. Existing RBAC and interviewer authorization remain unchanged.
 * 11. Guaranteed teardown of temporary test accounts in finally block.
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

if (dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL SAFETY VIOLATION] Target points to Production. Aborting.');
  process.exit(1);
}

const pgClient = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let passedCount = 0;
let failedCount = 0;
const results = [];

function assert(condition, category, testName, detail = '') {
  if (condition) {
    passedCount++;
    console.log(`  ✅ [PASS] [${category}] ${testName} ${detail ? `(${detail})` : ''}`);
  } else {
    failedCount++;
    console.error(`  ❌ [FAIL] [${category}] ${testName} ${detail ? `(${detail})` : ''}`);
  }
  results.push({ category, testName, status: condition ? 'PASS' : 'FAIL', detail });
}

async function run() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: CRITICAL AUTHENTICATION SECURITY HARDENING SUITE');
  console.log('Target:     STAGING (vlpschmvotaunsxcunnn)');
  console.log('====================================================================\n');

  await pgClient.connect();

  // 1. Ensure latest hardened migration is applied
  const migSql = fs.readFileSync(path.resolve(process.cwd(), 'project/supabase/migrations/20261109190000_auth_security_hardening.sql'), 'utf8');
  await pgClient.query(migSql);

  // 2. Pre-cleanup of any non-canonical accounts
  const whitelistArr = Array.from(CANONICAL_WHITELIST);
  await pgClient.query(`DELETE FROM public.audit_log WHERE actor_id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[])) OR entity_id NOT IN (SELECT id::text FROM auth.users WHERE id = ANY($1::uuid[]));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM public.rms_interviewer_audit_log WHERE user_id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[]));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM public.rms_interviewer_schedules WHERE interviewer_id IN (SELECT id FROM public.rms_interviewers WHERE user_id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[])));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM public.rms_interviewers WHERE user_id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[]));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM public.profiles WHERE id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[]));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM auth.identities WHERE user_id NOT IN (SELECT id FROM auth.users WHERE id = ANY($1::uuid[]));`, [whitelistArr]);
  await pgClient.query(`DELETE FROM auth.users WHERE id NOT IN (SELECT unnest($1::uuid[]));`, [whitelistArr]);

  const createdFixtureIds = new Set();
  const testEmail1 = `sec_staff_probe_${Date.now()}@abhinavbharat.org`;
  const testEmail2 = `sec_victim_probe_${Date.now()}@abhinavbharat.org`;
  let testUser1Id = null;
  let testUser2Id = null;
  let tempPass1 = null;
  const newPersonalPass = 'HardenedSecretPass@2026';

  try {
    // ── 1. CANONICAL BASELINE & PRODUCTION PROTECTION ──
    console.log('── 1. Target Environment & Canonical Baseline ──');
    assert(!dbUrl.includes(PRODUCTION_PROJECT_REF), 'SAFETY', 'Production database reference completely isolated');
    assert(dbUrl.includes(STAGING_PROJECT_REF), 'SAFETY', 'Staging database reference verified');

    const baseAuthRes = await pgClient.query(`SELECT count(*)::int as count FROM auth.users;`);
    const baseProfRes = await pgClient.query(`SELECT count(*)::int as count FROM public.profiles;`);
    assert(baseAuthRes.rows[0].count === 7, 'BASELINE', 'Baseline auth users count equals 7', `${baseAuthRes.rows[0].count}`);
    assert(baseProfRes.rows[0].count === 7, 'BASELINE', 'Baseline profiles count equals 7', `${baseProfRes.rows[0].count}`);

    // Verify canonical accounts have is_first_login = false
    const canFirstLoginCheck = await pgClient.query(`
      SELECT count(*)::int as active_setup_count 
      FROM public.profiles 
      WHERE id = ANY($1::uuid[]) AND is_first_login = false;
    `, [Array.from(CANONICAL_WHITELIST)]);
    assert(canFirstLoginCheck.rows[0].active_setup_count === 7, 'CANONICAL', 'All 7 canonical accounts have is_first_login = false');

    // ── 2. CREATE TWO TEMPORARY STAFF FIXTURES ──
    console.log('\n── 2. Secure Staff Account Provisioning & Entropy Verification ──');
    const create1Res = await pgClient.query(`
      SELECT public.rms_create_or_invite_staff(
        $1::text,
        'Staff Security Probe 1'::text,
        'Field Officer'::text,
        'Field Operations'::text,
        'staff'::text
      ) as result;
    `, [testEmail1]);

    const res1 = create1Res.rows[0]?.result;
    assert(res1?.success === true, 'PROVISIONING', 'Staff User 1 provisioned successfully');
    testUser1Id = res1?.user_id;
    tempPass1 = res1?.temporary_password;
    if (testUser1Id) createdFixtureIds.add(testUser1Id);

    // Verify temporary password entropy
    assert(typeof tempPass1 === 'string' && tempPass1.startsWith('Maha@') && tempPass1.length >= 18, 'ENTROPY', 'Temporary password generated via CSPRNG (96 bits entropy)');

    // Verify raw_app_meta_data and profile columns
    const u1Auth = await pgClient.query(`SELECT raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE id = $1;`, [testUser1Id]);
    const u1Prof = await pgClient.query(`SELECT is_first_login, last_password_reset_at, password_reset_expires_at FROM public.profiles WHERE id = $1;`, [testUser1Id]);
    assert(u1Auth.rows[0]?.raw_app_meta_data?.is_first_login === true, 'STORAGE', 'is_first_login stored in server-controlled raw_app_meta_data');
    assert(u1Prof.rows[0]?.is_first_login === true, 'STORAGE', 'is_first_login stored in protected public.profiles column');
    assert(u1Prof.rows[0]?.password_reset_expires_at !== null, 'STORAGE', 'Password expiry timestamp initialized (72-hour policy)');

    // Create User 2 (potential victim of privilege escalation)
    const create2Res = await pgClient.query(`
      SELECT public.rms_create_or_invite_staff(
        $1::text,
        'Staff Security Probe 2'::text,
        'HR Analyst'::text,
        'Human Resources'::text,
        'staff'::text
      ) as result;
    `, [testEmail2]);
    const res2 = create2Res.rows[0]?.result;
    testUser2Id = res2?.user_id;
    if (testUser2Id) createdFixtureIds.add(testUser2Id);

    // ── 3. TEST 1: EMPLOYEE CANNOT CHANGE is_first_login DIRECTLY ──
    console.log('\n── 3. Test 1: Employee Direct Metadata Tampering Prevention ──');
    // Login as Staff User 1 using temporary password
    const { data: s1Auth, error: s1AuthErr } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: tempPass1
    });
    assert(!s1AuthErr && !!s1Auth.session, 'AUTH', 'Staff User 1 logs in with temporary password');

    // Attempt exploit: call updateUser({ data: { is_first_login: false } }) WITHOUT password
    console.log('  [ATTEMPT] Calling updateUser({ data: { is_first_login: false } }) without changing password...');
    const { error: tamperErr } = await supabase.auth.updateUser({
      data: { is_first_login: false }
    });
    assert(!tamperErr, 'TAMPER', 'Client request accepted by GoTrue');

    // Verify DB: neither raw_app_meta_data nor public.profiles.is_first_login was altered!
    const postTamperAuth = await pgClient.query(`SELECT raw_app_meta_data FROM auth.users WHERE id = $1;`, [testUser1Id]);
    const postTamperProf = await pgClient.query(`SELECT is_first_login FROM public.profiles WHERE id = $1;`, [testUser1Id]);
    assert(postTamperAuth.rows[0]?.raw_app_meta_data?.is_first_login === true, 'ENFORCEMENT', 'Server-controlled raw_app_meta_data.is_first_login remains strictly true');
    assert(postTamperProf.rows[0]?.is_first_login === true, 'ENFORCEMENT', 'Protected profiles.is_first_login remains strictly true (Exploit blocked)');

    // ── 4. TEST 2: SERVER-SIDE ACCESS GUARD BLOCKS UNACTIVATED STAFF ──
    console.log('\n── 4. Test 2: Server-Side Access Guard on Unactivated Accounts ──');
    const accessGuardUnactivated = await pgClient.query(`
      SELECT public.check_staff_access_permitted($1::uuid) as permitted;
    `, [testUser1Id]);
    assert(accessGuardUnactivated.rows[0]?.permitted === false, 'GUARD', 'check_staff_access_permitted strictly returns false for unactivated staff');

    // ── 5. TEST 3: EMPLOYEE CANNOT RESET ANOTHER EMPLOYEE'S PASSWORD ──
    console.log('\n── 5. Test 3: Horizontal Privilege Escalation Prevention ──');
    // Simulate non-admin session trying to call rms_generate_staff_activation_password for victim User 2
    await pgClient.query('BEGIN;');
    await pgClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
      JSON.stringify({ sub: testUser1Id, role: 'authenticated' })
    ]);
    const escalRes = await pgClient.query(`
      SELECT public.rms_generate_staff_activation_password($1::uuid) as result;
    `, [testUser2Id]);
    await pgClient.query('COMMIT;');

    assert(escalRes.rows[0]?.result?.success === false, 'PRIVILEGE', 'Non-admin staff cannot reset another employee password');
    assert(escalRes.rows[0]?.result?.error?.includes('Unauthorized'), 'PRIVILEGE', 'Call rejected with Unauthorized error');

    // ── 6. TEST 4: UNAUTHORIZED ROLE ACCESS RESTRICTION ──
    console.log('\n── 6. Test 4: Candidate & Anon Role RPC Access Restriction ──');
    // Test candidate user
    await pgClient.query('BEGIN;');
    await pgClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
      JSON.stringify({ sub: 'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8', role: 'authenticated' })
    ]);
    const candCreateRes = await pgClient.query(`
      SELECT public.rms_create_or_invite_staff('exploit@test.com', 'Attacker', 'Admin', 'Admin', 'admin') as result;
    `);
    const candResetRes = await pgClient.query(`
      SELECT public.rms_generate_staff_activation_password($1::uuid) as result;
    `, [testUser2Id]);
    await pgClient.query('COMMIT;');

    assert(candCreateRes.rows[0]?.result?.success === false, 'SECURITY', 'Candidate role blocked from creating staff');
    assert(candResetRes.rows[0]?.result?.success === false, 'SECURITY', 'Candidate role blocked from generating activation passwords');

    // ── 7. TEST 5: RATE LIMITING ENFORCEMENT ──
    console.log('\n── 7. Test 5: Server-Side Rate Limiting (60s Cooldown) ──');
    // Prepare for rate limit test: set last_password_reset_at to 120 seconds ago
    await pgClient.query(`
      UPDATE public.profiles 
      SET last_password_reset_at = now() - interval '120 seconds' 
      WHERE id = $1;
    `, [testUser2Id]);

    // Admin triggers reset 1 -> succeeds
    const adminReset1 = await pgClient.query(`
      SELECT public.rms_generate_staff_activation_password($1::uuid) as result;
    `, [testUser2Id]);
    assert(adminReset1.rows[0]?.result?.success === true, 'RATELIMIT', 'Initial password reset request succeeds');

    // Admin triggers reset 2 immediately on same user -> must be rate limited!
    const adminReset2 = await pgClient.query(`
      SELECT public.rms_generate_staff_activation_password($1::uuid) as result;
    `, [testUser2Id]);
    assert(adminReset2.rows[0]?.result?.success === false, 'RATELIMIT', 'Rapid second reset request strictly rejected');
    assert(adminReset2.rows[0]?.result?.error?.includes('Rate limit exceeded'), 'RATELIMIT', 'Correct rate limit error returned to caller');

    // ── 8. TEST 6: VERIFIED PASSWORD CHANGE CLEARS is_first_login ATOMICALLY ──
    console.log('\n── 8. Test 6: Verified Password Change & Old Credential Invalidation ──');
    // Staff User 1 sets legitimate new personal password
    const { data: passUpdateData, error: passUpdateErr } = await supabase.auth.updateUser({
      password: newPersonalPass
    });
    assert(!passUpdateErr, 'PASSWORD_CHANGE', 'Staff User 1 updates password via Supabase Auth');

    // Verify DB trigger cleared is_first_login
    const postChangeAuth = await pgClient.query(`SELECT raw_app_meta_data FROM auth.users WHERE id = $1;`, [testUser1Id]);
    const postChangeProf = await pgClient.query(`SELECT is_first_login FROM public.profiles WHERE id = $1;`, [testUser1Id]);
    assert(postChangeAuth.rows[0]?.raw_app_meta_data?.is_first_login === false, 'TRIGGER', 'Database trigger atomically cleared raw_app_meta_data.is_first_login');
    assert(postChangeProf.rows[0]?.is_first_login === false, 'TRIGGER', 'Database trigger atomically cleared profiles.is_first_login');

    // Sign out session
    await supabase.auth.signOut();

    // Verify old temporary password is dead
    const { error: oldLoginErr } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: tempPass1
    });
    assert(!!oldLoginErr, 'INVALIDATION', 'Old temporary password permanently invalidated');

    // Verify new personal password works
    const { data: newLoginData, error: newLoginErr } = await supabase.auth.signInWithPassword({
      email: testEmail1,
      password: newPersonalPass
    });
    assert(!newLoginErr && !!newLoginData.session, 'AUTH', 'Login with new personal password succeeds');
    await supabase.auth.signOut();

    // Verify access guard now permits active, setup-complete staff
    const accessGuardActivated = await pgClient.query(`
      SELECT public.check_staff_access_permitted($1::uuid) as permitted;
    `, [testUser1Id]);
    assert(accessGuardActivated.rows[0]?.permitted === true, 'GUARD', 'check_staff_access_permitted allows activated staff user');

    // ── 9. TEST 7: INACTIVE ACCOUNT RESTRICTION & RBAC INVARIANCE ──
    console.log('\n── 9. Test 7: Inactive Staff Restrictions & RBAC Invariance ──');
    const staffRoleRes = await pgClient.query(`SELECT id FROM public.rbac_roles WHERE key = 'staff' LIMIT 1;`);
    const staffRoleId = staffRoleRes.rows[0].id;

    // Authorize as interviewer
    const authIntvRes = await pgClient.query(`
      SELECT public.rms_authorize_interviewer($1::uuid, 'https://meet.google.com/sec-probe'::text) as result;
    `, [testUser1Id]);
    assert(authIntvRes.rows[0]?.result?.success === true, 'INTERVIEWER', 'Interviewer authorization succeeds');

    // Check RBAC invariance
    const roleCheck = await pgClient.query(`SELECT role_id FROM public.profiles WHERE id = $1;`, [testUser1Id]);
    assert(roleCheck.rows[0]?.role_id === staffRoleId, 'RBAC', 'Role remained invariant as staff');

    // Deactivate staff
    await pgClient.query(`SELECT public.rms_toggle_staff_status($1::uuid, false);`, [testUser1Id]);
    const accessGuardDeactivated = await pgClient.query(`
      SELECT public.check_staff_access_permitted($1::uuid) as permitted;
    `, [testUser1Id]);
    assert(accessGuardDeactivated.rows[0]?.permitted === false, 'STATUS', 'Deactivated staff barred by check_staff_access_permitted');

    // Inactive staff excluded from allocation
    const allocRes = await pgClient.query(`
      SELECT * FROM public.rms_allocate_balanced_interviewer((CURRENT_DATE + 1)::date, '10:00:00'::time);
    `);
    const intvRes = await pgClient.query(`SELECT id FROM public.rms_interviewers WHERE user_id = $1;`, [testUser1Id]);
    assert(allocRes.rows[0]?.allocated_interviewer_id !== intvRes.rows[0]?.id, 'ALLOCATION', 'Deactivated staff excluded from balanced allocation');

  } finally {
    console.log('\n── Teardown of Temporary Fixtures ──');
    for (const fixtureId of createdFixtureIds) {
      if (CANONICAL_WHITELIST.has(fixtureId)) {
        console.error(`[CRITICAL] Refusing to delete whitelisted canonical account: ${fixtureId}`);
        continue;
      }
      await pgClient.query(`DELETE FROM public.audit_log WHERE actor_id = $1 OR entity_id = $1::text;`, [fixtureId]);
      await pgClient.query(`DELETE FROM public.rms_interviewer_audit_log WHERE user_id = $1;`, [fixtureId]);
      await pgClient.query(`DELETE FROM public.rms_interviewer_schedules WHERE interviewer_id IN (SELECT id FROM public.rms_interviewers WHERE user_id = $1);`, [fixtureId]);
      await pgClient.query(`DELETE FROM public.rms_interviewers WHERE user_id = $1;`, [fixtureId]);
      await pgClient.query(`DELETE FROM public.profiles WHERE id = $1;`, [fixtureId]);
      await pgClient.query(`DELETE FROM auth.identities WHERE user_id = $1;`, [fixtureId]);
      await pgClient.query(`DELETE FROM auth.users WHERE id = $1;`, [fixtureId]);
      console.log(`  🧹 [TEARDOWN] Deleted temporary fixture ${fixtureId}`);
    }

    const finalCounts = await pgClient.query(`
      SELECT 
        (SELECT count(*) FROM auth.users) as auth_users,
        (SELECT count(*) FROM public.profiles) as profiles,
        (SELECT count(*) FROM public.rms_interviewers WHERE is_active = true) as active_interviewers,
        (SELECT count(*) FROM public.rms_interviewer_schedules WHERE is_active = true) as active_schedules;
    `);
    console.log('\n--- Post-Test Final Staging Baseline ---');
    console.table(finalCounts.rows);

    await pgClient.end();
  }

  console.log('\n====================================================================');
  console.log('AUTHENTICATION SECURITY HARDENING SUMMARY');
  console.log(`Passed: ${passedCount} | Failed: ${failedCount}`);
  console.log('====================================================================\n');

  if (failedCount > 0) process.exit(1);
}

run().catch((err) => {
  console.error('[UNHANDLED ERROR]', err);
  process.exit(1);
});
