/**
 * E2E Verification: Staff Management Authentication & Dedicated Staff Dashboard
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 */

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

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

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function verify() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: STAFF MANAGEMENT & STAFF DASHBOARD VERIFICATION');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log('====================================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(desc, condition) {
    if (condition) {
      console.log(`  ✅ [PASS] ${desc}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${desc}`);
      failed++;
    }
  }

  try {
    // 1. Guard against Production
    assert('Guarded against Production project reference', !dbUrl.includes(PRODUCTION_PROJECT_REF) && !supabaseUrl.includes(PRODUCTION_PROJECT_REF));

    // 2. Test Super Admin Supabase Auth Login with Abf@12345
    console.log('\n── Test 1: Super Admin Login & Active Session ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: saLogin, error: saErr } = await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: 'Abf@12345',
    });

    assert('super_admin@abhinavbharat.org signed in successfully with Abf@12345', !saErr && Boolean(saLogin?.session));
    assert('Active session has valid JWT access_token', Boolean(saLogin?.session?.access_token && saLogin.session.access_token.length > 50));
    assert('Session user matches Super Admin UUID', saLogin?.user?.id === '979396bf-4e89-49f7-8c06-1c75d1c99dea');

    // 3. Test Staff Profile for Super Admin
    console.log('\n── Test 2: Profile & RBAC Verification ──');
    const { data: saProfile, error: profErr } = await saClient
      .from('profiles')
      .select('*, role:rbac_roles(*)')
      .eq('id', saLogin?.user?.id)
      .single();

    assert('Profiles table query succeeded for Super Admin', !profErr && Boolean(saProfile));
    assert('Full name is Abhinav Founder (Super Admin)', saProfile?.full_name === 'Abhinav Founder (Super Admin)');
    assert('Role key is super_admin', saProfile?.role?.key === 'super_admin');
    assert('Account is marked active', saProfile?.is_active === true);

    // 4. Test Staff Directory Query with Authenticated Super Admin
    console.log('\n── Test 3: Staff Directory PostgREST Access ──');
    const { data: staffDir, error: dirErr } = await saClient.rpc('rms_list_staff_directory', { p_status: 'all' });
    assert('rms_list_staff_directory executed successfully', !dirErr && Array.isArray(staffDir));
    assert(`Staff directory contains active employees (Count: ${staffDir?.length})`, (staffDir?.length ?? 0) >= 6);

    // 5. Test Staff Account Profile & Role Resolution (Rasmika Patil)
    console.log('\n── Test 4: Operational Staff Profile (Rasmika Patil) ──');
    const { data: staffProf, error: staffProfErr } = await saClient
      .from('profiles')
      .select('*, role:rbac_roles(*)')
      .eq('id', '79171301-8516-4845-a048-1e479866bc58')
      .single();

    assert('Staff profile resolved with full name Rasmika Patil', !staffProfErr && staffProf?.full_name === 'Rasmika Patil');
    assert('Staff role key is staff', staffProf?.role?.key === 'staff');
    assert('Designation is Other Staff', staffProf?.designation === 'Other Staff');
    assert('Department is General Operations', staffProf?.department === 'General Operations');
    assert('Account is marked active', staffProf?.is_active === true);

    // 6. Test App Routing Code Structure
    console.log('\n── Test 5: Route Registrations in App.tsx & AuthPage.tsx ──');
    const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'project/src/App.tsx'), 'utf8');
    const authPageTsx = fs.readFileSync(path.resolve(process.cwd(), 'project/src/modules/auth/pages/AuthPage.tsx'), 'utf8');
    const staffDashTsx = fs.readFileSync(path.resolve(process.cwd(), 'project/src/pages/staff/StaffDashboard.tsx'), 'utf8');

    assert('App.tsx imports StaffDashboard', appTsx.includes("import StaffDashboard from './pages/staff/StaffDashboard';"));
    assert('App.tsx registers /staff/dashboard with StaffDashboard', appTsx.includes('<Route path="/staff/dashboard" element={<StaffDashboard />} />'));
    assert('App.tsx registers /staff alias with StaffDashboard', appTsx.includes('<Route path="/staff" element={<StaffDashboard />} />'));
    assert('AuthPage.tsx routes staff to /staff/dashboard', authPageTsx.includes("navigate('/staff/dashboard', { replace: true });"));
    assert('StaffDashboard.tsx contains My Work, My Profile, My Access, Help & Support tabs', 
      staffDashTsx.includes("'work'") && staffDashTsx.includes("'profile'") && staffDashTsx.includes("'access'") && staffDashTsx.includes("'support'")
    );

    // 7. Baseline Preservation Checks
    console.log('\n── Test 6: Staging Baseline Preservation ──');
    const { rows: uRows } = await pool.query('SELECT count(*)::int as count FROM auth.users');
    const { rows: pRows } = await pool.query('SELECT count(*)::int as count FROM public.profiles');
    const { rows: iRows } = await pool.query('SELECT count(*)::int as count FROM public.rms_interviewers WHERE is_active = true');
    const { rows: sRows } = await pool.query('SELECT count(*)::int as count FROM public.rms_interviewer_schedules WHERE is_active = true');

    assert(`auth.users count preserved (${uRows[0].count} users)`, uRows[0].count === 9);
    assert(`public.profiles count preserved (${pRows[0].count} profiles)`, pRows[0].count === 9);
    assert(`active interviewers preserved (${iRows[0].count} interviewers)`, iRows[0].count === 3);
    assert(`rms_interviewer_schedules preserved (${sRows[0].count} schedules)`, sRows[0].count === 15);

    console.log('\n====================================================================');
    console.log(`VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('====================================================================\n');

    if (failed > 0) process.exit(1);

  } finally {
    await pool.end();
  }
}

verify().catch(e => {
  console.error(e);
  process.exit(1);
});
