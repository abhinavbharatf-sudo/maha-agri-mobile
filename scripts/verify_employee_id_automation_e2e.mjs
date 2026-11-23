/**
 * MAHA-AGRI: Verification Suite for Employee ID Automation & Admin Profile Management
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 *
 * Verifies:
 * 1. Concurrency-safe sequential Employee ID generation (MA-STF-YYYY-NNNN).
 * 2. Uniqueness constraint and sequence reliability.
 * 3. Preservation of Rasmika Patil's canonical ID (MA-STF-2026-001).
 * 4. Admin profile update of designation, department, and location assignment.
 * 5. Staff Dashboard reflection of actual DB employee_code and location.
 * 6. Protection trigger enforcement: staff cannot alter employee_code, role, designation, department, location, or other profiles.
 * 7. Employee ID immutability across password reset.
 * 8. Super Admin authentication and session activation.
 * 9. Teardown of temporary test fixtures preserving canonical accounts baseline.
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
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

let testPassed = 0;
let testFailed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    testPassed++;
  } else {
    console.error(`  ❌ [FAIL] ${message}`);
    testFailed++;
  }
}

async function runSuite() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: EMPLOYEE ID AUTOMATION & PROFILE MANAGEMENT SUITE');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Supabase:   ${supabaseUrl}`);
  console.log('====================================================================\n');

  const createdUserIds = [];

  try {
    // ── 1. Production Isolation Guard ─────────────────────────────────
    console.log('── 1. Production Isolation Guard ──');
    assert(!dbUrl.includes(PRODUCTION_PROJECT_REF), 'Production DB is strictly untouched');
    assert(!supabaseUrl.includes(PRODUCTION_PROJECT_REF), 'Production Supabase URL is strictly untouched');

    // ── 2. Authenticate as Super Admin with Abf@12345 ──────────────────
    console.log('\n── 2. Super Admin Authentication (Abhinav Founder) ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: saAuth, error: saErr } = await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: 'Abf@12345',
    });
    assert(!saErr && Boolean(saAuth?.session), 'Super Admin signs in successfully with Abf@12345');
    assert(Boolean(saAuth?.session?.access_token), 'Super Admin JWT session access token obtained');
    const saToken = saAuth.session.access_token;

    // ── 3. Canonical Baseline Check (Rasmika Patil) ───────────────────
    console.log('\n── 3. Verify Rasmika Patil Canonical Record Preservation ──');
    const { rows: patilRows } = await pool.query(
      `SELECT id, email, full_name, employee_code, designation, department, is_active, assigned_location, assigned_district, assigned_taluka
       FROM public.profiles
       WHERE email = 'patil@gmail.com'`
    );
    assert(patilRows.length === 1, 'Rasmika Patil profile found');
    assert(patilRows[0]?.employee_code === 'MA-STF-2026-001', `Rasmika Patil ID is strictly preserved: ${patilRows[0]?.employee_code}`);

    // ── 4. Edge Function: Consecutively Create 2 Staff Users ───────────
    console.log('\n── 4. Consecutively Provision 2 Staff Users via Edge Function ──');
    const email1 = `test.staff.seq1.${Date.now()}@maha-agri.test`;
    const email2 = `test.staff.seq2.${Date.now() + 1}@maha-agri.test`;

    const { data: res1, error: err1 } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: email1,
        full_name: 'Sequential Staff One',
        designation: 'CSM',
        department: 'Customer Success & Telecalling',
        role_key: 'staff',
        phone: '9820011221',
        assigned_district: 'Pune',
        assigned_taluka: 'Haveli',
        assigned_location: 'Pune Regional Command Hub',
      },
    });

    assert(!err1 && res1?.success, `Staff 1 created successfully via Edge Function: ${res1?.employee_code}`);
    if (res1?.user_id) createdUserIds.push(res1.user_id);

    const { data: res2, error: err2 } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: email2,
        full_name: 'Sequential Staff Two',
        designation: 'Telecaller',
        department: 'Customer Success & Telecalling',
        role_key: 'staff',
        phone: '9820011222',
        assigned_district: 'Nashik',
        assigned_taluka: 'Nashik',
        assigned_location: 'Nashik District Center',
      },
    });

    assert(!err2 && res2?.success, `Staff 2 created successfully via Edge Function: ${res2?.employee_code}`);
    if (res2?.user_id) createdUserIds.push(res2.user_id);

    // Verify format and consecutive numbering
    const codeFormatRegex = /^MA-STF-\d{4}-\d{4}$/;
    assert(codeFormatRegex.test(res1?.employee_code), `Staff 1 matches MA-STF-YYYY-NNNN format: ${res1?.employee_code}`);
    assert(codeFormatRegex.test(res2?.employee_code), `Staff 2 matches MA-STF-YYYY-NNNN format: ${res2?.employee_code}`);

    const num1 = parseInt(res1?.employee_code.split('-')[3], 10);
    const num2 = parseInt(res2?.employee_code.split('-')[3], 10);
    assert(num2 === num1 + 1, `Sequential numbering verified: ${res1?.employee_code} followed by ${res2?.employee_code}`);

    // Verify fields stored in DB
    const { rows: dbStaff1 } = await pool.query(
      `SELECT employee_code, phone, assigned_district, assigned_taluka, assigned_location
       FROM public.profiles WHERE id = $1`,
      [res1.user_id]
    );
    assert(dbStaff1[0]?.assigned_district === 'Pune', 'Assigned district persisted: Pune');
    assert(dbStaff1[0]?.assigned_taluka === 'Haveli', 'Assigned taluka persisted: Haveli');
    assert(dbStaff1[0]?.assigned_location === 'Pune Regional Command Hub', 'Assigned location persisted');
    assert(dbStaff1[0]?.phone === '9820011221', 'Phone persisted: 9820011221');

    // ── 5. Admin Profile Management: Update Staff Information ─────────
    console.log('\n── 5. Admin Profile Management (Update Designation, Department, Location) ──');
    const { error: rpcUpdateErr } = await saClient.rpc('rms_update_staff_profile', {
      p_user_id: res1.user_id,
      p_full_name: 'Sequential Staff One Updated',
      p_designation: 'Senior CSM',
      p_department: 'Customer Success & Telecalling',
      p_role_key: 'staff',
      p_phone: '9820099887',
      p_assigned_state: 'Maharashtra',
      p_assigned_district: 'Satara',
      p_assigned_taluka: 'Karad',
      p_assigned_location: 'Karad Extension Center',
    });

    assert(!rpcUpdateErr, 'Admin updated staff profile via rms_update_staff_profile RPC');

    const { rows: updatedRows } = await pool.query(
      `SELECT full_name, designation, phone, assigned_district, assigned_taluka, assigned_location, employee_code
       FROM public.profiles WHERE id = $1`,
      [res1.user_id]
    );
    assert(updatedRows[0]?.full_name === 'Sequential Staff One Updated', 'Full name updated');
    assert(updatedRows[0]?.designation === 'Senior CSM', 'Designation updated to Senior CSM');
    assert(updatedRows[0]?.assigned_district === 'Satara', 'District updated to Satara');
    assert(updatedRows[0]?.assigned_taluka === 'Karad', 'Taluka updated to Karad');
    assert(updatedRows[0]?.employee_code === res1.employee_code, 'Employee ID remains strictly unchanged after update');

    // ── 6. Employee Self-Service Security Enforcement (Triggers/RLS) ──
    console.log('\n── 6. Employee Self-Service Security (Trigger Protection) ──');
    // First login as the new staff user
    const staffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: staffAuth, error: staffAuthErr } = await staffClient.auth.signInWithPassword({
      email: email1,
      password: res1.temporary_password,
    });
    assert(!staffAuthErr && Boolean(staffAuth?.session), 'Staff user logs in with temporary password');

    // Staff attempts to tamper with their own employee_code
    const { error: tamperCodeErr } = await staffClient
      .from('profiles')
      .update({ employee_code: 'MA-HACK-0001' })
      .eq('id', res1.user_id);
    assert(Boolean(tamperCodeErr), 'Trigger BLOCKED non-admin attempt to modify employee_code');

    // Staff attempts to alter their own role_id
    const { error: tamperRoleErr } = await staffClient
      .from('profiles')
      .update({ designation: 'Super Administrator' })
      .eq('id', res1.user_id);
    assert(Boolean(tamperRoleErr), 'Trigger BLOCKED non-admin attempt to elevate designation');

    // Staff attempts to alter their assigned location
    const { error: tamperLocErr } = await staffClient
      .from('profiles')
      .update({ assigned_location: 'Headquarters Chief Office' })
      .eq('id', res1.user_id);
    assert(Boolean(tamperLocErr), 'Trigger BLOCKED non-admin attempt to alter assigned_location');

    // Staff attempts to modify another employee's record
    const { error: tamperOtherErr } = await staffClient
      .from('profiles')
      .update({ full_name: 'Hacked Name' })
      .eq('id', res2.user_id)
      .select();
    const { rows: verifyRes2 } = await pool.query('SELECT full_name FROM public.profiles WHERE id = $1', [res2.user_id]);
    assert(Boolean(tamperOtherErr) || verifyRes2[0]?.full_name !== 'Hacked Name', "Trigger/RLS BLOCKED staff attempt to modify another employee's record");

    // Staff CAN update permitted personal field: phone
    const { error: allowedPhoneErr } = await staffClient
      .from('profiles')
      .update({ phone: '9820055443' })
      .eq('id', res1.user_id);
    assert(!allowedPhoneErr, 'Staff CAN update their own contact phone number');

    // ── 7. Password Reset & ID Immutability ────────────────────────────
    console.log('\n── 7. Password Reset & ID Immutability ──');
    const { data: resetRes, error: resetErr } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'generate_activation_password',
        user_id: res1.user_id,
        temporary_password: 'ResetTemp@2026!Test',
      },
    });
    assert(!resetErr && resetRes?.success, 'Admin reset staff password via Edge Function');

    const { rows: postResetRows } = await pool.query(
      `SELECT employee_code FROM public.profiles WHERE id = $1`,
      [res1.user_id]
    );
    assert(postResetRows[0]?.employee_code === res1.employee_code, 'Employee ID is strictly immutable across password reset');

    // ── 8. Staff Directory RPC Returns Location & Employee Code ───────
    console.log('\n── 8. Staff Directory RPC Integration ──');
    const { data: dirData, error: dirErr } = await saClient.rpc('rms_list_staff_directory');
    assert(!dirErr && Array.isArray(dirData), 'Staff directory RPC executed successfully');
    const foundStaff1 = dirData.find(s => s.id === res1.user_id);
    assert(Boolean(foundStaff1), 'Created staff member returned in directory');
    assert(foundStaff1?.employee_code === res1.employee_code, `Directory returns employee_code: ${foundStaff1?.employee_code}`);
    assert(foundStaff1?.assigned_district === 'Satara', `Directory returns updated assigned_district: ${foundStaff1?.assigned_district}`);
    assert(foundStaff1?.assigned_location === 'Karad Extension Center', `Directory returns assigned_location`);

    console.log('\n====================================================================');
    console.log(`TEST RESULTS: ${testPassed} PASSED, ${testFailed} FAILED`);
    console.log('====================================================================\n');

  } finally {
    // ── 9. Clean Teardown ─────────────────────────────────────────────
    console.log('── 9. Teardown of Temporary Test Fixtures ──');
    for (const uid of createdUserIds) {
      try {
        await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1', [uid]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1', [uid]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1', [uid]);
        await pool.query('DELETE FROM auth.users WHERE id = $1', [uid]);
        console.log(`  🧹 Cleaned up test user: ${uid}`);
      } catch (e) {
        console.warn(`  ⚠️ Cleanup warning for ${uid}:`, e.message);
      }
    }

    // ── 10. Final Baseline Verification ───────────────────────────────
    console.log('\n── 10. Canonical Accounts Baseline Verification ──');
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

  if (testFailed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
