import pg from 'pg';
import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('SAFETY GUARD: Target database URL does not match staging ref: vlpschmvotaunsxcunnn');
  process.exit(1);
}

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const key = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== TEST 1: Protected Candidates Integrity ===');
const protectedCandidates = await client.query(`
  SELECT c.candidate_id, c.full_name, c.mobile, a.application_number, a.status
  FROM rms_candidate_profiles c
  LEFT JOIN rms_applications a ON a.candidate_id = c.id
  WHERE c.candidate_id IN ('ABF-CAND-000084', 'ABF-CAND-000087', 'ABF-CAND-000058')
     OR a.application_number IN ('ABF-APP-000078', 'ABF-APP-000080')
`);
console.table(protectedCandidates.rows);

const rakesh = protectedCandidates.rows.find(r => r.application_number === 'ABF-APP-000080');
if (!rakesh || rakesh.status !== 'interview_scheduled') {
  console.error('FAIL: Rakesh Baba Lute application not found or status altered!');
  process.exit(1);
}
console.log('✓ Protected candidates intact.');

console.log('\n=== TEST 2: Candidate Dummy Auth & Session ===');
const sb = createClient(url, key, {
  auth: { storageKey: 'maha_cand_test_token', persistSession: false }
});

const testMobile = '9876543210';
const { data: loginRes, error: loginErr } = await sb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: testMobile,
  p_token: '123456',
});

if (loginErr || !loginRes?.success) {
  console.error('FAIL: Dummy login failed:', loginErr || loginRes);
  process.exit(1);
}
console.log('✓ Dummy login succeeded for test candidate:', loginRes.candidate_code);

const { data: authData, error: authErr } = await sb.auth.signInWithPassword({
  email: loginRes.email,
  password: loginRes.password,
});

if (authErr || !authData?.session) {
  console.error('FAIL: Sign in failed:', authErr);
  process.exit(1);
}
console.log('✓ Authenticated candidate user_id:', authData.user.id);

console.log('\n=== TEST 3: Step-by-Step Draft Saving ===');
// Get active published job
const jobRes = await client.query("SELECT id, title FROM rms_job_postings WHERE status = 'published' LIMIT 1");
const testJobId = jobRes.rows[0].id;
console.log('Using job:', jobRes.rows[0].title, testJobId);

// Clean any previous test applications for test candidate
await client.query("DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2", [loginRes.candidate_id, testJobId]);

// Insert draft directly (as saveCandidateDraft does)
const insertDraftRes = await sb
  .from('rms_applications')
  .insert({
    candidate_id: loginRes.candidate_id,
    job_posting_id: testJobId,
    status: 'draft',
    application_data: {
      master_profile: {
        fullName: 'TEST APPLICANT PATIL',
        mobile: testMobile,
        gender: 'male',
      },
      last_active_step: 'create_profile',
    },
    preferred_district: 'Pune',
  })
  .select()
  .single();

if (insertDraftRes.error) {
  console.error('FAIL: Draft insert failed:', insertDraftRes.error);
  process.exit(1);
}
console.log('✓ Draft saved at Step 1. Application ID:', insertDraftRes.data.id, 'Status:', insertDraftRes.data.status);

// Update draft at Step 2
const updateDraftRes = await sb
  .from('rms_applications')
  .update({
    application_data: {
      master_profile: {
        fullName: 'TEST APPLICANT PATIL',
        mobile: testMobile,
        gender: 'male',
        currentDistrict: 'Pune',
        currentTaluka: 'Haveli',
      },
      last_active_step: 'master_profile',
    },
    preferred_district: 'Pune',
    preferred_location: 'Haveli',
  })
  .eq('id', insertDraftRes.data.id)
  .select()
  .single();

if (updateDraftRes.error) {
  console.error('FAIL: Draft update failed:', updateDraftRes.error);
  process.exit(1);
}
console.log('✓ Draft updated at Step 2. Last active step:', updateDraftRes.data.application_data.last_active_step);

console.log('\n=== TEST 4: Promoting Draft to Submitted via RPC ===');
const { data: submitRes, error: submitErr } = await sb.rpc('rms_submit_candidate_application', {
  p_candidate_id: loginRes.candidate_id,
  p_job_id: testJobId,
  p_application_data: {
    master_profile: {
      fullName: 'TEST APPLICANT PATIL',
      mobile: testMobile,
      gender: 'male',
      currentDistrict: 'Pune',
      currentTaluka: 'Haveli',
    },
    job_specific: {
      preferredDistrict: 'Pune',
      preferredTaluka: 'Haveli',
    },
    declaration: {
      acknowledged: true,
      acknowledged_at: new Date().toISOString(),
    },
  },
  p_preferred_district: 'Pune',
  p_preferred_taluka: 'Haveli',
});

if (submitErr || !submitRes?.success) {
  console.error('FAIL: Submit RPC failed:', submitErr || submitRes);
  process.exit(1);
}

console.log('Submit RPC Result:', submitRes);
if (submitRes.is_duplicate !== false || submitRes.status !== 'submitted') {
  console.error('FAIL: Expected is_duplicate: false and status: submitted');
  process.exit(1);
}
console.log('✓ Draft successfully promoted to submitted with app number:', submitRes.application_number);

console.log('\n=== TEST 5: Duplicate Submission Protection ===');
const { data: dupRes, error: dupErr } = await sb.rpc('rms_submit_candidate_application', {
  p_candidate_id: loginRes.candidate_id,
  p_job_id: testJobId,
  p_application_data: { test: true },
});

console.log('Duplicate check result:', dupRes);
if (dupRes?.is_duplicate !== true) {
  console.error('FAIL: Duplicate application was not flagged!');
  process.exit(1);
}
console.log('✓ Duplicate correctly identified.');

// Clean up test application
await client.query("DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2", [loginRes.candidate_id, testJobId]);
console.log('✓ Cleaned up test application.');

await client.end();
console.log('\nALL TESTS PASSED SUCCESSFULLY.');
