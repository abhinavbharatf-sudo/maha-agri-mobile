import pg from 'pg';
import crypto from 'crypto';
import {
  loadDatabaseUrl,
  validateDatabaseUrl,
  STAGING_PROJECT_REF,
  PRODUCTION_PROJECT_REF
} from './deploy_batch1.mjs';

const { Client } = pg;

let passed = 0;
let failed = 0;

function assert(condition, testName, details = '') {
  if (condition) {
    passed++;
    console.log(`  ✅ [PASS] ${testName} ${details ? '(' + details + ')' : ''}`);
  } else {
    failed++;
    console.error(`  ❌ [FAIL] ${testName} ${details ? '(' + details + ')' : ''}`);
  }
}

const dbUrl = loadDatabaseUrl();
if (!dbUrl) {
  console.error('CRITICAL ABORT: DATABASE_URL could not be located.');
  process.exit(1);
}

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`VALIDATION FAILED: ${validation.error}`);
  process.exit(1);
}

console.log('====================================================================');
console.log('MAHA-AGRI: Staff Directory RPC Fix Verification Suite');
console.log(`Target:      MAHA-AGRI-STAGING (${STAGING_PROJECT_REF})`);
console.log('====================================================================\n');

const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

let staff1Id = null;
let staff2Id = null;
let staff3Id = null;

