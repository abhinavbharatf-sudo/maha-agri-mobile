import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const supabaseKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, supabaseKey);

async function testCandidateSubmission() {
  // Candidate Alpha login
  const { data: loginAlpha } = await sb.rpc('rms_staging_dummy_otp_login', { p_mobile: '9911223344', p_token: '123456' });
  const client = createClient(supabaseUrl, supabaseKey);
  const authRes = await client.auth.signInWithPassword({ email: loginAlpha.email, password: loginAlpha.password });
  console.log('Logged in user:', authRes.data.user.id);

  // Call with exact keys as frontend api.ts
  const res = await client.rpc('rms_submit_candidate_application', {
    p_candidate_id: 'f2f7de06-5000-42a5-a522-63a6cd6f707f', // whatever uuid
    p_job_id: 'feb0f61f-4361-4c54-a8af-3b3e531ba809',
    p_preferred_district: null,
    p_preferred_taluka: null,
    p_declaration: {},
    p_application_data: {
      master_profile: {},
      job_specific: {},
      declaration: {}
    }
  });

  console.log('Result with full params:', res);
}

testCandidateSubmission().catch(console.error);
