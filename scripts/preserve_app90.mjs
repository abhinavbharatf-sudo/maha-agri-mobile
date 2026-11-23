import pg from 'pg';
import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Staging ONLY!');
  process.exit(1);
}

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

// 1. Reset sequence to 89 so next is 90
await client.query(`SELECT setval('rms_application_number_seq', 89, true)`);

const testMobile = '9911223390';
const anonSb = createClient(url, anonKey, { auth: { persistSession: false } });

// 2. Dummy OTP login for test user
const { data: candLogin } = await anonSb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: testMobile,
  p_token: '123456',
});

const candSb = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: authData } = await candSb.auth.signInWithPassword({
  email: candLogin.email,
  password: candLogin.password,
});

console.log('Test Candidate logged in:', authData.user.id);

// 3. Resolve profile for test candidate
const { data: profRes } = await candSb.rpc('rms_resolve_candidate_profile', {
  p_mobile: testMobile,
  p_full_name: 'Test Verification Candidate 90',
});

console.log('Profile resolved:', profRes.profile.id, profRes.profile.candidate_id);

// 4. Submit application for an active job (e.g. Taluka Co-ordinator 9f6f07af-f09d-46e8-b176-cdd442dac631)
const jobId = '9f6f07af-f09d-46e8-b176-cdd442dac631';
const { data: submitRes, error: submitErr } = await candSb.rpc('rms_submit_candidate_application', {
  p_candidate_id: profRes.profile.id,
  p_job_id: jobId,
  p_application_data: {
    master_profile: {
      fullName: 'Test Verification Candidate 90',
      mobile: testMobile,
      homeDistrict: 'Pune',
      homeTaluka: 'Haveli',
    },
    job_specific: {
      preferredDistrict: 'Pune',
      preferredTaluka: 'Haveli',
    },
    declaration: {
      statutory_declaration_accepted: true,
      final_acknowledgement_accepted: true,
    },
  },
  p_preferred_district: 'Pune',
  p_preferred_taluka: 'Haveli',
});

console.log('Submission result:', submitRes, submitErr);

// 5. Query and confirm ABF-APP-000090 in database
const checkApp = await client.query(`
  SELECT a.id, a.application_number, a.status, a.created_at, cp.candidate_id, cp.full_name, cp.mobile
  FROM rms_applications a
  JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id
  WHERE a.application_number = 'ABF-APP-000090';
`);

console.log('Verified ABF-APP-000090 in DB:');
console.table(checkApp.rows);

await client.end();
