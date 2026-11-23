import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const adminEmail = 'admin.test@maha-agri.gov.in';
  const testPass = 'AdminTest@2026!MahaAgri';

  const { rows: encRow } = await pool.query(`SELECT crypt($1, gen_salt('bf', 10)) as enc;`, [testPass]);
  await pool.query(`
    UPDATE auth.users
    SET instance_id = '00000000-0000-0000-0000-000000000000'::uuid,
        encrypted_password = $1,
        email_confirmed_at = COALESCE(email_confirmed_at, now()),
        aud = 'authenticated',
        role = 'authenticated',
        confirmation_token = '',
        recovery_token = '',
        email_change_token_new = '',
        email_change = '',
        phone_change = '',
        phone_change_token = '',
        email_change_token_current = '',
        reauthentication_token = '',
        email_change_confirm_status = 0,
        is_sso_user = false,
        is_anonymous = false,
        raw_app_meta_data = jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', 'admin', 'is_first_login', false),
        raw_user_meta_data = jsonb_build_object('full_name', 'Admin Testing Authority')
    WHERE id = '33333333-3333-3333-3333-333333333333';
  `, [encRow[0].enc]);

  const supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email: adminEmail,
    password: testPass,
  });

  console.log('Admin Login:', authErr ? authErr.message : 'SUCCESS!');
  if (authData?.session) {
    console.log('Admin Session Token obtained! Invoking Edge Function...');
    const res = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${authData.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create_staff',
        email: `probe_admin_${Date.now()}@mahaagri.gov.in`,
        full_name: 'Probe Admin Staff',
        designation: 'Other Staff',
        department: 'General Operations',
        role_key: 'staff',
      }),
    });

    console.log(`HTTP Status: ${res.status} ${res.statusText}`);
    const resJson = await res.json();
    console.log('Response Body:', resJson);

    if (resJson?.user_id) {
      await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1', [resJson.user_id]);
      await pool.query('DELETE FROM public.profiles WHERE id = $1', [resJson.user_id]);
      await pool.query('DELETE FROM auth.identities WHERE user_id = $1', [resJson.user_id]);
      await pool.query('DELETE FROM auth.users WHERE id = $1', [resJson.user_id]);
      console.log('Cleaned up created test user:', resJson.user_id);
    }
  }

  await pool.end();
}

run().catch(console.error);
