/**
 * MAHA-AGRI: Staging First-Login Security Verification
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 */

import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const rawUrl = loadDatabaseUrl();
const dbUrl = rawUrl.replace(':6543/', ':5432/');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function run() {
  await client.connect();
  console.log('Connected to Staging PostgreSQL directly on port 5432\n');

  // 1. Super Admin Test
  const { rows: superAdmins } = await client.query(`
    SELECT p.id, p.email, p.full_name, p.is_first_login, p.is_active, r.key as role_key,
           public.check_staff_access_permitted(p.id) as access_permitted
    FROM public.profiles p
    JOIN public.rbac_roles r ON p.role_id = r.id
    WHERE r.key = 'super_admin' AND p.is_active = true
    LIMIT 1;
  `);
  console.log('1. Super Admin Account:');
  console.log('   Email:            ', superAdmins[0]?.email);
  console.log('   Role:             ', superAdmins[0]?.role_key);
  console.log('   is_first_login:   ', superAdmins[0]?.is_first_login, '(Expected: false)');
  console.log('   Access Permitted: ', superAdmins[0]?.access_permitted, '(Expected: true)\n');

  // List active roles for inspection
  const { rows: roles } = await client.query("SELECT id, key, name FROM public.rbac_roles;");
  console.log('Available Roles:', roles.map(r => r.key));

  // 2. Admin / HR Lead Account Test
  const { rows: hrUsers } = await client.query(`
    SELECT p.id, p.email, p.full_name, p.is_first_login, p.is_active, r.key as role_key,
           public.check_staff_access_permitted(p.id) as access_permitted
    FROM public.profiles p
    JOIN public.rbac_roles r ON p.role_id = r.id
    WHERE (r.key = 'admin' OR p.full_name ILIKE '%HR%') AND p.is_active = true
    LIMIT 1;
  `);
  console.log('2. Admin / HR Account:');
  console.log('   Email:            ', hrUsers[0]?.email);
  console.log('   Name:             ', hrUsers[0]?.full_name);
  console.log('   Role:             ', hrUsers[0]?.role_key);
  console.log('   is_first_login:   ', hrUsers[0]?.is_first_login, '(Expected: false)');
  console.log('   Access Permitted: ', hrUsers[0]?.access_permitted, '(Expected: true)\n');

  // 3. Newly Provisioned Staff Account Test
  const testStaffId = '99999999-9999-9999-9999-999999999991';
  const testStaffEmail = 'synthetic.staff.test@maha-agri.gov.in';

  await client.query('DELETE FROM public.audit_log WHERE actor_id IN ($1, $2)', [testStaffId, '99999999-9999-9999-9999-999999999992']);
  await client.query('DELETE FROM public.rms_interviewers WHERE user_id = $1', ['99999999-9999-9999-9999-999999999992']);
  await client.query('DELETE FROM public.profiles WHERE id IN ($1, $2)', [testStaffId, '99999999-9999-9999-9999-999999999992']);
  await client.query('DELETE FROM auth.users WHERE id IN ($1, $2)', [testStaffId, '99999999-9999-9999-9999-999999999992']);

  const staffRoleObj = roles.find(r => r.key === 'staff') || roles[0];
  const staffRoleId = staffRoleObj.id;

  // Insert into auth.users (trigger auto-creates profile)
  await client.query(`
    INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, aud, role)
    VALUES ($1, '00000000-0000-0000-0000-000000000000', $2, 'initial_dummy_hash_1', now(), '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now(), 'authenticated', 'authenticated');
  `, [testStaffId, testStaffEmail]);

  // Update auto-created profile to reflect staff role & default is_first_login = true
  await client.query(`
    UPDATE public.profiles
    SET role_id = $2, designation = 'Field Officer', department = 'Operations', is_active = true, is_first_login = true
    WHERE id = $1;
  `, [testStaffId, staffRoleId]);

  const { rows: staffBefore } = await client.query(`
    SELECT id, email, is_first_login, is_active, public.check_staff_access_permitted(id) as access_permitted
    FROM public.profiles WHERE id = $1;
  `, [testStaffId]);
  console.log('3. Newly Provisioned Staff Account (Before Password Change):');
  console.log('   Email:            ', staffBefore[0]?.email);
  console.log('   is_first_login:   ', staffBefore[0]?.is_first_login, '(Expected: true)');
  console.log('   Access Permitted: ', staffBefore[0]?.access_permitted, '(Expected: false - BLOCKED)\n');

  // 4. Newly Provisioned Interviewer Account Test
  const testIntvId = '99999999-9999-9999-9999-999999999992';
  const testIntvEmail = 'synthetic.interviewer.test@maha-agri.gov.in';

  await client.query('DELETE FROM public.rms_interviewers WHERE user_id = $1', [testIntvId]);
  await client.query('DELETE FROM public.profiles WHERE id = $1', [testIntvId]);
  await client.query('DELETE FROM auth.users WHERE id = $1', [testIntvId]);

  await client.query(`
    INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, aud, role)
    VALUES ($1, '00000000-0000-0000-0000-000000000000', $2, 'initial_dummy_hash_2', now(), '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now(), 'authenticated', 'authenticated');
  `, [testIntvId, testIntvEmail]);

  await client.query(`
    UPDATE public.profiles
    SET role_id = $2, designation = 'Technical Panelist', department = 'Recruitment', is_active = true, is_first_login = true
    WHERE id = $1;
  `, [testIntvId, staffRoleId]);

  await client.query(`
    INSERT INTO public.rms_interviewers (user_id, is_active, authorized_by)
    VALUES ($1, true, $2)
    ON CONFLICT (user_id) DO UPDATE SET is_active = true;
  `, [testIntvId, superAdmins[0].id]);

  const { rows: intvBefore } = await client.query(`
    SELECT id, email, is_first_login, is_active, public.check_staff_access_permitted(id) as access_permitted
    FROM public.profiles WHERE id = $1;
  `, [testIntvId]);
  console.log('4. Newly Provisioned Interviewer Account (Before Password Change):');
  console.log('   Email:            ', intvBefore[0]?.email);
  console.log('   is_first_login:   ', intvBefore[0]?.is_first_login, '(Expected: true)');
  console.log('   Access Permitted: ', intvBefore[0]?.access_permitted, '(Expected: false - BLOCKED)\n');

  // 5. Test Password Change Trigger Execution
  console.log('5. Executing Password Change on Staff Account...');
  await client.query(`
    UPDATE auth.users
    SET encrypted_password = 'new_rotated_secure_hash_999', updated_at = now()
    WHERE id = $1;
  `, [testStaffId]);

  const { rows: staffAfter } = await client.query(`
    SELECT id, email, is_first_login, is_active, public.check_staff_access_permitted(id) as access_permitted
    FROM public.profiles WHERE id = $1;
  `, [testStaffId]);
  console.log('   is_first_login:   ', staffAfter[0]?.is_first_login, '(Expected: false - CLEARED)');
  console.log('   Access Permitted: ', staffAfter[0]?.access_permitted, '(Expected: true - UNLOCKED)\n');

  // Teardown synthetic fixtures cleanly
  await client.query('DELETE FROM public.audit_log WHERE actor_id IN ($1, $2)', [testStaffId, testIntvId]);
  await client.query('DELETE FROM public.rms_interviewers WHERE user_id = $1', [testIntvId]);
  await client.query('DELETE FROM public.profiles WHERE id IN ($1, $2)', [testStaffId, testIntvId]);
  await client.query('DELETE FROM auth.users WHERE id IN ($1, $2)', [testStaffId, testIntvId]);
  console.log('✅ Cleaned up synthetic fixtures. Staging integrity fully preserved.');

  await client.end();
}

run().catch(console.error);
