/**
 * Targeted UAT Review Verification for Staff Dashboard Corrections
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
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF) || dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function verifyUatCorrections() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: STAFF DASHBOARD UAT CORRECTIONS VERIFICATION');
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
    // Guard against Production
    assert('Guarded against Production reference', !dbUrl.includes(PRODUCTION_PROJECT_REF) && !supabaseUrl.includes(PRODUCTION_PROJECT_REF));

    // 1. Audit Log RLS & Access Control
    console.log('\n── Test 1: Security Audit Log Access Control (RBAC & RLS) ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: 'Abf@12345',
    });

    const { data: saAudit, error: saAuditErr } = await saClient.from('audit_log').select('id, action').limit(5);
    assert('Super Admin CAN query public.audit_log', !saAuditErr && Array.isArray(saAudit) && saAudit.length > 0);

    const staffClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    await staffClient.auth.signInWithPassword({
      email: 'patil@gmail.com',
      password: 'Patil@2026!ActiveStaff',
    });

    const { data: staffAudit, error: staffAuditErr } = await staffClient.from('audit_log').select('id, action').limit(5);
    // Under PostgREST RLS, non-admin queries on audit_log should return 0 rows
    assert('Ordinary staff querying audit_log returns empty results (RLS blocked)', (staffAudit?.length === 0) || Boolean(staffAuditErr));

    // Verify UI has no "Security Audit Log" link
    const dashCode = fs.readFileSync(path.resolve(process.cwd(), 'project/src/pages/staff/StaffDashboard.tsx'), 'utf8');
    assert('Dashboard has no "Security Audit Log" label or link', !dashCode.includes('Security Audit Log'));
    assert('Dashboard contains "Activity Summary" instead', dashCode.includes('Activity Summary'));

    // 2. Employee ID comes from database
    console.log('\n── Test 2: Employee ID from Database Record ──');
    const { rows: patilRows } = await pool.query("SELECT employee_code, assigned_location FROM public.profiles WHERE email = 'patil@gmail.com'");
    assert('Rasmika Patil profile has employee_code column', 'employee_code' in patilRows[0]);
    assert(`Rasmika Patil employee_code is stored as MA-STF-2026-001 (Found: ${patilRows[0].employee_code})`, patilRows[0].employee_code === 'MA-STF-2026-001');
    assert('Dashboard reads profile?.employee_code directly', dashCode.includes("const displayEmployeeCode = profile?.employee_code?.trim() || 'Not Assigned';"));

    // 3. Assigned location badge: "Not Assigned" when null
    console.log('\n── Test 3: Assigned Location Badge ──');
    assert('Rasmika Patil has no assigned location in database (NULL)', patilRows[0].assigned_location === null);
    assert('Dashboard reads profile?.assigned_location directly', dashCode.includes("const displayLocation = profile?.assigned_location?.trim() || 'Not Assigned';"));
    assert('Dashboard has removed fabricated "Maharashtra State Operations"', !dashCode.includes('Maharashtra State Operations'));

    // 4. My Profile, My Access, and Help & Support tabs
    console.log('\n── Test 4: Tabs & Authenticated Employee Data ──');
    assert('My Work tab registered', dashCode.includes("activeTab === 'work'"));
    assert('My Profile tab registered', dashCode.includes("activeTab === 'profile'"));
    assert('My Access tab registered', dashCode.includes("activeTab === 'access'"));
    assert('Help & Support tab registered', dashCode.includes("activeTab === 'support'"));
    assert('Helpdesk email info@abhinavbharatfoundation.org is present', dashCode.includes('info@abhinavbharatfoundation.org'));

    // 5. Zero administrative or Super Admin leak
    console.log('\n── Test 5: No Administrative / Super Admin Leaks ──');
    assert('No Super Admin email leaked in StaffDashboard', !dashCode.includes('super_admin@abhinavbharat.org'));
    assert('No Abhinav Founder leaked in StaffDashboard', !dashCode.includes('Abhinav Founder'));
    assert('No Rahul Patil leaked in StaffDashboard', !dashCode.includes('Rahul Patil'));

    // 6. Staging baseline preservation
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

verifyUatCorrections().catch(e => {
  console.error(e);
  process.exit(1);
});
