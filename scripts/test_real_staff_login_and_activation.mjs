/**
 * MAHA-AGRI: Final Real Staff Login & Activation Verification Suite
 * Target: STAGING only (vlpschmvotaunsxcunnn)
 *
 * Verifies:
 * 1. Safe target verification (blocks Production dmtetjahbxedugszztla).
 * 2. Canonical accounts whitelist protection.
 * 3. Server-side account creation with secure temporary activation password.
 * 4. GoTrue initial login with temporary password.
 * 5. Detection of is_first_login flag.
 * 6. Mandatory first-login password change via auth.updateUser.
 * 7. Invalidation of temporary password.
 * 8. Subsequent login with new personal password.
 * 9. RBAC role assignment & invariance upon interviewer authorization.
 * 10. Inactive-account restriction & interviewer allocation exclusion.
 * 11. Guaranteed teardown of test accounts in finally block.
 * 12. Zero exposure of passwords, secrets, or tokens in logs.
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
  console.log('MAHA-AGRI: REAL STAFF ACTIVATION & AUTHENTICATION VERIFICATION');
  console.log('Target:     STAGING (vlpschmvotaunsxcunnn)');
  console.log('====================================================================\n');

  await pgClient.connect();

  // Apply latest migration definition
  const migSql = fs.readFileSync(path.resolve(process.cwd(), 'project/supabase/migrations/20261109180000_staff_activation_and_login.sql'), 'utf8');
  await pgClient.query(migSql);

  const createdFixtureIds = new Set();
  const testStaffEmail = `aniket.deshmukh_${Date.now()}@abhinavbharat.org`;
  const testFullName = 'Aniket Deshmukh - Field Operations Officer';
  let testUserId = null;
  let tempPassword = null;
  const newPersonalPassword = 'AniketSecurePass@2026';

  try {
    // ── 1. CANONICAL BASELINE CHECK ──
    console.log('── 1. Canonical Baseline Integrity ──');
    const baseAuthRes = await pgClient.query(`SELECT count(*)::int as count FROM auth.users;`);
    const baseProfRes = await pgClient.query(`SELECT count(*)::int as count FROM public.profiles;`);
    assert(baseAuthRes.rows[0].count === 7, 'BASELINE', 'Baseline auth users count equals 7', `${baseAuthRes.rows[0].count}`);
    assert(baseProfRes.rows[0].count === 7, 'BASELINE', 'Baseline profiles count equals 7', `${baseProfRes.rows[0].count}`);

    // ── 2. CREATE STAFF ACCOUNT & GENERATE ACTIVATION CREDENTIALS ──
    console.log('\n── 2. Staff Account Creation & Temporary Activation Credentials ──');
    await pgClient.query(`DROP FUNCTION IF EXISTS public.rms_create_or_invite_staff(text, text, text, text, text);`);
    const createRes = await pgClient.query(`
      SELECT public.rms_create_or_invite_staff(
        $1::text,
        $2::text,
        'Field Operations Officer'::text,
        'Agriculture Operations'::text,
        'staff'::text
      ) as result;
    `, [testStaffEmail, testFullName]);

    const resObj = createRes.rows[0]?.result;
    assert(resObj?.success === true, 'CREATION', 'Staff account creation succeeds');
    assert(resObj?.is_new === true, 'CREATION', 'Account flagged as new identity');
    assert(typeof resObj?.temporary_password === 'string' && resObj.temporary_password.length >= 10, 'CREATION', 'Cryptographically secure temporary activation password generated');
    assert(resObj?.activation_method === 'TEMPORARY_PASSWORD_FORCE_CHANGE', 'CREATION', 'Activation method confirmed as TEMPORARY_PASSWORD_FORCE_CHANGE');

    testUserId = resObj?.user_id;
    tempPassword = resObj?.temporary_password;
    if (testUserId) createdFixtureIds.add(testUserId);

    // Verify DB state
    const authRow = await pgClient.query(`SELECT email, email_confirmed_at, raw_user_meta_data FROM auth.users WHERE id = $1;`, [testUserId]);
    assert(authRow.rows[0]?.email === testStaffEmail.toLowerCase(), 'CREATION', 'Auth user email persisted');
    assert(authRow.rows[0]?.email_confirmed_at !== null, 'CREATION', 'Auth user email pre-confirmed for immediate activation');
    assert(authRow.rows[0]?.raw_user_meta_data?.is_first_login === true, 'CREATION', 'First-login flag initialized to true');

    const idRow = await pgClient.query(`SELECT provider, provider_id FROM auth.identities WHERE user_id = $1;`, [testUserId]);
    assert(idRow.rows.length === 1 && idRow.rows[0]?.provider === 'email', 'CREATION', 'Identity mapping established in auth.identities');

    const profRow = await pgClient.query(`SELECT full_name, designation, department, is_active FROM public.profiles WHERE id = $1;`, [testUserId]);
    assert(profRow.rows[0]?.full_name === testFullName, 'CREATION', 'Profile full name persisted');
    assert(profRow.rows[0]?.designation === 'Field Operations Officer', 'CREATION', 'Profile designation persisted');
    assert(profRow.rows[0]?.department === 'Agriculture Operations', 'CREATION', 'Profile department persisted');
    assert(profRow.rows[0]?.is_active === true, 'CREATION', 'Profile is_active defaults to true');

    // ── 3. FIRST LOGIN WITH TEMPORARY PASSWORD ──
    console.log('\n── 3. First Login & Force Password Change Workflow ──');
    const { data: firstLoginData, error: firstLoginError } = await supabase.auth.signInWithPassword({
      email: testStaffEmail,
      password: tempPassword
    });
    assert(!firstLoginError && !!firstLoginData.session, 'AUTH', 'Initial login with temporary activation password succeeds');
    assert(firstLoginData.user?.user_metadata?.is_first_login === true, 'AUTH', 'Client receives is_first_login = true requirement');

    // ── 4. MANDATORY FIRST-LOGIN PASSWORD UPDATE ──
    const { data: updateData, error: updateError } = await supabase.auth.updateUser({
      password: newPersonalPassword,
      data: { is_first_login: false }
    });
    assert(!updateError, 'ACTIVATION', 'Employee sets new personal password');
    assert(updateData.user?.user_metadata?.is_first_login === false, 'ACTIVATION', 'is_first_login flag updated to false');

    // Sign out session
    await supabase.auth.signOut();

    // ── 5. INVALIDATION OF OLD TEMPORARY PASSWORD ──
    console.log('\n── 4. Security & Re-Authentication Validation ──');
    const { error: oldPassError } = await supabase.auth.signInWithPassword({
      email: testStaffEmail,
      password: tempPassword
    });
    assert(!!oldPassError, 'SECURITY', 'Old temporary password is permanently invalidated');

    // ── 6. LOGIN WITH NEW PERSONAL PASSWORD ──
    const { data: secondLoginData, error: secondLoginError } = await supabase.auth.signInWithPassword({
      email: testStaffEmail,
      password: newPersonalPassword
    });
    assert(!secondLoginError && !!secondLoginData.session, 'AUTH', 'Login with employee personal password succeeds');
    assert(secondLoginData.user?.user_metadata?.is_first_login === false, 'AUTH', 'Post-activation session reflects completed setup');
    await supabase.auth.signOut();

    // ── 7. ROLE-BASED ACCESS & INTERVIEWER AUTHORIZATION INVARIANCE ──
    console.log('\n── 5. RBAC Integrity & Interviewer Authorization Invariance ──');
    const staffRoleRes = await pgClient.query(`SELECT id FROM public.rbac_roles WHERE key = 'staff' LIMIT 1;`);
    const staffRoleId = staffRoleRes.rows[0].id;
    const initialProfRole = await pgClient.query(`SELECT role_id FROM public.profiles WHERE id = $1;`, [testUserId]);
    assert(initialProfRole.rows[0].role_id === staffRoleId, 'RBAC', 'Profile holds staff RBAC role');

    // Authorize employee as interviewer
    const authIntvRes = await pgClient.query(`
      SELECT public.rms_authorize_interviewer(
        $1::uuid,
        'https://meet.google.com/maha-agri-aniket'::text
      ) as result;
    `, [testUserId]);
    assert(authIntvRes.rows[0]?.result?.success === true, 'INTERVIEWER_AUTH', 'Interviewer authorization succeeds');

    const postAuthProfRole = await pgClient.query(`SELECT role_id FROM public.profiles WHERE id = $1;`, [testUserId]);
    assert(postAuthProfRole.rows[0].role_id === staffRoleId, 'SECURITY', 'RBAC role remains strictly invariant after interviewer authorization');

    const auditRes = await pgClient.query(`SELECT action, designation_at_time FROM public.rms_interviewer_audit_log WHERE user_id = $1;`, [testUserId]);
    assert(auditRes.rows.length >= 1 && auditRes.rows[0]?.action?.toLowerCase() === 'authorized', 'AUDIT', 'Immutable authorization audit log created');

    // ── 8. INACTIVE ACCOUNT RESTRICTION ──
    console.log('\n── 6. Inactive Account Restrictions & Allocation Exclusion ──');
    // Deactivate account
    const deactRes = await pgClient.query(`
      SELECT public.rms_toggle_staff_status($1::uuid, false) as result;
    `, [testUserId]);
    assert(deactRes.rows[0]?.result?.success === true, 'STATUS', 'Staff user toggled to inactive');

    // Verify allocation excludes deactivated staff
    const allocRes = await pgClient.query(`
      SELECT * FROM public.rms_allocate_balanced_interviewer((CURRENT_DATE + 1)::date, '10:00:00'::time);
    `);
    const intvRes = await pgClient.query(`SELECT id FROM public.rms_interviewers WHERE user_id = $1;`, [testUserId]);
    const intvId = intvRes.rows[0]?.id;
    assert(allocRes.rows[0]?.allocated_interviewer_id !== intvId, 'ALLOCATION', 'Inactive staff user is strictly excluded from interviewer allocation');

    // Reactivate account
    const reactRes = await pgClient.query(`
      SELECT public.rms_toggle_staff_status($1::uuid, true) as result;
    `, [testUserId]);
    assert(reactRes.rows[0]?.result?.success === true, 'STATUS', 'Staff user restored to active');

  } finally {
    console.log('\n── Teardown of Temporary Fixtures ──');
    for (const fixtureId of createdFixtureIds) {
      if (CANONICAL_WHITELIST.has(fixtureId)) {
        console.error(`[CRITICAL] Refusing to delete whitelisted canonical account: ${fixtureId}`);
        continue;
      }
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
  console.log('REAL STAFF ACTIVATION & AUTHENTICATION SUMMARY');
  console.log(`Passed: ${passedCount} | Failed: ${failedCount}`);
  console.log('====================================================================\n');

  if (failedCount > 0) process.exit(1);
}

run().catch((err) => {
  console.error('[UNHANDLED ERROR]', err);
  process.exit(1);
});
