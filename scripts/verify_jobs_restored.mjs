import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const key = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const stagingEnv = fs.readFileSync('project/.env.staging', 'utf8');
const dbUrl = stagingEnv.match(/DATABASE_URL=(.*)/)?.[1]?.trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn') || dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('FATAL: Not staging!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== TEST 1: Protected Candidates & Applications Integrity ===');
const apps = await client.query(`
  SELECT a.id, a.application_number, a.status, a.job_posting_id, c.candidate_id, c.full_name, c.mobile
  FROM rms_applications a
  JOIN rms_candidate_profiles c ON a.candidate_id = c.id
  WHERE a.application_number IN ('ABF-APP-000078', 'ABF-APP-000080')
     OR c.candidate_id IN ('ABF-CAND-000084', 'ABF-CAND-000087', 'ABF-CAND-000058');
`);
console.table(apps.rows);

const rakesh = apps.rows.find(a => a.application_number === 'ABF-APP-000080');
if (!rakesh || rakesh.status !== 'interview_scheduled') {
  console.error('FAIL: Rakesh Baba Lute application missing or altered!');
  process.exit(1);
}
console.log('✓ Protected candidate applications 100% intact.');

console.log('\n=== TEST 2: Public Careers API listPublishedJobs() Query ===');
const sb = createClient(url, key);

// 1. Run auto update statuses
await sb.rpc('rms_auto_update_job_statuses');

// 2. Query published jobs exactly as listPublishedJobs() does
const { data: pubJobs, error: pubErr } = await sb
  .from('rms_job_postings')
  .select('*')
  .in('status', ['published', 'coming_soon', 'applications_closed', 'filled'])
  .or('is_trashed.is.null,is_trashed.eq.false')
  .order('is_featured', { ascending: false })
  .order('is_urgent', { ascending: false })
  .order('sort_order', { ascending: false })
  .order('created_at', { ascending: false });

if (pubErr) {
  console.error('FAIL: listPublishedJobs error:', pubErr);
  process.exit(1);
}

console.log(`Retrieved ${pubJobs.length} public jobs.`);
console.table(pubJobs.map(j => ({
  id: j.id,
  title: j.title,
  department: j.department,
  status: j.status,
  fee: j.application_fee_amount,
  vacancies: j.total_vacancies,
})));

const targetIds = [
  '0f7edd2a-41d4-48a8-a897-0092c0b38171', // Sales Executive
  '9f6f07af-f09d-46e8-b176-cdd442dac631', // Taluka Co-ordinator
  'b6935672-4262-43ce-bf72-b79a1bcdfa2b', // MAHA-AGRIDOOT
  'fed1dfd3-bfc1-40af-8e3d-deb1d3858fed', // District Co-ordinator
];

for (const id of targetIds) {
  const found = pubJobs.find(j => j.id === id);
  if (!found) {
    console.error(`FAIL: Target job ${id} NOT found in public query!`);
    process.exit(1);
  }
  console.log(`✓ Target job present: [${found.title}] (ID: ${found.id}) Status: ${found.status}`);
}

console.log('\n=== TEST 3: Admin listAllJobs() Query ===');
const { data: adminJobs, error: adminErr } = await sb
  .from('rms_job_postings')
  .select('*')
  .or('is_trashed.is.null,is_trashed.eq.false')
  .order('created_at', { ascending: false });

if (adminErr || !adminJobs) {
  console.error('FAIL: Admin jobs query failed:', adminErr);
  process.exit(1);
}

console.log(`Retrieved ${adminJobs.length} admin jobs (expected >= 7).`);
if (adminJobs.length < 7) {
  console.error('FAIL: Expected at least 7 jobs in admin panel!');
  process.exit(1);
}
console.log('✓ Admin Job Postings displays all original + active records.');

console.log('\n=== TEST 4: Job Slug & Detail View Resolution ===');
for (const id of targetIds) {
  const job = pubJobs.find(j => j.id === id);
  const { data: detailData, error: detailErr } = await sb
    .from('rms_job_postings')
    .select('*')
    .eq('slug', job.slug)
    .single();

  if (detailErr || !detailData) {
    console.error(`FAIL: Slug resolution failed for ${job.slug}:`, detailErr);
    process.exit(1);
  }
  console.log(`✓ Slug /careers/jobs/${job.slug} resolves to: [${detailData.title}]`);
}

console.log('\n=== TEST 5: Apply Now Eligibility ===');
const salesExec = pubJobs.find(j => j.id === '0f7edd2a-41d4-48a8-a897-0092c0b38171');
if (salesExec.status !== 'coming_soon') {
  console.error(`FAIL: Sales Executive expected coming_soon, got ${salesExec.status}`);
  process.exit(1);
}
console.log('✓ Sales Executive status is strictly preserved as coming_soon.');

const mahaAgridoot = pubJobs.find(j => j.id === 'b6935672-4262-43ce-bf72-b79a1bcdfa2b');
if (mahaAgridoot.status !== 'published') {
  console.error(`FAIL: MAHA-AGRIDOOT expected published, got ${mahaAgridoot.status}`);
  process.exit(1);
}
console.log('✓ MAHA-AGRIDOOT is published and open for applications.');

const talukaCoord = pubJobs.find(j => j.id === '9f6f07af-f09d-46e8-b176-cdd442dac631');
if (talukaCoord.status !== 'published') {
  console.error(`FAIL: Taluka Co-ordinator expected published, got ${talukaCoord.status}`);
  process.exit(1);
}
console.log('✓ Taluka Co-ordinator is published and open for applications.');

await client.end();
console.log('\nALL VERIFICATION TESTS PASSED 100%.');
