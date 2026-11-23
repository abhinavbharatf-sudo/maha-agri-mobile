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
  console.log('=== TEST 1: Aarav Patil (Senior HR Lead) Calling Edge Function ===');
  // Aarav Patil's email is in auth.users
  const aaravEmail = 'test_csm_1794119272198@maha-agri.gov.in';
  const aaravPass = 'FinalSecurePassword!2026';

  const aaravClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  const { data: aaravAuth, error: aaravAuthErr } = await aaravClient.auth.signInWithPassword({
    email: aaravEmail,
    password: aaravPass,
  });

  console.log('Aarav Login Result:', aaravAuthErr ? `Error: ${aaravAuthErr.message}` : `Success: user=${aaravAuth?.user?.id}`);

  if (aaravAuth?.session?.access_token) {
    const { data: efData, error: efErr } = await aaravClient.functions.invoke('admin-provision-staff', {
      body: {
        action: 'create_staff',
        email: `test_probe_${Date.now()}@mahaagri.gov.in`,
        full_name: 'Test Probe Staff',
        designation: 'Other Staff',
        department: 'General Operations',
        role_key: 'staff',
      },
    });

    console.log('Edge Function Response with Aarav (HR Lead) JWT:');
    console.log('Data:', efData);
    console.log('Error:', efErr);
    if (efErr && efErr.context) {
      try {
        console.log('Status code:', efErr.context.status);
        console.log('Body:', await efErr.context.json());
      } catch (e) {
        console.log('Body text:', await efErr.context.text());
      }
    }
  }

  await pool.end();
}

run().catch(console.error);
