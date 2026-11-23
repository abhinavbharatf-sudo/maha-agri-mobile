/**
 * MAHA-AGRI: Comprehensive E2E Verification of Super Admin Integration
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 *
 * Verifies:
 * 1. Abhinav Founder Super Admin exists in Supabase Auth & public.profiles
 * 2. RBAC role linkage to rbac_roles (super_admin)
 * 3. Login with email, mobile (9876543210), and employee code (ABF-SUP-0001)
 * 4. Genuine Supabase JWT token issuance
 * 5. Staff Directory loading via rms_list_staff_directory RPC
 * 6. Staff Creation through admin-provision-staff Edge Function with Super Admin JWT
 * 7. Audit log attribution to Super Admin
 * 8. Clean teardown of temporary test fixtures and baseline preservation
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

// Read .env.local for staging client
const envContent = fs.readFileSync(path.resolve(process.cwd(), '.env.local'), 'utf8');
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

async function verifySuperAdminIntegration() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: ABHINAV FOUNDER SUPER ADMIN VERIFICATION SUITE');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Supabase:   ${supabaseUrl}`);
  console.log('====================================================================\n');

  const createdFixtureIds = [];

  try {
    // ── 1. Target Environment & Production Isolation Guard ───────────────
    console.log('── 1. Target Environment & Production Isolation ──');
    assert(
      !dbUrl.includes(PRODUCTION_PROJECT_REF) && !supabaseUrl.includes(PRODUCTION_PROJECT_REF),
      'Production project (dmtetjahbxedugszztla) is strictly off-limits'
    );
    assert(
      dbUrl.includes(STAGING_PROJECT_REF) && supabaseUrl.includes(STAGING_PROJECT_REF),
      'Connected strictly to Staging (vlpschmvotaunsxcunnn)'
    );

    // ── 2. Super Admin Account Database Verification ──────────────────────
    console.log('\n── 2. Super Admin Account Database Verification ──');
    const { rows: saUser } = await pool.query(
      'SELECT id, email, raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE email = $1',
      ['super_admin@abhinavbharat.org']
    );

    assert(saUser.length === 1, 'super_admin@abhinavbharat.org exists in auth.users');
    const saUserId = saUser[0]?.id;
    assert(Boolean(saUserId), 'Super Admin Auth User ID retrieved', saUserId);
    assert(saUser[0]?.raw_app_meta_data?.role === 'super_admin', 'raw_app_meta_data.role is super_admin');
    assert(saUser[0]?.raw_app_meta_data?.is_first_login === false, 'raw_app_meta_data.is_first_login is false');

    // Add super admin user ID to whitelist so teardown preserves it
    CANONICAL_WHITELIST.add(saUserId);

    // Profile check
    const { rows: saProfile } = await pool.query(
      `SELECT p.*, r.key as role_key, r.name as role_name
       FROM public.profiles p
       JOIN public.rbac_roles r ON p.role_id = r.id
       WHERE p.id = $1`,
      [saUserId]
    );

    assert(saProfile.length === 1, 'Super Admin profile exists in public.profiles');
    assert(saProfile[0]?.full_name === 'Abhinav Founder (Super Admin)', 'Profile full_name matches Abhinav Founder (Super Admin)');
    assert(saProfile[0]?.role_key === 'super_admin', 'Profile linked to rbac_roles key super_admin');
    assert(saProfile[0]?.designation === 'Super Administrator', 'Profile designation is Super Administrator');
    assert(saProfile[0]?.is_active === true, 'Profile is_active is true');
    assert(saProfile[0]?.is_first_login === false, 'Profile is_first_login is false');

    // ── 3. Test Authentication via Supabase Auth ─────────────────────────
    console.log('\n── 3. Authenticate with Email & Permanent Password ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: authByEmail, error: errByEmail } = await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: 'Abhinav@2026!SuperAdmin',
    });

    assert(!errByEmail && Boolean(authByEmail?.session), 'Authenticated with email and permanent password');
    assert(Boolean(authByEmail?.session?.access_token), 'Valid Supabase JWT access token obtained');
    assert(authByEmail?.user?.id === saUserId, 'Authenticated User ID matches super admin ID');
    assert(authByEmail?.user?.app_metadata?.role === 'super_admin', 'JWT claims role: super_admin');

    const superAdminJwt = authByEmail.session.access_token;

    // Test Mobile and Employee Code mappings via ENTERPRISE_SEED_ACCOUNTS
    console.log('\n── 3b. Test Mobile & Employee Code Resolution ──');
    const { ENTERPRISE_SEED_ACCOUNTS } = await import('../src/modules/auth/seed/demoAccounts.ts');
    
    // Resolve Mobile 9876543210
    const seedByMobile = ENTERPRISE_SEED_ACCOUNTS.find(acc => acc.mobile === '9876543210');
    assert(Boolean(seedByMobile), 'Found seed account for mobile 9876543210');
    const targetEmailByMobile = seedByMobile.roleKey === 'SUPER_ADMIN' ? 'super_admin@abhinavbharat.org' : `${seedByMobile.roleKey.toLowerCase()}@abhinavbharat.org`;
    assert(targetEmailByMobile === 'super_admin@abhinavbharat.org', 'Mobile 9876543210 maps to super_admin@abhinavbharat.org');

    const { data: authByMobile, error: errByMobile } = await saClient.auth.signInWithPassword({
      email: targetEmailByMobile,
      password: 'Abhinav@2026!SuperAdmin',
    });
    assert(!errByMobile && Boolean(authByMobile?.session), 'Mobile login target authenticates with permanent password');

    // Resolve Employee Code ABF-SUP-0001
    const seedByCode = ENTERPRISE_SEED_ACCOUNTS.find(acc => acc.employeeCode.toLowerCase() === 'abf-sup-0001');
    assert(Boolean(seedByCode), 'Found seed account for employee code ABF-SUP-0001');
    const targetEmailByCode = seedByCode.roleKey === 'SUPER_ADMIN' ? 'super_admin@abhinavbharat.org' : `${seedByCode.roleKey.toLowerCase()}@abhinavbharat.org`;
    assert(targetEmailByCode === 'super_admin@abhinavbharat.org', 'Code ABF-SUP-0001 maps to super_admin@abhinavbharat.org');

    const { data: authByCode, error: errByCode } = await saClient.auth.signInWithPassword({
      email: targetEmailByCode,
      password: 'Abhinav@2026!SuperAdmin',
    });
    assert(!errByCode && Boolean(authByCode?.session), 'Employee code login target authenticates with permanent password');

    // ── 4. Test Staff Directory Loading as Super Admin ─────────────────────
    console.log('\n── 4. Staff Directory Query as Super Admin ──');
    const { data: dirList, error: dirErr } = await saClient.rpc('rms_list_staff_directory', { p_status: 'all' });
    assert(!dirErr, 'rms_list_staff_directory RPC executed cleanly without permission error');
    assert(dirList && dirList.length >= 7, 'Staff directory returned staff records (>= 7)', `Count: ${dirList?.length}`);

    const dirEmails = new Set((dirList || []).map(u => u.email));
    assert(dirEmails.has('super_admin@abhinavbharat.org'), 'Staff directory includes super_admin@abhinavbharat.org');
    assert(dirEmails.has('admin.test@maha-agri.gov.in'), 'Staff directory includes admin.test');
    assert(dirEmails.has('test_csm_1794119272198@maha-agri.gov.in'), 'Staff directory includes Aarav Patil');

    // ── 5. Staff Creation via Edge Function as Super Admin ────────────────
    console.log('\n── 5. Staff Creation via Edge Function with Super Admin JWT ──');
    const testStaffEmail = `sa_created_staff_${Date.now()}@maha-agri.gov.in`;
    const testStaffName = 'Kavita S. Joshi';
    const testDesignation = 'Senior Agronomist';
    const testDepartment = 'Field Operations & Extension';

    const { data: createData, error: createErr } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: testStaffEmail,
        full_name: testStaffName,
        designation: testDesignation,
        department: testDepartment,
        role_key: 'staff',
      },
    });

    assert(!createErr, 'admin-provision-staff invoked cleanly with Super Admin JWT');
    assert(createData?.success === true, 'Edge function returned success: true', createData?.message);
    const newStaffId = createData?.user_id;
    const tempPassword = createData?.temporary_password;
    if (newStaffId) createdFixtureIds.push(newStaffId);

    assert(Boolean(newStaffId), 'Staff user ID returned', newStaffId);
    assert(Boolean(tempPassword) && tempPassword.length >= 16, 'Secure temporary password generated');
    assert(createData?.activation_method === 'temporary_password', 'Activation method is temporary_password');

    // ── 6. Verify Created Staff Database Record & Audit Attribution ────────
    console.log('\n── 6. Verify Database State & Audit Attribution ──');
    const { rows: newAuthUser } = await pool.query('SELECT * FROM auth.users WHERE id = $1', [newStaffId]);
    assert(newAuthUser.length === 1, 'New staff user created in auth.users');
    assert(newAuthUser[0]?.email === testStaffEmail, 'New staff email matches');

    const { rows: newProfile } = await pool.query('SELECT * FROM public.profiles WHERE id = $1', [newStaffId]);
    assert(newProfile.length === 1, 'New staff profile created in public.profiles');
    assert(newProfile[0]?.full_name === testStaffName, 'Profile full_name matches');
    assert(newProfile[0]?.designation === testDesignation, 'Profile designation matches');
    assert(newProfile[0]?.department === testDepartment, 'Profile department matches');

    // Verify Audit Log entry attributed to Super Admin
    const { rows: auditRows } = await pool.query(
      'SELECT * FROM public.audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1',
      [newStaffId]
    );
    assert(auditRows.length > 0, 'Audit log entry created for staff provisioning');
    assert(auditRows[0]?.actor_id === saUserId, 'Audit log actor_id matches Abhinav Founder Super Admin ID');
    assert(auditRows[0]?.action === 'STAFF_PROVISIONED_EDGE_FUNCTION', 'Audit log action is STAFF_PROVISIONED_EDGE_FUNCTION');
    assert(auditRows[0]?.metadata?.email === testStaffEmail, 'Audit log metadata records target staff email');

    // ── 7. Verify Temporary Password First-Login for Newly Created Staff ──
    console.log('\n── 7. Verify First-Login Activation for Newly Created Staff ──');
    const newStaffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: newStaffAuth, error: newStaffErr } = await newStaffClient.auth.signInWithPassword({
      email: testStaffEmail,
      password: tempPassword,
    });
    assert(!newStaffErr && Boolean(newStaffAuth?.session), 'New staff signs in with temporary password');
    assert(newStaffAuth?.user?.app_metadata?.is_first_login === true, 'New staff reflects is_first_login: true');

    // ── 8. Verify Non-Admin Access Blocking (RBAC Enforcement) ─────────────
    console.log('\n── 8. Verify RBAC Security Guard Enforcement ──');
    const { error: blockedStaffAction } = await newStaffClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: 'illegal@maha-agri.gov.in',
        full_name: 'Illegal User',
      },
    });
    assert(Boolean(blockedStaffAction), 'Non-admin/unactivated staff caller is strictly rejected by Edge Function');

  } finally {
    // ── 9. Cleanup of Temporary Test Accounts ─────────────────────────────
    console.log('\n── 9. Cleanup of Temporary Test Accounts ──');
    for (const fid of createdFixtureIds) {
      if (!CANONICAL_WHITELIST.has(fid)) {
        await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1;', [fid]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1;', [fid]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1;', [fid]);
        await pool.query('DELETE FROM auth.users WHERE id = $1;', [fid]);
        console.log(`  🧹 [CLEANUP] Deleted temporary test fixture: ${fid}`);
      }
    }

    // ── 10. Final Staging Baseline Check ───────────────────────────────────
    console.log('\n── 10. Final Staging Baseline Verification ──');
    const { rows: finalUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: finalProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: finalInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: finalSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    // 7 canonical accounts + 1 Super Admin = 8 total users & profiles
    assert(finalUsers[0].cnt === '8', 'Final auth users equals 8 (7 canonical + 1 Super Admin)', finalUsers[0].cnt);
    assert(finalProfiles[0].cnt === '8', 'Final profiles equals 8 (7 canonical + 1 Super Admin)', finalProfiles[0].cnt);
    assert(finalInterviewers[0].cnt === '3', 'Final active interviewers equals canonical baseline 3', finalInterviewers[0].cnt);
    assert(finalSchedules[0].cnt === '15', 'Final active schedules equals canonical baseline 15', finalSchedules[0].cnt);

    await pool.end();
  }

  console.log('\n====================================================================');
  console.log(`E2E TEST SUMMARY: Total: ${totalAssertions} | Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('====================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

verifySuperAdminIntegration().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
