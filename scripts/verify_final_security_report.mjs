import pg from 'pg';
import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Target is not Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL: Production dmtetjahbxedugszztla detected!');
  process.exit(1);
}

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('CONNECTED TO STAGING: vlpschmvotaunsxcunnn');

// Check 1: Ownership, SECURITY DEFINER, search_path for candidate RPCs
const rpcInfo = await client.query(`
  SELECT 
    p.proname,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS is_security_definer,
    p.proconfig AS config_settings,
    pg_get_function_arguments(p.oid) AS arguments
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' 
    AND p.proname IN ('rms_resolve_candidate_profile', 'rms_submit_candidate_application')
  ORDER BY p.proname;
`);
console.log('\n--- 1. RPC OWNERSHIP & SECURITY CONFIGURATION ---');
console.table(rpcInfo.rows);

// Check 2: Function ACL / Execution Grants (anon and public permissions)
const aclInfo = await client.query(`
  SELECT 
    p.proname,
    p.proacl
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' 
    AND p.proname IN ('rms_resolve_candidate_profile', 'rms_submit_candidate_application');
`);
console.log('\n--- 2. FUNCTION ACL (GRANTS) ---');
console.table(aclInfo.rows);

// Check 3: Schema CREATE privileges on public schema
const schemaPerms = await client.query(`
  SELECT 
    nspname,
    pg_get_userbyid(nspowner) AS owner,
    nspacl
  FROM pg_namespace
  WHERE nspname = 'public';
`);
console.log('\n--- 3. PUBLIC SCHEMA PERMISSIONS & CREATE PRIVILEGES ---');
console.table(schemaPerms.rows);

// Check 4: Confirm anon / public execution via PostgREST client
console.log('\n--- 4. POSTGREST CLIENT ANON EXECUTE TEST ---');
const anonSb = createClient(url, anonKey, { auth: { persistSession: false } });

const { error: anonResolveErr } = await anonSb.rpc('rms_resolve_candidate_profile', { p_mobile: '9876543210' });
console.log('Anon resolve candidate profile error:', anonResolveErr?.code, anonResolveErr?.message);

const { error: anonSubmitErr } = await anonSb.rpc('rms_submit_candidate_application', {
  p_candidate_id: 'e39392d9-cf80-487b-85dc-14f10283c4a3',
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
});
console.log('Anon submit candidate application error:', anonSubmitErr?.code, anonSubmitErr?.message);

// Check 5: Candidate A accessing/modifying Candidate B
console.log('\n--- 5. CROSS-CANDIDATE ACCESS ENFORCEMENT ---');
const candAMobile = '9911223344';
const candBMobile = '8766443100'; // Rakesh Baba Lute

// Sign in Candidate A
const { data: candALogin } = await anonSb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: candAMobile,
  p_token: '123456',
});
const candASb = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: candASession } = await candASb.auth.signInWithPassword({
  email: candALogin.email,
  password: candALogin.password,
});
console.log('Candidate A authenticated auth.uid():', candASession?.user?.id);

// Try resolving Candidate B
const { data: crossResolve } = await candASb.rpc('rms_resolve_candidate_profile', { p_mobile: candBMobile });
console.log('Candidate A resolving Candidate B result:', crossResolve);

// Get Candidate B's UUID
const candBRes = await client.query(`SELECT id, candidate_id FROM rms_candidate_profiles WHERE mobile = $1`, [candBMobile]);
const candBUuid = candBRes.rows[0]?.id;
console.log('Candidate B UUID:', candBUuid);

// Try submitting for Candidate B
const { data: crossSubmit } = await candASb.rpc('rms_submit_candidate_application', {
  p_candidate_id: candBUuid,
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
});
console.log('Candidate A submitting for Candidate B result:', crossSubmit);

// Try querying Candidate B's applications via PostgREST
const { data: crossApps } = await candASb
  .from('rms_applications')
  .select('id, application_number, candidate_id')
  .eq('candidate_id', candBUuid);
console.log('Candidate A querying Candidate B applications count:', crossApps?.length ?? 0);

// Try updating Candidate B's profile directly
const { data: crossUpdate, error: crossUpdateErr } = await candASb
  .from('rms_candidate_profiles')
  .update({ full_name: 'HACKED' })
  .eq('id', candBUuid)
  .select();
console.log('Candidate A direct update on Candidate B profile:', crossUpdate?.length ? 'MODIFIED' : 'BLOCKED', crossUpdateErr?.message || '');

// Check 6: Verify ABF-APP-000090 and existing candidate records are intact
console.log('\n--- 6. INTEGRITY OF APPLICATION ABF-APP-000090 & EXISTING RECORDS ---');
const app90 = await client.query(`
  SELECT id, application_number, candidate_id, job_posting_id, status, created_at, submitted_at
  FROM rms_applications
  WHERE application_number = 'ABF-APP-000090';
`);
console.table(app90.rows);

const candidates = await client.query(`
  SELECT cp.candidate_id, cp.full_name, cp.mobile, a.application_number, a.status
  FROM rms_candidate_profiles cp
  LEFT JOIN rms_applications a ON cp.id = a.candidate_id
  WHERE cp.candidate_id IN ('ABF-CAND-000058', 'ABF-CAND-000084', 'ABF-CAND-000087')
  ORDER BY cp.candidate_id, a.application_number;
`);
console.table(candidates.rows);

await client.end();
console.log('\n=== FINAL VERIFICATION COMPLETE ===');
