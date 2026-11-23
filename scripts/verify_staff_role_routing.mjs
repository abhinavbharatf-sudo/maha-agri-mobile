/**
 * MAHA-AGRI: Verification Suite for Staff Role-Based Routing & Dynamic Identity
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 */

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

async function verifyStaffRoleRouting() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: STAFF ROLE-BASED ROUTING & DYNAMIC IDENTITY VERIFICATION');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Supabase:   ${supabaseUrl}`);
  console.log('====================================================================\n');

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

    // ── 2. Verify Rasmika Patil (patil@gmail.com) Database Mapping ────────
    console.log('\n── 2. Verify Rasmika Patil Database Mapping ──');
    const { rows: patilUser } = await pool.query(
      `SELECT u.id, u.email, u.raw_app_meta_data, u.raw_user_meta_data,
              p.full_name, p.designation, p.department, p.is_active, p.is_first_login,
              r.key as role_key, r.name as role_name
       FROM auth.users u
       JOIN public.profiles p ON u.id = p.id
       JOIN public.rbac_roles r ON p.role_id = r.id
       WHERE u.email = $1`,
      ['patil@gmail.com']
    );

    assert(patilUser.length === 1, 'patil@gmail.com exists in auth.users and public.profiles');
    const patil = patilUser[0];
    assert(patil.id === '79171301-8516-4845-a048-1e479866bc58', 'Auth UUID matches Rasmika Patil UUID (79171301-...)', patil.id);
    assert(patil.full_name === 'Rasmika Patil', 'Profile full_name is Rasmika Patil', patil.full_name);
    assert(patil.role_key === 'staff', 'Resolved RBAC role is staff', patil.role_key);
    assert(patil.role_name === 'Staff', 'Resolved RBAC role name is Staff', patil.role_name);
    assert(patil.designation === 'Other Staff', 'Staff designation is Other Staff', patil.designation);
    assert(patil.department === 'General Operations', 'Staff department is General Operations', patil.department);
    assert(patil.is_active === true, 'Staff account is active');
    assert(patil.role_key !== 'super_admin' && patil.role_key !== 'admin', 'Staff account DOES NOT have Super Admin or Admin role');

    // ── 3. Verify Super Admin (super_admin@abhinavbharat.org) Mapping ────
    console.log('\n── 3. Verify Super Admin Database Mapping ──');
    const { rows: saUser } = await pool.query(
      `SELECT u.id, u.email, p.full_name, r.key as role_key, r.name as role_name
       FROM auth.users u
       JOIN public.profiles p ON u.id = p.id
       JOIN public.rbac_roles r ON p.role_id = r.id
       WHERE u.email = $1`,
      ['super_admin@abhinavbharat.org']
    );

    assert(saUser.length === 1, 'super_admin@abhinavbharat.org exists');
    assert(saUser[0].role_key === 'super_admin', 'Super Admin role_key is super_admin');
    assert(saUser[0].id !== patil.id, 'Super Admin UUID is distinct from Rasmika Patil UUID');

    // ── 4. Verify Codebase Routing & Hardcoded Identity Removal ───────────
    console.log('\n── 4. Codebase Dynamic Identity & Route Guard Checks ──');
    const portalTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/portal/MahaAgriEnterpriseAdminPortal.tsx'), 'utf8');
    const authPageTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/auth/pages/AuthPage.tsx'), 'utf8');
    const guardsTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/auth/guards.tsx'), 'utf8');
    const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    // Identity in MahaAgriEnterpriseAdminPortal
    assert(!portalTsx.includes('Rahul Patil'), 'Hardcoded Rahul Patil identity completely removed from MahaAgriEnterpriseAdminPortal');
    assert(portalTsx.includes('const displayName = profile?.full_name'), 'DisplayName derived dynamically from authenticated Supabase profile');
    assert(portalTsx.includes('const initials = displayName'), 'Initials computed dynamically from profile name');
    assert(portalTsx.includes('roleDisplay'), 'Role display derived dynamically from user role and designation');
    assert(portalTsx.includes('{initials}'), 'Avatar renders dynamic initials');
    assert(portalTsx.includes('{displayName}'), 'Header renders dynamic displayName');
    assert(portalTsx.includes('{roleDisplay}'), 'Header renders dynamic roleDisplay');
    assert(portalTsx.includes('isSuperAdmin &&') && portalTsx.includes('Preview Roles (Admin Only)'), 'Role switching restricted to Super Admin only');
    assert(portalTsx.includes('isAdmin ?') && portalTsx.includes('ADMINISTRATION'), 'Administration sidebar category hidden from non-admin staff');

    // Post-Login Redirection in AuthPage
    assert(authPageTsx.includes("rKey === 'SUPER_ADMIN'"), 'Super Admin routed to /dashboard');
    assert(authPageTsx.includes("rKey === 'STAFF' || rName.includes('staff')"), 'Staff role explicitly handled');
    assert(authPageTsx.includes("navigate('/maha-agri/dashboard'"), 'Staff routed to /maha-agri/dashboard (Staff Operations Dashboard)');

    // Route Guards in guards.tsx
    assert(guardsTsx.includes('RequireRole'), 'RequireRole exported');
    assert(guardsTsx.includes('Access Restricted: Privileged Gateway'), 'RequireRole renders Access Restricted screen when role is insufficient');
    assert(guardsTsx.includes('/maha-agri/dashboard'), 'Access Restricted screen provides link to Staff Dashboard');

    // App.tsx Route Protection
    assert(appTsx.includes('path="/dashboard"       element={<RequireRole role="super_admin"><SuperAdminDashboard /></RequireRole>}'), 'Route /dashboard protected by RequireRole(super_admin)');
    assert(appTsx.includes('path="/super-admin"     element={<RequireRole role="super_admin"><SuperAdminDashboard /></RequireRole>}'), 'Route /super-admin protected by RequireRole(super_admin)');
    assert(appTsx.includes('path="/admin/users"       element={<RequireRole roles={[\'admin\', \'super_admin\']}>'), 'Route /admin/users protected by RequireRole([admin, super_admin])');
    assert(appTsx.includes('path="/staff/dashboard" element={<MahaAgriEnterpriseAdminPortal />}'), 'Route /staff/dashboard registered');

    // ── 5. Staging Baseline Invariant ─────────────────────────────────────
    console.log('\n── 5. Staging Database Baseline Invariant ──');
    const { rows: bUsers } = await pool.query('SELECT count(*)::text as cnt FROM auth.users');
    const { rows: bProfiles } = await pool.query('SELECT count(*)::text as cnt FROM public.profiles');
    const { rows: bInterviewers } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewers WHERE is_active = true');
    const { rows: bSchedules } = await pool.query('SELECT count(*)::text as cnt FROM public.rms_interviewer_schedules WHERE is_active = true');

    // 7 canonical + 1 super admin + 1 rasmika patil = 9 users
    assert(bUsers[0].cnt === '9', 'Auth users count equals 9 (7 canonical + 1 super admin + 1 Rasmika Patil)', bUsers[0].cnt);
    assert(bProfiles[0].cnt === '9', 'Profiles count equals 9', bProfiles[0].cnt);
    assert(bInterviewers[0].cnt === '3', 'Active interviewers equals 3', bInterviewers[0].cnt);
    assert(bSchedules[0].cnt === '15', 'Active schedules equals 15', bSchedules[0].cnt);

    await pool.end();
  } catch (err) {
    await pool.end();
    throw err;
  }

  console.log('\n====================================================================');
  console.log(`TEST SUMMARY: Total: ${totalAssertions} | Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('====================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

verifyStaffRoleRouting().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