try {
  // Setup Admin Actor for RPC authorization
  const { rows: roles } = await client.query('SELECT id, key FROM public.rbac_roles;');
  const roleMap = Object.fromEntries(roles.map(r => [r.key, r.id]));
  const adminRoleId = roleMap['admin'] || roleMap['super_admin'];
  const testAdminId = '33333333-3333-3333-3333-333333333333';

  await client.query(`
    INSERT INTO auth.users (id, email, aud, role) VALUES ($1, 'admin.test@maha-agri.gov.in', 'authenticated', 'authenticated')
    ON CONFLICT (id) DO NOTHING;
  `, [testAdminId]);

  await client.query(`
    INSERT INTO public.profiles (id, email, full_name, role_id, is_active, designation, department)
    VALUES ($1, 'admin.test@maha-agri.gov.in', 'Admin Testing Authority', $2, true, 'Admin', 'Administration')
    ON CONFLICT (id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = true, designation = 'Admin';
  `, [testAdminId, adminRoleId]);

  const timestamp = Date.now();
  const testEmail1 = `verify_staff_${timestamp}_1@maha-agri.gov.in`;
  const testEmail2 = `verify_staff_${timestamp}_2@maha-agri.gov.in`;
  const testEmail3 = `verify_staff_${timestamp}_3@maha-agri.gov.in`;

  console.log('── Step 1: Create Test Staff Members with Distinct Designations & Departments ──');
  const staff1 = await client.query(`
    SELECT public.rms_create_or_invite_staff(
      $1::text, 'Suresh Jadhav - CSM', 'CSM', 'Customer Support', 'staff'
    ) as res;
  `, [testEmail1]);
  staff1Id = staff1.rows[0]?.res?.user_id;
  assert(staff1.rows[0]?.res?.success === true, 'Create Staff 1 (CSM, Customer Support)', staff1Id);

  const staff2 = await client.query(`
    SELECT public.rms_create_or_invite_staff(
      $1::text, 'Pooja Shinde - HR', 'HR', 'Human Resources', 'staff'
    ) as res;
  `, [testEmail2]);
  staff2Id = staff2.rows[0]?.res?.user_id;
  assert(staff2.rows[0]?.res?.success === true, 'Create Staff 2 (HR, Human Resources)', staff2Id);

  const staff3 = await client.query(`
    SELECT public.rms_create_or_invite_staff(
      $1::text, 'Anil Deshmukh - Telecaller', 'Telecaller', 'Agriculture Operations', 'staff'
    ) as res;
  `, [testEmail3]);
  staff3Id = staff3.rows[0]?.res?.user_id;
  assert(staff3.rows[0]?.res?.success === true, 'Create Staff 3 (Telecaller, Agriculture Operations)', staff3Id);

  // Deactivate Staff 3 to test active/inactive filters
  await client.query(`
    SELECT public.rms_toggle_staff_status($1::uuid, false) as res;
  `, [staff3Id]);
  console.log(`Deactivated Staff 3 (${staff3Id}) for status filter testing.`);

  console.log('\n── Step 2: Test RPC Signature Parameter Permutations ──');

  // 1. All parameters NULL / Default call
  const rpcDefault = await client.query(`
    SELECT * FROM public.rms_list_staff_directory();
  `);
  assert(rpcDefault.rows.length >= 3, 'RPC call without arguments succeeds', `Total rows: ${rpcDefault.rows.length}`);

  // 2. Search by Name
  const rpcSearchName = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_search := 'Suresh Jadhav');
  `);
  assert(rpcSearchName.rows.some(r => r.id === staff1Id), 'Search by name returns matching employee', 'Suresh Jadhav');

  // 3. Search by Email
  const rpcSearchEmail = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_search := $1);
  `, [testEmail2]);
  assert(rpcSearchEmail.rows.some(r => r.id === staff2Id), 'Search by email returns matching employee', testEmail2);

  // 4. Filter by Designation
  const rpcDesigHR = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_designation := 'HR');
  `);
  assert(
    rpcDesigHR.rows.some(r => r.id === staff2Id) && !rpcDesigHR.rows.some(r => r.id === staff1Id),
    'Filter by designation=HR correctly isolates HR staff'
  );

  // 5. Filter by Department
  const rpcDeptSupport = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_department := 'Customer Support');
  `);
  assert(
    rpcDeptSupport.rows.some(r => r.id === staff1Id) && !rpcDeptSupport.rows.some(r => r.id === staff2Id),
    'Filter by department=Customer Support isolates Customer Support staff'
  );

  // 6. Filter by Status = 'active'
  const rpcStatusActive = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_status := 'active');
  `);
  assert(
    rpcStatusActive.rows.some(r => r.id === staff1Id) && !rpcStatusActive.rows.some(r => r.id === staff3Id),
    'Filter by status=active includes active staff and excludes inactive staff'
  );

  // 7. Filter by Status = 'inactive'
  const rpcStatusInactive = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_status := 'inactive');
  `);
  assert(
    rpcStatusInactive.rows.some(r => r.id === staff3Id) && !rpcStatusInactive.rows.some(r => r.id === staff1Id),
    'Filter by status=inactive isolates inactive staff'
  );

  // 8. Filter by is_active boolean (p_is_active := true)
  const rpcIsActiveTrue = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_is_active := true);
  `);
  assert(
    rpcIsActiveTrue.rows.some(r => r.id === staff1Id) && !rpcIsActiveTrue.rows.some(r => r.id === staff3Id),
    'Filter by p_is_active=true matches active staff'
  );

  // 9. Filter by is_active boolean (p_is_active := false)
  const rpcIsActiveFalse = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_is_active := false);
  `);
  assert(
    rpcIsActiveFalse.rows.some(r => r.id === staff3Id) && !rpcIsActiveFalse.rows.some(r => r.id === staff1Id),
    'Filter by p_is_active=false matches inactive staff'
  );

  // 10. Filter by Role ID
  const rpcRole = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_role_id := $1);
  `, [roleMap['staff']]);
  assert(
    rpcRole.rows.some(r => r.id === staff1Id),
    'Filter by p_role_id successfully isolates users by RBAC role'
  );

  // 11. Pagination: p_limit & p_offset
  const rpcPage1 = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_limit := 2, p_offset := 0);
  `);
  assert(rpcPage1.rows.length === 2, 'Pagination p_limit=2 returns exactly 2 rows');

  const rpcPage2 = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_limit := 2, p_offset := 2);
  `);
  assert(rpcPage2.rows.length >= 1, 'Pagination p_offset=2 returns subsequent page');
  const page1Ids = rpcPage1.rows.map(r => r.id);
  const page2Ids = rpcPage2.rows.map(r => r.id);
  const hasOverlap = page1Ids.some(id => page2Ids.includes(id));
  assert(!hasOverlap, 'Page 1 and Page 2 contain non-overlapping records');

  // 12. Combined Filter: Department + Designation + Status
  const rpcCombined = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(
      p_department := 'Human Resources',
      p_designation := 'HR',
      p_status := 'active'
    );
  `);
  assert(
    rpcCombined.rows.some(r => r.id === staff2Id) &&
    rpcCombined.rows.every(r => r.department === 'Human Resources' && r.designation === 'HR' && r.is_active === true),
    'Combined multi-dimensional filter (dept + desig + status) matches all target criteria',
    `Found ${rpcCombined.rows.length} active HR profiles`
  );

  console.log('\n── Step 3: Staff Update & Interviewer Authorization Regression ──');
  // Update staff profile
  const updateRes = await client.query(`
    SELECT public.rms_update_staff_profile(
      $1::uuid,
      'Pooja Shinde - Senior HR Specialist',
      'HR Manager',
      'Human Resources',
      'staff'
    ) as res;
  `, [staff2Id]);
  assert(updateRes.rows[0]?.res?.success === true, 'Update staff profile designation to HR Manager');

  // Authorize staff 2 as Interviewer
  const authIntvRes = await client.query(`
    SELECT public.rms_authorize_interviewer(
      $1::uuid,
      'https://meet.google.com/pooja-hr-panel'::text
    ) as res;
  `, [staff2Id]);
  assert(authIntvRes.rows[0]?.res?.success === true, 'Authorize staff user as Interviewer in pool');
  const interviewerId = authIntvRes.rows[0]?.res?.interviewer_id;

  // Verify Directory reflects interviewer status and meet link
  const rpcVerifyIntv = await client.query(`
    SELECT * FROM public.rms_list_staff_directory(p_search := 'Pooja Shinde');
  `);
  const poojaRow = rpcVerifyIntv.rows.find(r => r.id === staff2Id);
  assert(poojaRow?.is_interviewer === true, 'Directory row reflects is_interviewer=true');
  assert(poojaRow?.interviewer_is_active === true, 'Directory row reflects interviewer_is_active=true');
  assert(poojaRow?.interviewer_meet_link === 'https://meet.google.com/pooja-hr-panel', 'Directory row reflects interviewer_meet_link');

  // Audit history
  const auditRes = await client.query(`
    SELECT * FROM public.rms_get_interviewer_audit_history($1::uuid);
  `, [interviewerId]);
  assert(auditRes.rows.length >= 1, 'Interviewer audit history retrieves lifecycle log entry');

} catch (err) {
  console.error('❌ Test script execution error:', err);
  process.exit(1);
} finally {
  if (client) {
    try {
      const CANONICAL_WHITELIST = new Set([
        '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976',
        'e95fa392-157b-4fb2-863c-27d9993022b8',
        '926c4796-ae52-4fca-b5db-b4335f5090a0',
        'f97e87bf-b065-4ca9-8b6b-455f68914b4c',
        '2c51c398-f6a8-4bb3-8fa1-9e958b58af9b',
        '33333333-3333-3333-3333-333333333333',
        'c7dfd834-fa0d-4e3a-a848-4d2486d8abd8'
      ]);
      const testIds = [staff1Id, staff2Id, staff3Id].filter(id => id && !CANONICAL_WHITELIST.has(id));
      if (testIds.length > 0) {
        await client.query(`DELETE FROM public.rms_interviewer_audit_log WHERE user_id = ANY($1::uuid[]);`, [testIds]);
        await client.query(`DELETE FROM public.rms_interviewers WHERE user_id = ANY($1::uuid[]);`, [testIds]);
        await client.query(`DELETE FROM public.profiles WHERE id = ANY($1::uuid[]);`, [testIds]);
        await client.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[]);`, [testIds]);
        console.log(`✅ [TEARDOWN] Cleaned up temporary test fixtures (${testIds.length} users).`);
      }
    } catch (cleanupErr) {
      console.error('Teardown warning:', cleanupErr.message);
    }
    await client.end();
  }
}

console.log('\n====================================================================');
console.log('TEST SUMMARY');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Pass Rate: ${Math.round((passed / (passed + failed)) * 100)}%`);
console.log('====================================================================');

if (failed > 0) {
  process.exit(1);
}
