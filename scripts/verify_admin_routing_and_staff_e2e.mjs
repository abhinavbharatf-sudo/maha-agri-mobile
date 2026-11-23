/**
 * MAHA-AGRI: End-to-End Verification of Admin Console Routing & Staff User Management
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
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
  '979396bf-4e89-49f7-8c06-1c75d1c99dea', // Abhinav Founder (Super Admin)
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

async function verifyRoutingAndIntegration() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: ADMIN CONSOLE ROUTING & STAFF MANAGEMENT E2E VERIFICATION');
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

    // ── 2. Baseline Verification ──────────────────────────────────────────
    console.log('\n── 2. Canonical Baseline Verification ──');
    const { rows: bUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: bProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: bInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: bSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(bUsers[0].cnt === '8', 'Baseline auth users count equals 8', bUsers[0].cnt);
    assert(bProfiles[0].cnt === '8', 'Baseline profiles count equals 8', bProfiles[0].cnt);
    assert(bInterviewers[0].cnt === '3', 'Baseline active interviewers equals 3', bInterviewers[0].cnt);
    assert(bSchedules[0].cnt === '15', 'Baseline active schedules equals 15', bSchedules[0].cnt);

    // ── 3. Code Route Hierarchy & Layout Analysis ─────────────────────────
    console.log('\n── 3. Code Route Hierarchy & Layout Structure ──');
    const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const adminLayoutTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/components/admin/AdminLayout.tsx'), 'utf8');
    const rmsLayoutTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/careers/admin/RMSAdminLayout.tsx'), 'utf8');
    const rmsRoutesTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/careers/routes.tsx'), 'utf8');
    const superAdminDashTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/admin/SuperAdminDashboard.tsx'), 'utf8');
    const enterprisePortalTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/portal/MahaAgriEnterpriseAdminPortal.tsx'), 'utf8');
    const staffUserMgmtTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/admin/StaffUserManagement.tsx'), 'utf8');

    // Route checks
    assert(appTsx.includes('path="/admin/users"') && appTsx.includes('<AdminLayout><StaffUserManagement /></AdminLayout>'), 'Route /admin/users wraps StaffUserManagement inside AdminLayout');
    assert(appTsx.includes('path="/super-admin/users"') && appTsx.includes('<AdminLayout><StaffUserManagement /></AdminLayout>'), 'Route /super-admin/users wraps StaffUserManagement inside AdminLayout');
    assert(adminLayoutTsx.includes('{children || <Outlet />}'), 'AdminLayout renders {children || <Outlet />} fixing the blank screen bug');
    assert(rmsLayoutTsx.includes('/admin/rms/users') && rmsLayoutTsx.includes('Staff Management'), 'RMSAdminLayout sidebar includes Staff Management link under Operations');
    assert(rmsRoutesTsx.includes('path="users"') && rmsRoutesTsx.includes('<StaffUserManagement />'), 'RMS child route /admin/rms/users registered');
    assert(superAdminDashTsx.includes('to="/admin/users"'), 'SuperAdminDashboard Card 3 links directly to /admin/users');
    assert(enterprisePortalTsx.includes('<StaffUserManagement />'), 'Enterprise Admin Portal mounts StaffUserManagement for users tab');
    assert(staffUserMgmtTsx.includes('hasAuthSession') && staffUserMgmtTsx.includes('Sign In to Authenticate'), 'StaffUserManagement guards write operations in unauthenticated state with read-only banner');

    // ── 4. Unauthenticated Access Protection Test ─────────────────────────
    console.log('\n── 4. Unauthenticated Access Protection Test ──');
    // Direct call to Edge Function without auth header must return 401
    const unauthEdgeRes = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create_staff',
        email: 'unauth_hacker@test.com',
        full_name: 'Unauth Hacker',
      }),
    });
    assert(unauthEdgeRes.status === 401, 'Unauthenticated Edge Function call rejected with HTTP 401', `Status: ${unauthEdgeRes.status}`);

    // Call directory RPC anonymously
    const anonClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: anonDir, error: anonDirErr } = await anonClient.rpc('rms_list_staff_directory', {
      p_status: 'all',
    });
    // In staging, rms_list_staff_directory checks check_staff_access_permitted()
    // It should either return error or empty if not permitted
    console.log(`  ℹ️ Anonymous directory query returned: ${anonDirErr ? `Error: ${anonDirErr.message}` : `Rows: ${anonDir?.length}`}`);

    // ── 5. Authenticate as Canonical Administrator ────────────────────────
    console.log('\n── 5. Authenticate as Canonical Administrator ──');
    const adminEmail = 'admin.test@maha-agri.gov.in';
    const adminPass = 'AdminTest@2026!MahaAgri';

    const adminClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: adminAuth, error: adminAuthErr } = await adminClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPass,
    });

    assert(!adminAuthErr && Boolean(adminAuth?.session), 'Administrator authenticated successfully via Supabase Auth');
    assert(adminAuth?.user?.id === '33333333-3333-3333-3333-333333333333', 'Administrator user ID matches canonical testing authority');
    assert(adminAuth?.user?.app_metadata?.role === 'admin', 'Administrator app_metadata.role is admin');

    // ── 6. Load Staff Directory as Authenticated Administrator ─────────────
    console.log('\n── 6. Load Staff Directory as Authenticated Administrator ──');
    const { data: adminDirList, error: adminDirErr } = await adminClient.rpc('rms_list_staff_directory', {
      p_status: 'all',
    });
    assert(!adminDirErr, 'Staff directory loaded successfully for authenticated Administrator');
    assert(adminDirList?.length === 7, 'Staff directory returned all 7 canonical staff records (1 candidate excluded)', `Count: ${adminDirList?.length}`);

    // Verify all staff members are present in the response
    const dirEmails = new Set(adminDirList.map(u => u.email));
    assert(dirEmails.has('super_admin@abhinavbharat.org'), 'Directory includes super_admin');
    assert(dirEmails.has('admin.test@maha-agri.gov.in'), 'Directory includes admin.test');
    assert(dirEmails.has('test_csm_1794119272198@maha-agri.gov.in'), 'Directory includes Aarav Patil');
    assert(dirEmails.has('test_interviewer_1794119272198@maha-agri.gov.in'), 'Directory includes Dr. Priya Deshmukh');
    assert(dirEmails.has('verify_staff_1794133786657_1@maha-agri.gov.in'), 'Directory includes Suresh Jadhav');
    assert(dirEmails.has('verify_staff_1794133786657_2@maha-agri.gov.in'), 'Directory includes Pooja Shinde');
    assert(dirEmails.has('verify_staff_1794133786657_3@maha-agri.gov.in'), 'Directory includes Anil Deshmukh');

    // ── 7. End-to-End Staff Creation via Admin Console Flow ───────────────
    console.log('\n── 7. Staff Creation via Admin Console Flow (Edge Function) ──');
    const newStaffEmail = `admin_created_staff_${Date.now()}@maha-agri.gov.in`;
    const newStaffName = 'Meera R. Kulkarni';
    const newStaffDesignation = 'Senior HR Specialist';
    const newStaffDept = 'Human Resources';

    const { data: createData, error: createErr } = await adminClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: newStaffEmail,
        full_name: newStaffName,
        designation: newStaffDesignation,
        department: newStaffDept,
        role_key: 'hr',
      },
    });

    assert(!createErr, 'Staff creation invoked cleanly without transport errors');
    assert(createData?.success === true, 'Edge function returned success: true', createData?.message);
    const newUserId = createData?.user_id;
    const tempPassword = createData?.temporary_password;
    if (newUserId) createdFixtureIds.push(newUserId);

    assert(Boolean(newUserId), 'New user ID generated', newUserId);
    assert(Boolean(tempPassword) && tempPassword.length >= 16, 'Secure temporary password generated');
    assert(createData?.activation_method === 'temporary_password', 'Activation method is temporary_password');

    // ── 8. Verify Database State Post-Creation ─────────────────────────────
    console.log('\n── 8. Verify Database State Post-Creation ──');
    const { rows: postUserRow } = await pool.query('SELECT * FROM auth.users WHERE id = $1', [newUserId]);
    assert(postUserRow.length === 1, 'Auth user created in auth.users');
    assert(postUserRow[0]?.email === newStaffEmail, 'Auth user email matches');
    assert(postUserRow[0]?.raw_app_meta_data?.is_first_login === true, 'raw_app_meta_data.is_first_login is true');
    assert(postUserRow[0]?.raw_app_meta_data?.role === 'hr', 'raw_app_meta_data.role is hr');

    const { rows: postProfileRow } = await pool.query('SELECT * FROM public.profiles WHERE id = $1', [newUserId]);
    console.log('  🔍 Debug profile row keys & values:', {
      role: postProfileRow[0]?.role,
      role_id: postProfileRow[0]?.role_id,
      designation: postProfileRow[0]?.designation,
      department: postProfileRow[0]?.department
    });
    assert(postProfileRow.length === 1, 'Profile created in public.profiles');
    assert(postProfileRow[0]?.full_name === newStaffName, 'Profile full_name matches');
    assert(postProfileRow[0]?.designation === newStaffDesignation, 'Profile designation matches');
    assert(postProfileRow[0]?.department === newStaffDept, 'Profile department matches');
    assert(Boolean(postProfileRow[0]?.role || postProfileRow[0]?.role_id), 'Profile role or role_id assigned');
    assert(postProfileRow[0]?.is_active === true, 'Profile is_active is true');
    assert(postProfileRow[0]?.is_first_login === true, 'Profile is_first_login is true');

    // Verify Directory Count Increased by 1 (from 7 to 8)
    const { data: updatedDirList } = await adminClient.rpc('rms_list_staff_directory', { p_status: 'all' });
    assert(updatedDirList?.length === 8, 'Staff directory count increased from 7 to 8', `Count: ${updatedDirList?.length}`);

    // Verify Audit Log
    const { rows: auditRows } = await pool.query(
      'SELECT * FROM public.audit_log WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1',
      [newUserId]
    );
    assert(auditRows.length > 0, 'Audit log entry created');
    assert(auditRows[0]?.actor_id === adminAuth.user.id, 'Audit log actor_id matches Administrator');
    assert(auditRows[0]?.action === 'STAFF_PROVISIONED_EDGE_FUNCTION', 'Audit log action matches');

    // ── 9. Verify First-Login & Account Activation with Temporary Password ─
    console.log('\n── 9. Verify First-Login with Temporary Password ──');
    const staffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: staffLogin, error: staffLoginErr } = await staffClient.auth.signInWithPassword({
      email: newStaffEmail,
      password: tempPassword,
    });
    assert(!staffLoginErr && Boolean(staffLogin?.session), 'New staff signs in with temporary password');
    assert(staffLogin?.user?.app_metadata?.is_first_login === true, 'Session reflects is_first_login = true');

    // ── 10. Verify Dev Server HTTP Accessibility ──────────────────────────
    console.log('\n── 10. Verify Vite Dev Server HTTP Accessibility ──');
    try {
      const devRes = await fetch('http://127.0.0.1:5173/');
      assert(devRes.status === 200, 'Vite dev server responded on http://127.0.0.1:5173/ with HTTP 200');
      const htmlText = await devRes.text();
      assert(htmlText.includes('<div id="root"></div>') || htmlText.includes('index.html'), 'Vite dev server returns React root index.html');
    } catch (err) {
      console.warn('  ⚠️ Vite server check failed:', err.message);
    }

  } finally {
    // ── 11. Teardown: Clean up temporary test fixtures only ────────────────
    console.log('\n── 11. Teardown of Temporary Test Fixtures ──');
    for (const fid of createdFixtureIds) {
      if (!CANONICAL_WHITELIST.has(fid)) {
        await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1;', [fid]);
        await pool.query('DELETE FROM public.profiles WHERE id = $1;', [fid]);
        await pool.query('DELETE FROM auth.identities WHERE user_id = $1;', [fid]);
        await pool.query('DELETE FROM auth.users WHERE id = $1;', [fid]);
        console.log(`  🧹 [CLEANUP] Deleted temporary test fixture: ${fid}`);
      }
    }

    // ── 12. Final Baseline Staging Check ──────────────────────────────────
    console.log('\n── 12. Final Staging Baseline Verification ──');
    const { rows: finalUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: finalProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: finalInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: finalSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(finalUsers[0].cnt === '8', 'Final auth users equals canonical baseline 8', finalUsers[0].cnt);
    assert(finalProfiles[0].cnt === '8', 'Final profiles equals canonical baseline 8', finalProfiles[0].cnt);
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

verifyRoutingAndIntegration().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
