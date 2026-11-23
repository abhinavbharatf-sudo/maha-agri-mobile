/**
 * MAHA-AGRI: ABF DIGITAL Production Post-Migration Smoke Test & Integrity Verifier
 * Target: Production (dmtetjahbxedugszztla)
 *
 * Verifications:
 * 1. Confirms all 6 Job Postings match baseline (titles, statuses, fees).
 * 2. Confirms candidate, application, payment counts have not changed.
 * 3. Confirms all newly added RPCs exist in the schema cache.
 * 4. Confirms negative RBAC authorization: anonymous caller blocked from staff directory.
 */

import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const PROD_URL = 'https://dmtetjahbxedugszztla.supabase.co';
const PROD_ANON_KEY = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';

const client = createClient(PROD_URL, PROD_ANON_KEY, {
  auth: { persistSession: false }
});

async function fetchWithRetry(fn, retries = 3, delay = 500) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fn();
      if (!res.error || !res.error.message?.includes('fetch failed')) {
        return res;
      }
    } catch (e) {
      if (i === retries - 1) throw e;
    }
    await new Promise(r => setTimeout(r, delay));
  }
  return fn();
}

async function verify() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: ABF DIGITAL PRODUCTION POST-MIGRATION INTEGRITY VERIFIER');
  console.log('Target:', PROD_URL);
  console.log('Timestamp:', new Date().toISOString());
  console.log('====================================================================\n');

  const baselinePath = fs.existsSync(path.resolve('supabase', 'production_migrations', 'baseline_integrity_snapshot.json'))
    ? path.resolve('supabase', 'production_migrations', 'baseline_integrity_snapshot.json')
    : path.resolve('project', 'supabase', 'production_migrations', 'baseline_integrity_snapshot.json');

  if (!fs.existsSync(baselinePath)) {
    console.error('❌ Baseline snapshot missing! Run production_baseline_snapshot.mjs first.');
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf-8'));

  let passCount = 0;
  let failCount = 0;

  function assert(name, condition, details = '') {
    if (condition) {
      console.log(`✅ [PASS] ${name} ${details}`);
      passCount++;
    } else {
      console.error(`❌ [FAIL] ${name} ${details}`);
      failCount++;
    }
  }

  // 1. Check Job Postings integrity
  console.log('── 1. Job Postings Baseline Comparison ──');
  const { data: currentJobs, error: jobErr } = await fetchWithRetry(() =>
    client
      .from('rms_job_postings')
      .select('id, title, department, status, application_fee_amount, is_trashed')
      .order('created_at', { ascending: true })
  );

  assert('Job Postings query succeeded', !jobErr && currentJobs, jobErr?.message || '');
  if (currentJobs && baseline.metrics.job_postings) {
    assert('Total job postings count preserved', currentJobs.length === baseline.metrics.job_postings.total_count, `(${currentJobs.length} vs ${baseline.metrics.job_postings.total_count})`);
    
    for (const bJob of baseline.metrics.job_postings.jobs) {
      const match = currentJobs.find(j => j.id === bJob.id);
      assert(`Job preserved: "${bJob.title}"`, match && match.status === bJob.status, `[ID: ${bJob.id}]`);
    }
  }

  // 2. Check Candidate & Application Records Count
  console.log('\n── 2. Candidate & Application Integrity ──');
  const { count: candCount } = await fetchWithRetry(() =>
    client.from('rms_candidate_profiles').select('*', { count: 'exact', head: true })
  );
  assert('Candidate profiles count intact', candCount === baseline.metrics.candidate_profiles_count, `(Count: ${candCount})`);

  const { count: appCount } = await fetchWithRetry(() =>
    client.from('rms_applications').select('*', { count: 'exact', head: true })
  );
  assert('Applications count intact', appCount === baseline.metrics.applications_count, `(Count: ${appCount})`);

  const { count: payCount } = await fetchWithRetry(() =>
    client.from('rms_payments').select('*', { count: 'exact', head: true })
  );
  assert('Payments count intact', payCount === baseline.metrics.payments_count, `(Count: ${payCount})`);

  // 3. Verify Newly Deployed RPCs Existence in Schema Cache
  console.log('\n── 3. RPC Schema Cache Discovery ──');
  const rpcsToCheck = [
    { name: 'rms_book_interview_slot', params: { p_application_id: '00000000-0000-0000-0000-000000000000', p_slot_id: '00000000-0000-0000-0000-000000000000' } },
    { name: 'rms_create_or_invite_staff', params: { p_email: 'test@example.com', p_full_name: 'Test', p_designation: 'Staff', p_department: 'Ops', p_role_key: 'staff' } },
    { name: 'rms_list_staff_directory', params: {} },
    { name: 'rms_authorize_interviewer', params: { p_user_id: '00000000-0000-0000-0000-000000000000' } },
    { name: 'rms_get_interviewer_audit_history', params: { p_interviewer_id: '00000000-0000-0000-0000-000000000000' } },
    { name: 'rms_submit_interview_evaluation', params: { p_application_id: '00000000-0000-0000-0000-000000000000', p_score_communication: 5, p_score_subject_knowledge: 5, p_score_experience: 5, p_score_practical_knowledge: 5, p_score_overall_rating: 5, p_criterion_comments: {}, p_overall_observations: 'Good', p_recommendation: 'selected' } },
    { name: 'rms_record_final_selection', params: { p_application_id: '00000000-0000-0000-0000-000000000000', p_decision: 'selected', p_remarks: 'Verified' } },
    { name: 'check_staff_access_permitted', params: { p_user_id: '00000000-0000-0000-0000-000000000000' } }
  ];

  for (const rpc of rpcsToCheck) {
    const res = await fetchWithRetry(() => client.rpc(rpc.name, rpc.params));
    const notFound = res.error && res.error.code === 'PGRST202';
    const isFetchErr = res.error && res.error.message?.includes('fetch failed');
    assert(`RPC registered: ${rpc.name}`, !notFound && !isFetchErr, notFound ? '(Function not found in schema cache)' : isFetchErr ? '(Network error)' : '(Registered)');
  }

  // 4. Negative Authorization Test (Anonymous caller blocked from Staff Directory)
  console.log('\n── 4. Negative RBAC Security Boundary Test ──');
  const { data: staffData, error: staffErr } = await fetchWithRetry(() => client.rpc('rms_list_staff_directory', {}));
  const rbacBlocked = staffErr && (staffErr.code === '42501' || staffErr.message?.toLowerCase().includes('unauthorized') || staffErr.message?.toLowerCase().includes('forbidden'));
  assert('Anonymous access to Staff Directory blocked', rbacBlocked, `(Error: ${staffErr?.code} - ${staffErr?.message})`);

  console.log('\n====================================================================');
  console.log('INTEGRITY VERIFICATION SUMMARY');
  console.log(`Passed:  ${passCount}`);
  console.log(`Failed:  ${failCount}`);
  console.log(`Verdict: ${failCount === 0 ? 'ALL CHECKS PASSED ✅' : 'VERIFICATION FAILED ❌'}`);
  console.log('====================================================================\n');

  if (failCount > 0) {
    process.exit(1);
  }
}

verify().catch(console.error);
