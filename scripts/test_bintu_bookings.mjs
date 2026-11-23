import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sbBintu = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: bintuLogin } = await sbBintu.rpc('rms_staging_dummy_otp_login', {
  p_mobile: '8766443122',
  p_token: '123456',
});
await sbBintu.auth.signInWithPassword({
  email: bintuLogin.email,
  password: bintuLogin.password,
});

const { data: prof } = await sbBintu.rpc('rms_resolve_candidate_profile', {
  p_mobile: '8766443122',
});

// Query applications:
const { data: apps } = await sbBintu
  .from('rms_applications')
  .select('id, application_number, status')
  .eq('candidate_id', prof.profile.id);
console.log('Apps:', apps);

const appIds = (apps || []).map(a => a.id);
const { data: bookings, error: bErr } = await sbBintu
  .from('rms_interview_bookings')
  .select(`*, slot:rms_interview_slots(*, job_posting:rms_job_postings(id, title)), application:rms_applications(id, application_number, job_posting:rms_job_postings(title))`)
  .in('application_id', appIds);

console.log('Bookings for Bintu:', bookings, 'Error:', bErr);
