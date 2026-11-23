import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const env = fs.readFileSync('project/.env.local', 'utf8');
const url = env.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const key = env.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

console.log('Testing with URL:', url);
const sb = createClient(url, key, {
  auth: {
    storageKey: 'maha_candidate_auth_token',
    persistSession: false,
  }
});

const { data: dummyLoginRes, error: dummyLoginErr } = await sb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: '8766443100',
  p_token: '123456',
});

console.log('dummyLoginRes:', dummyLoginRes, 'dummyLoginErr:', dummyLoginErr);

if (dummyLoginRes?.success && dummyLoginRes?.email && dummyLoginRes?.password) {
  const { data: authData, error: authErr } = await sb.auth.signInWithPassword({
    email: dummyLoginRes.email,
    password: dummyLoginRes.password,
  });
  console.log('authData user:', authData?.user?.id, 'session:', !!authData?.session, 'authErr:', authErr);
}
