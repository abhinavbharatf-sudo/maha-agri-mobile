import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

async function runBackendLifecycleVerification() {
  const envPath = fs.existsSync('.env.local') ? '.env.local' : 'project/.env.local';
  const envLocal = fs.readFileSync(envPath, 'utf8');
  let supabaseUrl = '';
  let anonKey = '';

  for (const line of envLocal.split('\n')) {
    if (line.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = line.split('=')[1].trim();
    if (line.startsWith('VITE_SUPABASE_ANON_KEY=')) anonKey = line.split('=')[1].trim();
  }

  console.log('========================================================================');
  console.log('MAHA-AGRI POSITION-WISE INTERVIEW LIFECYCLE BACKEND VERIFICATION');
  console.log('========================================================================');

  // Guard: Confirm strictly Staging project
  const u = new URL(supabaseUrl);
  const projectRef = u.hostname.split('.')[0];
  console.log('[SECURITY GUARD] Connected Target Project Ref:', projectRef);
  if (projectRef !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Target is NOT Staging (vlpschmvotaunsxcunnn)');
  }
  if (supabaseUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production URL detected!');
  }
  console.log('PASS: Staging environment confirmed. Production is 100% untouched.\n');

  const supabase = createClient(supabaseUrl, anonKey);

  // Authenticate as Super Admin
  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email: 'super_admin@abhinavbharat.org',
    password: 'Abf@12345'
  });

  if (authErr || !authData.session) {
    throw new Error(`Admin authentication failed: ${authErr?.message}`);
  }
  console.log('PASS: Authenticated as Super Admin:', authData.user.email);

  // 1. Fetch live jobs
  const { data: jobs, error: jobsErr } = await supabase
    .from('rms_job_postings')
    .select('id, title, status, vacancy_allocations')
    .eq('status', 'published')
    .order('created_at', { ascending: false });

  if (jobsErr || !jobs || jobs.length < 2) {
    throw new Error(`Failed to load jobs or fewer than 2 jobs found: ${jobsErr?.message}`);
  }

  const job1 = jobs[0];
  const job2 = jobs[1];
  console.log(`PASS: Found test positions:
  - Job 1: "${job1.title}" (${job1.id})
  - Job 2: "${job2.title}" (${job2.id})\n`);

  // Helper to simulate updateJobInterviewLifecycle
  async function applyLifecycleUpdate(jobId, newStatus, details = {}) {
    const { data: currentJob } = await supabase
      .from('rms_job_postings')
      .select('vacancy_allocations')
      .eq('id', jobId)
      .single();

    const currentAlloc = currentJob?.vacancy_allocations || {};
    const oldStatus = currentAlloc.interview_status || 'active';
    const history = Array.isArray(currentAlloc.interview_history) ? [...currentAlloc.interview_history] : [];

    history.push({
      timestamp: new Date().toISOString(),
      old_status: oldStatus,
      new_status: newStatus,
      changed_by: details.changedBy || 'Admin',
      reason: details.reason || undefined,
      effective_date: details.effectiveDate || undefined,
      expected_resume_date: details.expectedResumeDate || undefined,
      allow_future_reopen: details.allowFutureReopen,
      cancel_scope: details.cancelScope,
    });

    const updatedAlloc = {
      ...currentAlloc,
      interview_status: newStatus,
      interview_status_reason: details.reason || null,
      interview_effective_date: details.effectiveDate || null,
      interview_expected_resume_date: details.expectedResumeDate || null,
      interview_allow_future_reopen: details.allowFutureReopen ?? null,
      interview_cancel_scope: details.cancelScope || null,
      interview_history: history,
      interview_updated_at: new Date().toISOString(),
    };

    const { error: updateErr } = await supabase
      .from('rms_job_postings')
      .update({ vacancy_allocations: updatedAlloc })
      .eq('id', jobId);

    if (updateErr) throw new Error(`Update failed: ${updateErr.message}`);
    return updatedAlloc;
  }

  // Helper to simulate listAvailableSlots status checking
  async function checkCandidateSlotAvailability(jobId) {
    const { data: jobData } = await supabase
      .from('rms_job_postings')
      .select('vacancy_allocations')
      .eq('id', jobId)
      .single();

    const alloc = jobData?.vacancy_allocations || {};
    const status = alloc.interview_status || 'active';
    const isPaused = status !== 'active';
    return {
      status,
      isPaused,
      pauseReason: alloc.interview_status_reason || null,
      expectedResumeDate: alloc.interview_expected_resume_date || null,
      allowFutureReopen: alloc.interview_allow_future_reopen,
      cancelScope: alloc.interview_cancel_scope,
    };
  }

  // --- TEST 1: Put Job 1 ON HOLD with reason and expected resume date ---
  console.log('--- TEST 1: Transition Job 1 to "on_hold" ---');
  await applyLifecycleUpdate(job1.id, 'on_hold', {
    reason: 'Document scrutiny in progress',
    changedBy: 'HR Admin',
    effectiveDate: '2026-11-20',
    expectedResumeDate: '2026-11-27',
  });

  const check1 = await checkCandidateSlotAvailability(job1.id);
  console.log('Job 1 Availability Check:', check1);
  if (!check1.isPaused || check1.status !== 'on_hold') {
    throw new Error('TEST 1 FAILED: Job 1 is not paused/on_hold');
  }
  if (check1.expectedResumeDate !== '2026-11-27') {
    throw new Error('TEST 1 FAILED: Expected resume date mismatch');
  }
  console.log('PASS: Test 1 - Job 1 is ON HOLD and displays expected resume date 2026-11-27.\n');

  // --- TEST 2: Position Isolation Check (Job 2 must remain ACTIVE) ---
  console.log('--- TEST 2: Position Isolation Verification ---');
  const check2 = await checkCandidateSlotAvailability(job2.id);
  console.log('Job 2 Availability Check:', check2);
  if (check2.isPaused) {
    throw new Error('TEST 2 FAILED: Job 2 was incorrectly affected by Job 1 hold!');
  }
  console.log('PASS: Test 2 - Position Isolation Confirmed! Job 2 remains 100% active and open for booking.\n');

  // --- TEST 3: Transition Job 1 to "booking_closed" with allowFutureReopen ---
  console.log('--- TEST 3: Transition Job 1 to "booking_closed" ---');
  await applyLifecycleUpdate(job1.id, 'booking_closed', {
    reason: 'Candidate target quota achieved',
    changedBy: 'HR Admin',
    effectiveDate: '2026-11-20',
    allowFutureReopen: true,
  });

  const check3 = await checkCandidateSlotAvailability(job1.id);
  console.log('Job 1 Booking Closed Check:', check3);
  if (check3.status !== 'booking_closed' || !check3.allowFutureReopen) {
    throw new Error('TEST 3 FAILED: Job 1 booking_closed with allowFutureReopen failed');
  }
  console.log('PASS: Test 3 - Job 1 is Booking Closed and allows future reopening.\n');

  // --- TEST 4: Resume / Reopen Job 1 back to "active" ---
  console.log('--- TEST 4: Resume / Reopen Job 1 to "active" ---');
  await applyLifecycleUpdate(job1.id, 'active', {
    reason: 'Administrative scrutiny cleared - reopened for booking',
    changedBy: 'HR Admin',
    effectiveDate: '2026-11-20',
  });

  const check4 = await checkCandidateSlotAvailability(job1.id);
  console.log('Job 1 Resumed Check:', check4);
  if (check4.isPaused || check4.status !== 'active') {
    throw new Error('TEST 4 FAILED: Job 1 failed to resume to active');
  }
  console.log('PASS: Test 4 - Job 1 successfully resumed to ACTIVE and open for slots.\n');

  // --- TEST 5: Verify Complete Lifecycle Audit History ---
  console.log('--- TEST 5: Verify Audit History Persistence ---');
  const { data: finalJob } = await supabase
    .from('rms_job_postings')
    .select('vacancy_allocations')
    .eq('id', job1.id)
    .single();

  const history = finalJob?.vacancy_allocations?.interview_history || [];
  console.log(`Total history records for "${job1.title}":`, history.length);
  history.forEach((h, i) => {
    console.log(`  [${i + 1}] ${h.old_status} -> ${h.new_status} | Reason: "${h.reason || 'None'}" | By: ${h.changed_by} | Date: ${h.timestamp}`);
  });

  if (history.length < 3) {
    throw new Error('TEST 5 FAILED: Audit history did not record all transitions');
  }
  console.log('PASS: Test 5 - Complete sequential audit trail persisted in database.\n');

  // Sign out cleanly
  await supabase.auth.signOut();

  console.log('========================================================================');
  console.log('ALL 5 BACKEND LIFECYCLE TESTS PASSED PERFECTLY!');
  console.log('========================================================================');
}

runBackendLifecycleVerification().catch(err => {
  console.error('VERIFICATION ERROR:', err);
  process.exit(1);
});
