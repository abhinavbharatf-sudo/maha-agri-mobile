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
  const aaravEmail = 'test_csm_1794119272198@maha-agri.gov.in';
  const testPass = 'AaravPatil@2026!HRLead';

  // Set password hash and ensure identity
  const { rows: encRow } = await pool.query(`SELECT crypt($1, gen_salt('bf', 10)) as enc;`, [testPass]);
  await pool.query(
    `UPDATE auth.users SET encrypted_password = $1, email_confirmed_at = COALESCE(email_confirmed_at, now()) WHERE id = '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976';`,
    [encRow[0].enc]
  );
  await pool.query(
    `INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
     VALUES (gen_random_uuid(), '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', jsonb_build_object('sub', '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', 'email', $1::text), 'email', '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', now(), now(), now())
     ON CONFLICT (provider, provider_id) DO NOTHING;`,
    [aaravEmail]
  );

  const supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email: aaravEmail,
    password: testPass,
  });

  console.log('Aarav Login:', authErr ? authErr.message : 'Success');
  if (authData?.session) {
    const res = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
      method: 'POST',
      headers: {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${authData.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create_staff',
        email: `probe_${Date.now()}@mahaagri.gov.in`,
        full_name: 'Probe Staff',
        designation: 'Other Staff',
        department: 'General Operations',
        role_key: 'staff',
      }),
    });

    console.log(`HTTP Status: ${res.status} ${res.statusText}`);
    console.log('Response Body:', await res.text());
  }

  await pool.end();
}

run().catch(console.error);
