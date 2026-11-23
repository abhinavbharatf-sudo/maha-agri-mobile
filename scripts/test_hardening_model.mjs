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

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

// 1. Verify project reference
const { rows: projRows } = await pool.query(`SELECT inet_server_addr(), current_database();`);
console.log('Target Database Info:', projRows[0]);

// Test candidate details
const candMobile = '9876443111';
const candEmail = `cand_${candMobile}@maha-agri.test`;
const candPass = 'MahaAgriStaging@2026!Akshay';

// Update Akshay in auth.users and auth.identities
const { rows: encRow } = await pool.query(`SELECT crypt($1, gen_salt('bf', 10)) as enc;`, [candPass]);
const { rows: uRows } = await pool.query(`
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
console.log('Akshay auth user ID:', uid);

await pool.query(`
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

// Bind Akshay profile to this auth user
await pool.query(`
  UPDATE public.rms_candidate_profiles
  SET user_id = $1
  WHERE mobile = $2;
`, [uid, candMobile]);

// Check Rohit's existing profile
const { rows: rohitRows } = await pool.query(`
  SELECT id, user_id, candidate_id, full_name, mobile
  FROM public.rms_candidate_profiles
  WHERE id = '43143406-f886-48f7-ae8e-98d8b3f0be1c';
`);
console.log('Rohit existing profile:', rohitRows[0]);

// Test sign in for Akshay
const supabase = createClient(url, anonKey);
const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
  email: candEmail,
  password: candPass,
});

console.log('Akshay Login:', authErr ? authErr.message : 'SUCCESS! Session established.');
const token = authData.session.access_token;

// Authenticated client
const authClient = createClient(url, anonKey, {
  global: { headers: { Authorization: `Bearer ${token}` } },
});

// Test querying candidate profiles
const { data: myProfile } = await authClient.from('rms_candidate_profiles').select('id, candidate_id, full_name, mobile');
console.log('My Profiles:', myProfile);

// Test querying applications
const { data: myApps } = await authClient.from('rms_applications').select('id, application_number, candidate_id, status');
console.log('My Applications count:', myApps?.length, 'Apps:', myApps);

await pool.end();
