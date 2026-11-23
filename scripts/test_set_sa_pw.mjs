import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';

const dbUrl = loadDatabaseUrl();
const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function testPasswordPolicy() {
  const adminClient = createClient(
    'https://vlpschmvotaunsxcunnn.supabase.co',
    'sb_publishable_N21oPnDeuZJwdZGeWAtHag_rcMWdUkP',
    { auth: { persistSession: false } }
  );

  // Authenticate as canonical Administrator to invoke Edge Function
  const { data: adminAuth, error: adminAuthErr } = await adminClient.auth.signInWithPassword({
    email: 'admin.test@maha-agri.gov.in',
    password: 'AdminTest@2026!MahaAgri',
  });

  if (adminAuthErr) {
    console.error('Admin auth error:', adminAuthErr);
    process.exit(1);
  }

  console.log('Logged in as canonical Administrator');

  // Test reset password for super_admin@abhinavbharat.org to Abf@12345
  const { data: edgeData, error: edgeError } = await adminClient.functions.invoke('admin-provision-staff', {
    body: {
      action: 'generate_activation_password',
      user_id: '979396bf-4e89-49f7-8c06-1c75d1c99dea',
      temporary_password: 'Abf@12345',
    },
  });

  console.log('Edge function response for Abf@12345:', edgeData, edgeError);

  if (edgeData?.success) {
    // Clear is_first_login
    await pool.query('UPDATE public.profiles SET is_first_login = false WHERE id = $1', ['979396bf-4e89-49f7-8c06-1c75d1c99dea']);
    await pool.query(
      `UPDATE auth.users
       SET raw_app_meta_data = raw_app_meta_data || '{"is_first_login": false}'::jsonb
       WHERE id = $1`,
      ['979396bf-4e89-49f7-8c06-1c75d1c99dea']
    );

    // Verify login with Abf@12345
    const testClient = createClient(
      'https://vlpschmvotaunsxcunnn.supabase.co',
      'sb_publishable_N21oPnDeuZJwdZGeWAtHag_rcMWdUkP',
      { auth: { persistSession: false } }
    );
    const { data: loginRes, error: loginErr } = await testClient.auth.signInWithPassword({
      email: 'super_admin@abhinavbharat.org',
      password: 'Abf@12345',
    });
    console.log('Login verification with Abf@12345:', loginErr ? loginErr.message : 'SUCCESS!');
  }

  await pool.end();
}

testPasswordPolicy().catch(console.error);
