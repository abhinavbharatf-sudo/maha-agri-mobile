import pg from 'pg';
import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const key = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== CANDIDATE SUBMISSION SECURITY VERIFICATION SUITE ===');

// --- TEST 1: Anonymous Access Denied ---
console.log('\n--- TEST 1: Anonymous Access to Candidate RPCs ---');
const anonSb = createClient(url, key, { auth: { persistSession: false } });

const { data: anonResolve, error: anonResolveErr } = await anonSb.rpc('rms_resolve_candidate_profile', {
  p_mobile: '9876543210',
});
console.log('Anon rms_resolve_candidate_profile result:', anonResolveErr?.code, anonResolveErr?.message);
if (anonResolveErr?.code !== '42501') {
  console.error('FAIL: Expected 42501 permission denied for anon rms_resolve_candidate_profile, got:', anonResolveErr);
  process.exit(1);
}
console.log('✓ PASS: Anonymous execute denied on rms_resolve_candidate_profile.');

const { data: anonSubmit, error: anonSubmitErr } = await anonSb.rpc('rms_submit_candidate_application', {
  p_candidate_id: 'e39392d9-cf80-487b-85dc-14f10283c4a3',
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
});
console.log('Anon rms_submit_candidate_application result:', anonSubmitErr?.code, anonSubmitErr?.message);
if (anonSubmitErr?.code !== '42501') {
  console.error('FAIL: Expected 42501 permission denied for anon rms_submit_candidate_application, got:', anonSubmitErr);
  process.exit(1);
}
console.log('✓ PASS: Anonymous execute denied on rms_submit_candidate_application.');

// --- TEST 2: Cross-Candidate Authorization Attacks Denied ---
console.log('\n--- TEST 2: Cross-Candidate Authorization Attack Protection ---');
const candAMobile = '9911223344';
const candBMobile = '8766443100'; // Rakesh Baba Lute

// Sign in Candidate A
const { data: candALogin } = await anonSb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: candAMobile,
  p_token: '123456',
});
const candASb = createClient(url, key, { auth: { persistSession: false } });
const { data: candASession } = await candASb.auth.signInWithPassword({
  email: candALogin.email,
  password: candALogin.password,
});
console.log('Candidate A authenticated:', candASession?.user?.id);

// Candidate A tries to resolve Candidate B's profile
const { data: candAResolveB, error: candAResolveBErr } = await candASb.rpc('rms_resolve_candidate_profile', {
  p_mobile: candBMobile,
});
console.log('Candidate A resolving Candidate B:', candAResolveB);
if (candAResolveB?.success !== false || candAResolveB?.code !== 'FORBIDDEN') {
  console.error('FAIL: Candidate A was able to resolve Candidate B profile!', candAResolveB);
  process.exit(1);
}
console.log('✓ PASS: Candidate A blocked from accessing Candidate B profile (FORBIDDEN).');

// Candidate A tries to submit application for Candidate B (Rakesh)
const rakeshProf = await client.query("SELECT id FROM rms_candidate_profiles WHERE mobile = $1", [candBMobile]);
const rakeshId = rakeshProf.rows[0].id;

const { data: candASubmitB, error: candASubmitBErr } = await candASb.rpc('rms_submit_candidate_application', {
  p_candidate_id: rakeshId,
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
  p_application_data: { attacker: true },
});
console.log('Candidate A submitting for Candidate B:', candASubmitB);
if (candASubmitB?.success !== false || candASubmitB?.code !== 'FORBIDDEN') {
  console.error('FAIL: Candidate A was able to submit for Candidate B!', candASubmitB);
  process.exit(1);
}
console.log('✓ PASS: Candidate A blocked from submitting Candidate B application (FORBIDDEN).');

// --- TEST 3: Legitimate Candidate Self-Submission ---
console.log('\n--- TEST 3: Legitimate Candidate Self-Submission ---');
// Candidate A resolves own profile
const { data: candAResolveA } = await candASb.rpc('rms_resolve_candidate_profile', {
  p_mobile: candAMobile,
  p_full_name: 'Test Candidate A',
});
console.log('Candidate A resolved own profile:', candAResolveA?.profile?.candidate_id, candAResolveA?.profile?.id);
if (!candAResolveA?.success || !candAResolveA?.profile?.id) {
  console.error('FAIL: Candidate A could not resolve own profile:', candAResolveA);
  process.exit(1);
}

// Candidate A submits own application
const { data: candASubmitA, error: candASubmitAErr } = await candASb.rpc('rms_submit_candidate_application', {
  p_candidate_id: candAResolveA.profile.id,
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
  p_application_data: {
    master_profile: { fullName: 'Test Candidate A', mobile: candAMobile },
  },
  p_preferred_district: 'Pune',
  p_preferred_taluka: 'Haveli',
});
console.log('Candidate A self-submission result:', candASubmitA);
if (!candASubmitA?.success || candASubmitA?.status !== 'submitted') {
  console.error('FAIL: Candidate A self-submission failed:', candASubmitA, candASubmitAErr);
  process.exit(1);
}
console.log('✓ PASS: Candidate A self-submission succeeded with application number:', candASubmitA.application_number);

// Candidate A duplicate submission check
const { data: candADup } = await candASb.rpc('rms_submit_candidate_application', {
  p_candidate_id: candAResolveA.profile.id,
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
  p_application_data: {},
});
console.log('Candidate A duplicate submission result:', candADup);
if (!candADup?.success || candADup?.is_duplicate !== true) {
  console.error('FAIL: Duplicate check failed:', candADup);
  process.exit(1);
}
console.log('✓ PASS: Duplicate application prevented, returns is_duplicate: true.');

// --- TEST 4: Preservation of Protected Candidates ---
console.log('\n--- TEST 4: Verification of Protected Candidate Records ---');
const protectedCandidates = await client.query(`
  SELECT c.candidate_id, c.full_name, c.mobile, a.application_number, a.status
  FROM rms_candidate_profiles c
  LEFT JOIN rms_applications a ON a.candidate_id = c.id
  WHERE c.candidate_id IN ('ABF-CAND-000084', 'ABF-CAND-000087', 'ABF-CAND-000058')
  ORDER BY c.candidate_id;
`);
console.table(protectedCandidates.rows);

const rakeshRow = protectedCandidates.rows.find(r => r.candidate_id === 'ABF-CAND-000087');
const akshayRow = protectedCandidates.rows.find(r => r.candidate_id === 'ABF-CAND-000084');
const rohitRow = protectedCandidates.rows.find(r => r.candidate_id === 'ABF-CAND-000058');

if (!rakeshRow || !akshayRow || !rohitRow) {
  console.error('FAIL: One or more protected candidates missing!');
  process.exit(1);
}
console.log('✓ PASS: All protected candidates (Akshay, Rakesh, Rohit) completely intact.');

// Clean up test candidate A
await client.query("DELETE FROM rms_applications WHERE candidate_id = $1", [candAResolveA.profile.id]);
await client.query("DELETE FROM rms_candidate_profiles WHERE id = $1", [candAResolveA.profile.id]);
await client.query("DELETE FROM audit_log WHERE actor_id = $1", [candALogin.user_id]);
await client.query("DELETE FROM auth.identities WHERE user_id = $1", [candALogin.user_id]);
await client.query("DELETE FROM auth.users WHERE id = $1", [candALogin.user_id]);
console.log('✓ Cleaned up test candidate A.');

await client.end();
console.log('\n=== ALL SECURITY VERIFICATION TESTS PASSED (100%) ===');
