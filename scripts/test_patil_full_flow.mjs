import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

// 1. Log in candidate 9075510234 via rms_staging_dummy_otp_login
console.log('1. Logging in 9075510234 via rms_staging_dummy_otp_login...');
const { data: loginData, error: loginErr } = await sb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: '9075510234',
  p_token: '123456'
});
console.log('Login result:', loginData, loginErr);

if (loginData?.email && loginData?.password) {
  const candidateClient = createClient(supabaseUrl, anonKey);
  const { data: authData, error: authErr } = await candidateClient.auth.signInWithPassword({
    email: loginData.email,
    password: loginData.password
  });
  console.log('Auth result user ID:', authData?.user?.id, authErr);

  // 2. Submit application via rms_submit_candidate_application
  console.log('2. Submitting application for ASM job...');
  const { data: submitData, error: submitErr } = await candidateClient.rpc('rms_submit_candidate_application', {
    p_candidate_id: loginData.candidate_id,
    p_job_id: 'feb0f61f-4361-4c54-a8af-3b3e531ba809',
    p_preferred_district: 'Pune',
    p_preferred_taluka: 'Haveli',
    p_application_data: {
      master_profile: {
        fullName: 'BANYA ANNA PATIL',
        mobile: '9075510234'
      }
    },
    p_declaration: {
      statutory_declaration_accepted: true,
      final_acknowledgement_accepted: true
    }
  });
  console.log('Submit result:', submitData, submitErr);

  if (submitData?.application_id) {
    // 3. Test booking with this real application_id!
    console.log('3. Testing booking with real application_id:', submitData.application_id);
    const { data: bookData, error: bookErr } = await candidateClient.rpc('rms_book_interview_slot', {
      p_application_id: submitData.application_id,
      p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458', // a slot ID
      p_candidate_mobile: '9075510234'
    });
    console.log('Book result:', bookData, bookErr);
  }
}
