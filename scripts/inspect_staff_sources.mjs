#!/usr/bin/env node

import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl } from './deploy_batch1.mjs';

const { Client } = pg;

async function runInspection() {
  const dbUrl = loadDatabaseUrl();
  const validation = validateDatabaseUrl(dbUrl);
  if (!validation.valid) {
    console.error('Validation failed:', validation.error);
    process.exit(1);
  }

  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    console.log('=== 1. RBAC ROLES (public.rbac_roles) ===');
    const { rows: roles } = await client.query(`
      SELECT id, name, key, description, is_system, created_at
      FROM public.rbac_roles
      ORDER BY name ASC;
    `);
    console.table(roles);

    console.log('\n=== 2. PROFILES TABLE COLUMNS (public.profiles) ===');
    const { rows: profileCols } = await client.query(`
      SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles'
      ORDER BY ordinal_position;
    `);
    console.table(profileCols);

    console.log('\n=== 3. PROFILES RECORDS (Joined with Roles) ===');
    const { rows: profiles } = await client.query(`
      SELECT p.id, p.email, p.full_name, p.role_id, r.key as role_key, p.is_active, p.created_at
      FROM public.profiles p
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id
      ORDER BY p.created_at DESC;
    `);
    console.table(profiles);

    console.log('\n=== 4. AUTH USERS (auth.users) ===');
    const { rows: authUsers } = await client.query(`
      SELECT id, email, role, confirmed_at, created_at, raw_app_meta_data, raw_user_meta_data
      FROM auth.users
      ORDER BY created_at DESC;
    `);
    console.table(authUsers.map(u => ({
      id: u.id,
      email: u.email,
      role: u.role,
      confirmed: !!u.confirmed_at,
      app_metadata: JSON.stringify(u.raw_app_meta_data),
      user_metadata: JSON.stringify(u.raw_user_meta_data)
    })));

    console.log('\n=== 5. EXISTING RMS INTERVIEWERS (public.rms_interviewers) ===');
    const { rows: interviewers } = await client.query(`
      SELECT i.id, i.user_id, p.full_name, p.email, r.key as role_key, i.is_active, i.default_meet_link, i.authorized_at
      FROM public.rms_interviewers i
      LEFT JOIN public.profiles p ON p.id = i.user_id
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id;
    `);
    console.table(interviewers);

    console.log('\n=== 6. TABLES MATCHING staff/employee/user ===');
    const { rows: matchingTables } = await client.query(`
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_name ~* 'staff|employee|member|crm_user|workforce'
        AND table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name;
    `);
    console.table(matchingTables);

    console.log('\n=== 7. HELPER FUNCTIONS IN DB (is_admin, is_staff, etc.) ===');
    const { rows: funcs } = await client.query(`
      SELECT proname, prosrc, prosecdef
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND proname IN ('is_admin', 'is_staff', 'is_hr_or_admin', 'is_member', 'authorize_interviewer');
    `);
    for (const f of funcs) {
      console.log(`\n--- Function: ${f.proname} (SECURITY DEFINER: ${f.prosecdef}) ---`);
      console.log(f.prosrc.trim());
    }

    console.log('\n=== 8. RBAC PERMISSIONS SCHEMA & ALL PERMISSIONS ===');
    const { rows: permCols } = await client.query(`
      SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'rbac_permissions';
    `);
    console.table(permCols);

    const { rows: perms } = await client.query(`
      SELECT * FROM public.rbac_permissions ORDER BY id;
    `);
    console.table(perms);

    console.log('\n=== 10. RLS POLICIES FOR profiles AND rms_interviewers ===');
    const { rows: policies } = await client.query(`
      SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
      FROM pg_policies
      WHERE tablename IN ('profiles', 'rms_interviewers', 'rbac_roles', 'rbac_permissions')
      ORDER BY tablename, policyname;
    `);
    console.table(policies.map(p => ({
      table: p.tablename,
      policy: p.policyname,
      cmd: p.cmd,
      roles: p.roles,
      qual: p.qual?.substring(0, 50),
      with_check: p.with_check?.substring(0, 50)
    })));

    console.log('\n=== 11. TABLE GRANTS FOR profiles AND rms_interviewers ===');
    const { rows: grants } = await client.query(`
      SELECT table_name, grantee, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name IN ('profiles', 'rms_interviewers', 'rbac_roles')
      ORDER BY table_name, grantee, privilege_type;
    `);
    console.table(grants);

    console.log('\n=== 13. CONSTRAINTS ON rms_interviewers ===');
    const { rows: constraints } = await client.query(`
      SELECT tc.constraint_name, tc.constraint_type, kcu.column_name, ccu.table_name AS foreign_table_name, ccu.column_name AS foreign_column_name
      FROM information_schema.table_constraints AS tc
      JOIN information_schema.key_column_usage AS kcu ON tc.constraint_name = kcu.constraint_name
      LEFT JOIN information_schema.constraint_column_usage AS ccu ON ccu.constraint_name = tc.constraint_name
      WHERE tc.table_name = 'rms_interviewers';
    `);
    console.table(constraints);

    console.log('\n=== 14. TRIGGERS ON rms_interviewers ===');
    const { rows: triggers } = await client.query(`
      SELECT trigger_name, event_manipulation, action_statement, action_timing
      FROM information_schema.triggers
      WHERE event_object_table = 'rms_interviewers';
    `);
    console.table(triggers);

  } finally {
    await client.end();
  }
}

runInspection().catch(err => {
  console.error('Error running inspection:', err);
  process.exit(1);
});
