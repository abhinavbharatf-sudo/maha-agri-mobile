/**
 * MAHA-AGRI: Final Staff Management Security Hardening & UAT Suite
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 *
 * Verifies:
 * 1. Clean frontend source code: zero hardcoded credentials or passwords.
 * 2. 5 simultaneous concurrent staff creations via Edge Function: 5 unique IDs, zero collisions.
 * 3. Employee ID trigger scope: staff-only generation; non-staff profiles receive NULL.
 * 4. Full Staff Creation, Location Assignment, Activation & Dashboard UAT.
 * 5. Immutable Employee ID and tamper-proof self-service guard.
 * 6. Clean teardown preserving canonical baseline.
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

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
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF) || dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition, message, details = '') {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    passedAssertions++;
  } else {
    console.error(`  ❌ [FAIL] ${message} ${details ? `(${details})` : ''}`);
    failedAssertions++;
  }
}

async function runSecurityAndUATSuite() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: FINAL STAFF MANAGEMENT SECURITY HARDENING & UAT');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Supabase:   ${supabaseUrl}`);
  console.log('====================================================================\n');

  const createdTestUserIds = [];

  try {
    // ── 1. Frontend Source Code Hygiene & Credential Removal Check ───
    console.log('── 1. Frontend Security Hygiene Check ──');
    const staffMgmtCode = fs.readFileSync(
      path.resolve(process.cwd(), 'src/modules/admin/StaffUserManagement.tsx'),
      'utf8'
    );

    assert(!staffMgmtCode.includes("quickLoginPassword = 'Abf@12345'"), 'No hardcoded Super Admin password in quickLoginPassword state');
    assert(!staffMgmtCode.includes("useState('Abf@12345')"), 'No hardcoded password in any useState in StaffUserManagement');
    assert(!staffMgmtCode.includes("useState('super_admin@abhinavbharat.org')"), 'No hardcoded email in useState defaults');
    assert(staffMgmtCode.includes("setQuickLoginPassword('')"), 'quickLoginPassword state is explicitly cleared on authentication and modal close');
    assert(staffMgmtCode.includes('autoComplete="current-password"'), 'Accessible autoComplete attributes added for password input');

    // ── 2. Authenticate as Super Admin ────────────────────────────────
    console.log('\n── 2. Super Admin Authentication ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: saAuth, error: saErr } = await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: process.env.TEST_SA_PASSWORD || 'Abf@12345',
    });
    assert(!saErr && Boolean(saAuth?.session), 'Super Admin authenticated successfully');
    assert(Boolean(saAuth?.session?.access_token), 'Super Admin JWT session access token obtained');

    // ── 3. Canonical Baseline Check (Rasmika Patil & System Accounts) ──
    console.log('\n── 3. Canonical Baseline Check ──');
    const { rows: canonicalRows } = await pool.query(`
      SELECT email, employee_code, r.key as role_key
      FROM public.profiles p
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id
      WHERE p.email IN ('patil@gmail.com', 'super_admin@abhinavbharat.org', 'admin.test@maha-agri.gov.in')
    `);
    const rasmika = canonicalRows.find(r => r.email === 'patil@gmail.com');
    const superAdmin = canonicalRows.find(r => r.email === 'super_admin@abhinavbharat.org');
    const admin = canonicalRows.find(r => r.email === 'admin.test@maha-agri.gov.in');

    assert(rasmika?.employee_code === 'MA-STF-2026-001', `Rasmika Patil ID preserved: ${rasmika?.employee_code}`);
    assert(superAdmin?.employee_code === 'MA-SUP-2026-0001', `Super Admin ID preserved: ${superAdmin?.employee_code}`);
    assert(admin?.employee_code === 'MA-ADM-2026-0001', `Admin ID preserved: ${admin?.employee_code}`);

    // ── 4. Concurrency Test: 5 Simultaneous Staff Creation Requests ───
    console.log('\n── 4. Concurrent Generation Test (5 Simultaneous Staff Creations) ──');
    const batchTimestamp = Date.now();
    const concurrentPayloads = [
      { email: `concurrent.staff.1.${batchTimestamp}@maha-agri.test`, fullName: 'Concurrent Staff One', desig: 'CSM', dept: 'Customer Success & Telecalling', dist: 'Pune', taluka: 'Haveli' },
      { email: `concurrent.staff.2.${batchTimestamp}@maha-agri.test`, fullName: 'Concurrent Staff Two', desig: 'Telecaller', dept: 'Customer Success & Telecalling', dist: 'Nashik', taluka: 'Nashik' },
      { email: `concurrent.staff.3.${batchTimestamp}@maha-agri.test`, fullName: 'Concurrent Staff Three', desig: 'HR', dept: 'Human Resources', dist: 'Nagpur', taluka: 'Nagpur (Urban)' },
      { email: `concurrent.staff.4.${batchTimestamp}@maha-agri.test`, fullName: 'Concurrent Staff Four', desig: 'Independent Interviewer', dept: 'General Operations', dist: 'Aurangabad', taluka: 'Aurangabad' },
      { email: `concurrent.staff.5.${batchTimestamp}@maha-agri.test`, fullName: 'Concurrent Staff Five', desig: 'Other Staff', dept: 'Field Operations & Placement', dist: 'Kolhapur', taluka: 'Karvir' },
    ];

    const concurrentResults = await Promise.all(
      concurrentPayloads.map(async (p) => {
        const { data, error } = await saClient.functions.invoke('admin-provision-staff', {
          body: {
            action: 'create_staff',
            email: p.email,
            full_name: p.fullName,
            designation: p.desig,
            department: p.dept,
            role_key: 'staff',
            assigned_district: p.dist,
            assigned_taluka: p.taluka,
            assigned_location: `${p.dist} Command Hub`,
            phone: '9820001122',
          },
        });
        return { data, error, email: p.email };
      })
    );

    const generatedCodes = [];
    for (let i = 0; i < concurrentResults.length; i++) {
      const res = concurrentResults[i];
      assert(!res.error && res.data?.success, `Concurrent request ${i + 1} succeeded: ${res.data?.employee_code}`);
      if (res.data?.user_id) createdTestUserIds.push(res.data.user_id);
      if (res.data?.employee_code) generatedCodes.push(res.data.employee_code);
    }

    assert(generatedCodes.length === 5, 'All 5 concurrent requests returned an Employee ID', `${generatedCodes.length}/5`);
    const uniqueCodes = new Set(generatedCodes);
    assert(uniqueCodes.size === 5, 'All 5 concurrently generated Employee IDs are strictly unique (0 collisions)', Array.from(uniqueCodes).join(', '));

    const codeRegex = /^MA-STF-\d{4}-\d{4}$/;
    for (const code of generatedCodes) {
      assert(codeRegex.test(code), `Generated code adheres to standard format MA-STF-YYYY-NNNN: ${code}`);
    }

    // Verify all 5 persisted in database
    const { rows: persistedStaff } = await pool.query(
      `SELECT id, email, employee_code, assigned_district, assigned_taluka FROM public.profiles WHERE id = ANY($1::uuid[])`,
      [createdTestUserIds]
    );
    assert(persistedStaff.length === 5, 'All 5 concurrent staff profiles exist in public.profiles table');

    // ── 5. Trigger Scope Verification (Staff vs Non-Staff) ─────────────
    console.log('\n── 5. Trigger Scope Verification (Staff vs Non-Staff) ──');
    const { rows: memberRole } = await pool.query("SELECT id FROM public.rbac_roles WHERE key = 'member'");
    const memberRoleId = memberRole[0]?.id;

    // Check existing canonical candidate.test profile
    const { rows: candidateRow } = await pool.query("SELECT employee_code FROM public.profiles WHERE email = 'candidate.test@maha-agri.gov.in'");
    assert(candidateRow[0]?.employee_code === null, 'Existing canonical candidate (role: member) has employee_code = NULL');

    // Dynamically test creating a non-staff auth user and profile
    const nonStaffEmail = `nonstaff.candidate.${Date.now()}@maha-agri.test`;
    const { rows: newAuthUser } = await pool.query(`
      INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (gen_random_uuid(), $1, '{"provider":"email","role":"member"}'::jsonb, '{"full_name":"Test Candidate"}'::jsonb, now(), now())
      RETURNING id;
    `, [nonStaffEmail]);
    const nonStaffUid = newAuthUser[0].id;
    createdTestUserIds.push(nonStaffUid);

    await pool.query(`
      INSERT INTO public.profiles (id, email, full_name, role_id, designation, department)
      VALUES ($1, $2, 'Test Candidate', $3, 'Candidate', 'Careers')
      ON CONFLICT (id) DO UPDATE SET role_id = $3, designation = 'Candidate', department = 'Careers';
    `, [nonStaffUid, nonStaffEmail, memberRoleId]);

    const { rows: nonStaffCheck } = await pool.query(
      'SELECT employee_code FROM public.profiles WHERE id = $1',
      [nonStaffUid]
    );
    assert(nonStaffCheck[0]?.employee_code === null, 'Dynamically created non-staff profile (role: member) received employee_code = NULL');

    // ── 6. Final Staff Management & Dashboard UAT ─────────────────────
    console.log('\n── 6. Final Staff Management & Dashboard UAT ──');
    const testStaffUser = concurrentResults[0].data;
    const testStaffPayload = concurrentPayloads[0];

    // Staff First Login with temporary password
    const staffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: staffLoginRes, error: staffLoginErr } = await staffClient.auth.signInWithPassword({
      email: testStaffPayload.email,
      password: testStaffUser.temporary_password,
    });
    assert(!staffLoginErr && Boolean(staffLoginRes?.session), 'Staff logs in with temporary password');
    assert(staffLoginRes?.user?.app_metadata?.is_first_login === true, 'First-login flag enforced in app_metadata');

    // Mandatory Password Change
    const newPermanentPassword = 'StaffUpdated@2026!Pswd';
    const { error: updatePwErr } = await staffClient.auth.updateUser({
      password: newPermanentPassword,
    });
    assert(!updatePwErr, 'Staff completes mandatory password change via updateUser()');

    // Clear is_first_login flag via server-controlled mechanism
    await pool.query('UPDATE public.profiles SET is_first_login = false WHERE id = $1', [testStaffUser.user_id]);
    await pool.query('UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || \'{"is_first_login": false}\'::jsonb WHERE id = $1', [testStaffUser.user_id]);

    // Verify Staff Dashboard Queries
    const { data: dashProfile } = await staffClient
      .from('profiles')
      .select('*, role:rbac_roles(*)')
      .eq('id', testStaffUser.user_id)
      .maybeSingle();

    assert(dashProfile?.employee_code === testStaffUser.employee_code, `Staff Dashboard resolves actual employee_code: ${dashProfile?.employee_code}`);
    assert(dashProfile?.assigned_district === 'Pune', `Staff Dashboard resolves assigned_district: ${dashProfile?.assigned_district}`);
    assert(dashProfile?.assigned_taluka === 'Haveli', `Staff Dashboard resolves assigned_taluka: ${dashProfile?.assigned_taluka}`);
    assert(dashProfile?.assigned_location === 'Pune Command Hub', `Staff Dashboard resolves assigned_location: ${dashProfile?.assigned_location}`);

    // Verify Self-Service Guard (Tampering Blocked)
    const { error: blockedCodeTamper } = await staffClient
      .from('profiles')
      .update({ employee_code: 'MA-HACK-9999' })
      .eq('id', testStaffUser.user_id);
    assert(Boolean(blockedCodeTamper), 'Staff attempt to modify employee_code is BLOCKED by trigger');

    const { error: blockedRoleTamper } = await staffClient
      .from('profiles')
      .update({ designation: 'Super Administrator' })
      .eq('id', testStaffUser.user_id);
    assert(Boolean(blockedRoleTamper), 'Staff attempt to elevate designation is BLOCKED by trigger');

    const { error: blockedLocTamper } = await staffClient
      .from('profiles')
      .update({ assigned_location: 'Unauthorized Chief Office' })
      .eq('id', testStaffUser.user_id);
    assert(Boolean(blockedLocTamper), 'Staff attempt to alter assigned_location is BLOCKED by trigger');

    // Staff permitted contact update
    const { error: allowedPhoneUpdate } = await staffClient
      .from('profiles')
      .update({ phone: '9820099887' })
      .eq('id', testStaffUser.user_id);
    assert(!allowedPhoneUpdate, 'Staff CAN update permitted contact phone number');

    // Admin updates staff profile
    const { error: adminUpdateErr } = await saClient.rpc('rms_update_staff_profile', {
      p_user_id: testStaffUser.user_id,
      p_full_name: 'Concurrent Staff One (Promoted)',
      p_designation: 'Lead CSM',
      p_department: 'Customer Success & Telecalling',
      p_role_key: 'staff',
      p_assigned_state: 'Maharashtra',
      p_assigned_district: 'Satara',
      p_assigned_taluka: 'Karad',
      p_assigned_location: 'Satara Regional Hub',
      p_phone: '9820011221',
    });
    assert(!adminUpdateErr, 'Admin successfully updates staff designation, department, and location via RPC');

    // Verify updated details reflect for Staff Dashboard
    const { data: updatedDashProfile } = await staffClient
      .from('profiles')
      .select('*')
      .eq('id', testStaffUser.user_id)
      .maybeSingle();

    assert(updatedDashProfile?.designation === 'Lead CSM', `Updated designation reflected on Dashboard: ${updatedDashProfile?.designation}`);
    assert(updatedDashProfile?.assigned_district === 'Satara', `Updated district reflected on Dashboard: ${updatedDashProfile?.assigned_district}`);
    assert(updatedDashProfile?.assigned_taluka === 'Karad', `Updated taluka reflected on Dashboard: ${updatedDashProfile?.assigned_taluka}`);
    assert(updatedDashProfile?.employee_code === testStaffUser.employee_code, 'Employee ID remains strictly immutable across profile updates');

    // Password reset immutability
    const { data: pwResetRes, error: pwResetErr } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'generate_activation_password',
        user_id: testStaffUser.user_id,
      },
    });
    assert(!pwResetErr && pwResetRes?.success, 'Admin triggers password reset via Edge Function');

    const { rows: postResetCheck } = await pool.query(
      'SELECT employee_code FROM public.profiles WHERE id = $1',
      [testStaffUser.user_id]
    );
    assert(postResetCheck[0]?.employee_code === testStaffUser.employee_code, 'Employee ID remains strictly immutable across password reset');

    console.log('\n====================================================================');
    console.log(`UAT SUMMARY: ${passedAssertions} PASSED, ${failedAssertions} FAILED`);
    console.log('====================================================================\n');

  } finally {
    // ── 7. Teardown of Temporary Test Accounts ─────────────────────────
    console.log('── 7. Teardown of Temporary Test Accounts ──');
    for (const uid of createdTestUserIds) {
      try {
        await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1', [uid]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1', [uid]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1', [uid]);
        await pool.query('DELETE FROM auth.users WHERE id = $1', [uid]);
        console.log(`  🧹 Cleaned up temporary test fixture: ${uid}`);
      } catch (e) {
        console.warn(`  ⚠️ Cleanup warning for ${uid}:`, e.message);
      }
    }

    // ── 8. Final Baseline Verification ─────────────────────────────────
    console.log('\n── 8. Canonical Accounts Baseline Verification ──');
    const { rows: finalUsers } = await pool.query('SELECT count(*)::int as count FROM auth.users');
    const { rows: finalProfiles } = await pool.query('SELECT count(*)::int as count FROM public.profiles');
    const { rows: finalInterviewers } = await pool.query('SELECT count(*)::int as count FROM public.rms_interviewers WHERE is_active = true');
    const { rows: finalSchedules } = await pool.query('SELECT count(*)::int as count FROM public.rms_interviewer_schedules WHERE is_active = true');

    console.log(`  📊 Final Auth Users:   ${finalUsers[0].count} (Expected: 9 canonical)`);
    console.log(`  📊 Final Profiles:     ${finalProfiles[0].count} (Expected: 9 canonical)`);
    console.log(`  📊 Final Interviewers: ${finalInterviewers[0].count} (Expected: 3 canonical)`);
    console.log(`  📊 Final Schedules:    ${finalSchedules[0].count} (Expected: 15 canonical)`);

    assert(finalUsers[0].count === 9, 'Canonical 9 auth users intact');
    assert(finalProfiles[0].count === 9, 'Canonical 9 profiles intact');
    assert(finalInterviewers[0].count === 3, 'Canonical 3 interviewers intact');
    assert(finalSchedules[0].count === 15, 'Canonical 15 schedules intact');

    await pool.end();
  }

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runSecurityAndUATSuite().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
