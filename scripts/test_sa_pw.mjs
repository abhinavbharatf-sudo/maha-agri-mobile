import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

const client = createClient(supabaseUrl, supabaseAnonKey);

async function check() {
  const res1 = await client.auth.signInWithPassword({
    email: 'super_admin@abhinavbharat.org',
    password: 'Abf@12345',
  });
  console.log('Login with Abf@12345:', res1.error?.message || 'SUCCESS');

  const res2 = await client.auth.signInWithPassword({
    email: 'super_admin@abhinavbharat.org',
    password: 'Abhinav@2026!SuperAdmin',
  });
  console.log('Login with Abhinav@2026!SuperAdmin:', res2.error?.message || 'SUCCESS');
}

check();
