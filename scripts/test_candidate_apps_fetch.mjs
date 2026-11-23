import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

// 1. Ayush Tatte: 9890868645
console.log('--- TESTING AYUSH TATTE (9890868645) ---');
const sbAyush = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: ayushLogin } = await sbAyush.rpc('rms_staging_dummy_otp_login', {
  p_mobile: '9890868645',
  p_token: '123456',
});
await sbAyush.auth.signInWithPassword({
  email: ayushLogin.email,
  password: ayushLogin.password,
});

const { data: ayushProfileRes } = await sbAyush.rpc('rms_resolve_candidate_profile', {
  p_mobile: '9890868645',
});

const { data: ayushApps, error: ayushAppsErr } = await sbAyush
  .from('rms_applications')
  .select(`
    *,
    job_posting:rms_job_postings(*),
    campaign:rms_campaigns(id, name, status)
  `)
  .eq('candidate_id', ayushProfileRes.profile.id)
  .order('created_at', { ascending: false });

console.log('Ayush Apps count:', ayushApps?.length, 'Error:', ayushAppsErr);
console.log(ayushApps?.map(a => ({
  id: a.id,
  app_num: a.application_number,
  status: a.status,
  job_title: a.job_posting?.title
})));

// 2. Bintu Anna Zade: 8766443122
console.log('\n--- TESTING BINTU ANNA ZADE (8766443122) ---');
const sbBintu = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: bintuLogin } = await sbBintu.rpc('rms_staging_dummy_otp_login', {
  p_mobile: '8766443122',
  p_token: '123456',
});
await sbBintu.auth.signInWithPassword({
  email: bintuLogin.email,
  password: bintuLogin.password,
});

const { data: bintuProfileRes } = await sbBintu.rpc('rms_resolve_candidate_profile', {
  p_mobile: '8766443122',
});

const { data: bintuApps, error: bintuAppsErr } = await sbBintu
  .from('rms_applications')
  .select(`
    *,
    job_posting:rms_job_postings(*),
    campaign:rms_campaigns(id, name, status)
  `)
  .eq('candidate_id', bintuProfileRes.profile.id)
  .order('created_at', { ascending: false });

console.log('Bintu Apps count:', bintuApps?.length, 'Error:', bintuAppsErr);
console.log(bintuApps?.map(a => ({
  id: a.id,
  app_num: a.application_number,
  status: a.status,
  job_title: a.job_posting?.title
})));
