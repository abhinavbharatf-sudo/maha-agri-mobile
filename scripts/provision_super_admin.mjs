/**
 * MAHA-AGRI: Provision Abhinav Founder Super Admin in Staging
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 *
 * Uses the official Supabase Admin Auth API via the deployed Edge Function
 * admin-provision-staff invoked by the canonical Administrator.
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

async function provisionSuperAdmin() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: PROVISION ABHINAV FOUNDER SUPER ADMIN IN STAGING');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log(`Supabase:   ${supabaseUrl}`);
  console.log('====================================================================\n');

  try {
    // 1. Guard against Production
    if (dbUrl.includes(PRODUCTION_PROJECT_REF) || supabaseUrl.includes(PRODUCTION_PROJECT_REF)) {
      throw new Error('ABORT: Production project reference detected!');
    }

    // 2. Check if super_admin@abhinavbharat.org already exists
    const { rows: existingUser } = await pool.query(
      'SELECT id, email FROM auth.users WHERE email = $1',
      ['super_admin@abhinavbharat.org']
    );

    let superAdminUserId;
    let tempPassword;

    if (existingUser.length > 0) {
      console.log(`  ℹ️ super_admin@abhinavbharat.org already exists in auth.users (ID: ${existingUser[0].id})`);
      superAdminUserId = existingUser[0].id;
    } else {
      // 3. Authenticate as canonical Administrator to invoke admin-provision-staff Edge Function
      console.log('── Step 1: Authenticate as Canonical Administrator ──');
      const adminClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
      const { data: adminAuth, error: adminAuthErr } = await adminClient.auth.signInWithPassword({
        email: 'admin.test@maha-agri.gov.in',
        password: 'AdminTest@2026!MahaAgri',
      });

      if (adminAuthErr || !adminAuth?.session) {
        throw new Error(`Administrator login failed: ${adminAuthErr?.message}`);
      }
      console.log('  ✅ Canonical Administrator authenticated successfully');

      // 4. Invoke Edge Function to create super_admin account via Supabase Admin Auth API
      console.log('\n── Step 2: Invoke admin-provision-staff Edge Function ──');
      const { data: createData, error: createErr } = await adminClient.functions.invoke('admin-provision-staff', {
        body: {
          action: 'create_staff',
          email: 'super_admin@abhinavbharat.org',
          full_name: 'Abhinav Founder (Super Admin)',
          designation: 'Super Administrator',
          department: 'Platform Governance',
          role_key: 'super_admin',
        },
      });

      if (createErr || !createData?.success) {
        throw new Error(`Edge function provisioning failed: ${createErr?.message || createData?.error}`);
      }

      superAdminUserId = createData.user_id;
      tempPassword = createData.temporary_password;
      console.log(`  ✅ Super Admin user provisioned successfully! ID: ${superAdminUserId}`);
      console.log(`  ✅ Activation method: ${createData.activation_method}`);
    }

    // 5. Verify and link profile with rbac_roles (super_admin)
    console.log('\n── Step 3: Link Super Admin Profile & Role Architecture ──');
    const { rows: roleRow } = await pool.query("SELECT id FROM public.rbac_roles WHERE key = 'super_admin'");
    const superAdminRoleId = roleRow[0]?.id;

    if (!superAdminRoleId) {
      throw new Error("rbac_roles table missing 'super_admin' role definition!");
    }

    await pool.query(
      `UPDATE public.profiles
       SET role_id = $1,
           full_name = 'Abhinav Founder (Super Admin)',
           designation = 'Super Administrator',
           department = 'Platform Governance',
           is_active = true
       WHERE id = $2`,
      [superAdminRoleId, superAdminUserId]
    );
    console.log(`  ✅ Linked profile ${superAdminUserId} to rbac_roles super_admin (${superAdminRoleId})`);

    // 6. Complete First-Login Activation & Set Permanent Password
    console.log('\n── Step 4: Complete First-Login Activation & Permanent Password Setup ──');
    const permanentPassword = 'Abhinav@2026!SuperAdmin';

    if (tempPassword) {
      // Log in with temporary password
      const firstLoginClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
      const { data: firstAuth, error: firstAuthErr } = await firstLoginClient.auth.signInWithPassword({
        email: 'super_admin@abhinavbharat.org',
        password: tempPassword,
      });

      if (firstAuthErr) {
        throw new Error(`First login with temp password failed: ${firstAuthErr.message}`);
      }
      console.log('  ✅ Signed in with temporary password');

      // Update to permanent password
      const { error: updatePwErr } = await firstLoginClient.auth.updateUser({
        password: permanentPassword,
      });

      if (updatePwErr) {
        throw new Error(`Permanent password update failed: ${updatePwErr.message}`);
      }
      console.log('  ✅ Updated password to compliant permanent credentials');
    }

    // Clear is_first_login flag and set role in app_metadata
    await pool.query('UPDATE public.profiles SET is_first_login = false WHERE id = $1', [superAdminUserId]);
    await pool.query(
      `UPDATE auth.users
       SET raw_app_meta_data = raw_app_meta_data || '{"is_first_login": false, "role": "super_admin"}'::jsonb,
           raw_user_meta_data = raw_user_meta_data || '{"full_name": "Abhinav Founder (Super Admin)", "mobile": "9876543210"}'::jsonb
       WHERE id = $1`,
      [superAdminUserId]
    );
    console.log('  ✅ Cleared is_first_login in profiles and raw_app_meta_data');

    // 7. Verify login as super_admin@abhinavbharat.org with permanent password
    console.log('\n── Step 5: Test Permanent Login as super_admin@abhinavbharat.org ──');
    const saClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
    const { data: saAuth, error: saAuthErr } = await saClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: permanentPassword,
    });

    if (saAuthErr || !saAuth?.session) {
      throw new Error(`Permanent login failed: ${saAuthErr?.message}`);
    }

    console.log('  ✅ Successfully signed in as super_admin@abhinavbharat.org!');
    console.log(`  ✅ User ID: ${saAuth.user.id}`);
    console.log(`  ✅ App Metadata Role: ${saAuth.user.app_metadata?.role}`);
    console.log(`  ✅ First Login Status: ${saAuth.user.app_metadata?.is_first_login}`);
    console.log(`  ✅ Access Token Length: ${saAuth.session.access_token.length} chars (Valid JWT)`);

    // 8. Test Staff Directory Access
    console.log('\n── Step 6: Test Staff Directory Query as Super Admin ──');
    const { data: dirList, error: dirErr } = await saClient.rpc('rms_list_staff_directory', { p_status: 'all' });
    if (dirErr) {
      throw new Error(`rms_list_staff_directory failed: ${dirErr.message}`);
    }
    console.log(`  ✅ Staff Directory returned ${dirList.length} staff records for Super Admin!`);

    // 9. Test Staff Creation as Super Admin via Edge Function
    console.log('\n── Step 7: Test Staff Creation via Edge Function as Super Admin ──');
    const testStaffEmail = `test_sa_staff_${Date.now()}@maha-agri.gov.in`;
    const { data: saCreateData, error: saCreateErr } = await saClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: testStaffEmail,
        full_name: 'SuperAdmin Provisioned Staff',
        designation: 'CSM',
        department: 'Customer Success & Telecalling',
        role_key: 'staff',
      },
    });

    if (saCreateErr || !saCreateData?.success) {
      throw new Error(`Staff creation by Super Admin failed: ${saCreateErr?.message || saCreateData?.error}`);
    }
    console.log(`  ✅ Super Admin successfully provisioned new staff member! ID: ${saCreateData.user_id}`);

    // Teardown test staff fixture
    if (saCreateData.user_id) {
      await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1;', [saCreateData.user_id]);
      await pool.query('DELETE FROM public.profiles WHERE id = $1;', [saCreateData.user_id]);
      await pool.query('DELETE FROM auth.identities WHERE user_id = $1;', [saCreateData.user_id]);
      await pool.query('DELETE FROM auth.users WHERE id = $1;', [saCreateData.user_id]);
      console.log('  🧹 [CLEANUP] Deleted temporary test staff fixture');
    }

    console.log('\n====================================================================');
    console.log('ALL SUPER ADMIN INTEGRATION CHECKS PASSED ON STAGING!');
    console.log('====================================================================\n');

  } finally {
    await pool.end();
  }
}

provisionSuperAdmin().catch(e => {
  console.error('Fatal error:', e);
  process.exit(1);
});
