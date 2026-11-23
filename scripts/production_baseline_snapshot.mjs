/**
 * MAHA-AGRI: ABF DIGITAL Production Baseline Integrity Snapshot
 * Target: Production (dmtetjahbxedugszztla) - READ-ONLY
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

async function captureBaseline() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: CAPTURING ABF DIGITAL PRODUCTION BASELINE INTEGRITY');
  console.log('Target:', PROD_URL);
  console.log('Timestamp:', new Date().toISOString());
  console.log('====================================================================\n');

  const snapshot = {
    captured_at: new Date().toISOString(),
    environment: 'production',
    project_ref: 'dmtetjahbxedugszztla',
    metrics: {}
  };

  // 1. Job Postings
  const { data: jobs, error: jobErr } = await fetchWithRetry(() =>
    client
      .from('rms_job_postings')
      .select('id, title, department, status, application_fee_amount, publish_date, closing_date, is_trashed')
      .order('created_at', { ascending: true })
  );

  if (jobErr) {
    console.error('Error fetching jobs:', jobErr.message);
  } else {
    snapshot.metrics.job_postings = {
      total_count: jobs.length,
      published_count: jobs.filter(j => j.status === 'published' && !j.is_trashed).length,
      jobs: jobs.map(j => ({
        id: j.id,
        title: j.title,
        department: j.department,
        status: j.status,
        fee: j.application_fee_amount,
        is_trashed: j.is_trashed
      }))
    };
    console.log(`✅ Job Postings: ${jobs.length} total (${snapshot.metrics.job_postings.published_count} published)`);
    jobs.forEach(j => console.log(`   - [${j.status}] "${j.title}" (${j.department || 'No Dept'}) - Fee: ₹${j.fee || 0}`));
  }

  // 2. Candidate Profiles
  const { count: candCount, error: candErr } = await fetchWithRetry(() =>
    client.from('rms_candidate_profiles').select('*', { count: 'exact', head: true })
  );
  snapshot.metrics.candidate_profiles_count = candErr ? 'ERROR: ' + candErr.message : candCount;
  console.log(`✅ Candidate Profiles count: ${snapshot.metrics.candidate_profiles_count}`);

  // 3. Applications
  const { count: appCount, error: appErr } = await fetchWithRetry(() =>
    client.from('rms_applications').select('*', { count: 'exact', head: true })
  );
  snapshot.metrics.applications_count = appErr ? 'ERROR: ' + appErr.message : appCount;
  console.log(`✅ Applications count: ${snapshot.metrics.applications_count}`);

  // 4. Payments
  const { count: payCount, error: payErr } = await fetchWithRetry(() =>
    client.from('rms_payments').select('*', { count: 'exact', head: true })
  );
  snapshot.metrics.payments_count = payErr ? 'ERROR: ' + payErr.message : payCount;
  console.log(`✅ Payments count: ${snapshot.metrics.payments_count}`);

  // 5. Profiles
  const { count: profCount, error: profErr } = await fetchWithRetry(() =>
    client.from('profiles').select('*', { count: 'exact', head: true })
  );
  snapshot.metrics.profiles_count = profErr ? 'ERROR: ' + profErr.message : profCount;
  console.log(`✅ User Profiles count: ${snapshot.metrics.profiles_count}`);

  const outputPath = path.resolve('project', 'supabase', 'production_migrations', 'baseline_integrity_snapshot.json');
  fs.writeFileSync(outputPath, JSON.stringify(snapshot, null, 2));
  console.log(`\n📁 Snapshot persisted successfully to: ${outputPath}`);
  console.log('====================================================================\n');
  return snapshot;
}

captureBaseline().catch(console.error);
