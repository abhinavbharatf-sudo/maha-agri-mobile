import pg from 'pg';
import { loadDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();

const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

console.log('=== STAGING DATABASE READ-ONLY AUDIT ===');
console.log('Target Ref:', STAGING_PROJECT_REF);

// 1. Check actual HR employees in profiles
const hrStaff = await client.query(`
  SELECT 
    p.id, 
    p.email, 
    p.full_name, 
    p.designation, 
    p.department, 
    p.is_active,
    r.key as role_key,
    r.name as role_name
  FROM public.profiles p
  LEFT JOIN public.rbac_roles r ON r.id = p.role_id
  WHERE p.department ILIKE '%Human Resources%' OR p.designation ILIKE '%HR%'
  ORDER BY p.full_name ASC;
`);

console.log('\n--- Actual HR Employees in STAGING profiles ---');
console.log('Count:', hrStaff.rows.length);
hrStaff.rows.forEach(r => {
  console.log(`- ${r.full_name} (${r.email}) | Desig: ${r.designation} | Dept: ${r.department} | Role: ${r.role_key} | Active: ${r.is_active}`);
});

// 2. Check Interviewer records for these HR staff
const hrInterviewers = await client.query(`
  SELECT 
    i.id as interviewer_id,
    i.user_id,
    p.full_name,
    p.email,
    p.designation,
    p.department,
    i.is_active as interviewer_active,
    i.role_at_authorization,
    i.default_meet_link,
    i.authorized_at,
    r.key as role_key
  FROM public.rms_interviewers i
  JOIN public.profiles p ON p.id = i.user_id
  LEFT JOIN public.rbac_roles r ON r.id = p.role_id
  WHERE p.department ILIKE '%Human Resources%' OR p.designation ILIKE '%HR%' OR i.role_at_authorization ILIKE '%HR%'
  ORDER BY i.authorized_at DESC;
`);

console.log('\n--- Actual HR Interviewer Authorizations in STAGING ---');
console.log('Count:', hrInterviewers.rows.length);
console.log('Active Count:', hrInterviewers.rows.filter(r => r.interviewer_active).length);
hrInterviewers.rows.forEach(r => {
  console.log(`- IntvID: ${r.interviewer_id} | User: ${r.full_name} | RoleAtAuth: ${r.role_at_authorization} | SystemRole: ${r.role_key} | Active: ${r.interviewer_active}`);
});

// 3. Check All Interviewers in Pool and their designations & system roles
const allInterviewers = await client.query(`
  SELECT 
    i.id as interviewer_id,
    i.user_id,
    p.full_name,
    p.designation,
    p.department,
    r.key as system_role_key,
    i.role_at_authorization,
    i.is_active as interviewer_active,
    p.is_active as profile_active
  FROM public.rms_interviewers i
  JOIN public.profiles p ON p.id = i.user_id
  LEFT JOIN public.rbac_roles r ON r.id = p.role_id
  ORDER BY i.created_at DESC;
`);

console.log('\n--- Total Interviewers in STAGING Pool ---');
console.log('Total Count:', allInterviewers.rows.length);
console.log('Active Interviewers:', allInterviewers.rows.filter(r => r.interviewer_active && r.profile_active).length);
allInterviewers.rows.forEach(r => {
  console.log(`- ${r.full_name} | Desig: ${r.designation} | SystemRole: ${r.system_role_key} | RoleAtAuth: ${r.role_at_authorization} | IntvActive: ${r.interviewer_active}`);
});

// 4. Verify capacity: Check unique constraints on rms_interviewers
const constraints = await client.query(`
  SELECT conname, pg_get_constraintdef(oid) 
  FROM pg_constraint 
  WHERE conrelid = 'public.rms_interviewers'::regclass;
`);
console.log('\n--- Constraints on rms_interviewers ---');
constraints.rows.forEach(c => console.log(`- ${c.conname}: ${c.pg_get_constraintdef}`));

// 5. Check rms_allocate_balanced_interviewer implementation
const allocFn = await client.query(`
  SELECT pg_get_functiondef(oid) 
  FROM pg_proc 
  WHERE proname = 'rms_allocate_balanced_interviewer';
`);
console.log('\n--- Allocation Function Definition Summary ---');
console.log(allocFn.rows[0]?.pg_get_functiondef.slice(0, 400) + '...');

await client.end();
