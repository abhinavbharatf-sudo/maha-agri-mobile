import pg from 'file:///e:/project-bolt-sb1-qsboyjjv/project/node_modules/pg/lib/index.js';
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const envLocal = fs.readFileSync('.env.local', 'utf8');
let dbUrl = '', url = '', anonKey = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}
for (const line of envLocal.split('\n')) {
  if (line.startsWith('VITE_SUPABASE_URL=')) url = line.split('=')[1].trim();
  if (line.startsWith('VITE_SUPABASE_ANON_KEY=')) anonKey = line.split('=')[1].trim();
}

const pgClient = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await pgClient.connect();

// Test password
const testPassword = 'TestCandidate123!';

// Update encrypted_password and phone_confirmed_at for Akshay (+919876443111)
const candEmail = 'cand_9876443111@maha-agri.test';
const { rows: encRow } = await pgClient.query(`SELECT crypt($1, gen_salt('bf', 10)) as enc;`, [testPassword]);
const { rows: uRows } = await pgClient.query(`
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
      raw_app_meta_data = jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      raw_user_meta_data = jsonb_build_object('full_name', 'AKSHAY MANYA PATIL'),
      updated_at = now()
  WHERE email = $2
  RETURNING id;
`, [encRow[0].enc, candEmail]);

const uid = uRows[0]?.id;
if (uid) {
  await pgClient.query(`
    INSERT INTO auth.identities (
      id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), $1::uuid, jsonb_build_object('sub', $1::text, 'email', $2::text), 'email', $1::text, now(), now(), now()
    )
    ON CONFLICT (provider, provider_id) DO UPDATE SET
      identity_data = EXCLUDED.identity_data,
      last_sign_in_at = now(),
      updated_at = now();
  `, [uid, candEmail]);
}

console.log('Password updated in auth.users');

// Now test signInWithPassword using supabase client
const supabase = createClient(url, anonKey);
  const { data: candAuth, error: candErr } = await supabase.auth.signInWithPassword({
    email: candEmail,
    password: testPassword,
  });
  console.log('Candidate Sign-in Result:', {
    userId: candAuth?.user?.id,
    email: candAuth?.user?.email,
    phone: candAuth?.user?.phone,
    hasSession: Boolean(candAuth?.session),
    error: candErr?.message,
  });

  if (candAuth?.session) {
    const authSupabase = createClient(url, anonKey, {
      global: {
        headers: {
          Authorization: `Bearer ${candAuth.session.access_token}`,
        },
      },
    });

    const { data: prof, error: profErr } = await authSupabase
      .from('rms_candidate_profiles')
      .select('*')
      .single();

    console.log('Authenticated Candidate Profile Query:', {
      id: prof?.id,
      user_id: prof?.user_id,
      candidate_id: prof?.candidate_id,
      full_name: prof?.full_name,
      error: profErr?.message,
    });

    const { data: apps, error: appErr } = await authSupabase
      .from('rms_applications')
      .select('id, application_number, status');

    console.log('Authenticated Application Query:', {
      count: apps?.length,
      firstApp: apps?.[0],
      error: appErr?.message,
    });
  }



await pgClient.end();
