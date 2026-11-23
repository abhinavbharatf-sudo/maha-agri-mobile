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

const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: true }
});

async function testLoginFlow() {
  console.log('Testing login for super_admin@abhinavbharat.org...');
  const res = await supabase.auth.signInWithPassword({
    email: 'super_admin@abhinavbharat.org',
    password: 'Abhinav@2026!SuperAdmin',
  });
  console.log('signInWithPassword error:', res.error);
  console.log('signInWithPassword session user:', res.data.user?.id, res.data.user?.email);
  
  const { data: sessionData } = await supabase.auth.getSession();
  console.log('getSession has session:', Boolean(sessionData?.session));
  console.log('getSession access_token exists:', Boolean(sessionData?.session?.access_token));

  // Check profiles table query with this session
  const prof = await supabase.from('profiles').select('*, role:rbac_roles(*)').eq('id', res.data.user.id).single();
  console.log('Profile query result:', prof.data?.email, prof.data?.role?.key);
}

testLoginFlow();
