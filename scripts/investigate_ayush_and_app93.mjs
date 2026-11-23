import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Staging ONLY!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('--- 1. CANDIDATE PROFILE FOR AYUSH TATTE ---');
const candRes = await client.query(`
  SELECT * FROM rms_candidate_profiles 
  WHERE candidate_id = 'ABF-CAND-000130' 
     OR full_name ILIKE '%AYUSH%' 
     OR full_name ILIKE '%TATTE%'
`);
console.table(candRes.rows);

const candIds = candRes.rows.map(r => r.id);
const userIds = candRes.rows.map(r => r.user_id).filter(Boolean);

console.log('\n--- 2. APPLICATIONS FOR AYUSH (BY CANDIDATE_ID OR USER_ID) ---');
const appsRes = await client.query(`
  SELECT a.id, a.application_number, a.candidate_id, a.job_posting_id, a.status, a.submitted_at, a.created_at, a.updated_at,
         jp.title as job_title, jp.status as job_status, jp.is_trashed as job_trashed
  FROM rms_applications a
  LEFT JOIN rms_job_postings jp ON a.job_posting_id = jp.id
  WHERE a.candidate_id = ANY($1::uuid[])
     OR a.application_number = 'ABF-APP-000093'
  ORDER BY a.created_at DESC
`, [candIds.length > 0 ? candIds : ['00000000-0000-0000-0000-000000000000']]);
console.table(appsRes.rows);

console.log('\n--- 3. CHECKING APPLICATION ABF-APP-000093 SPECIFICALLY ---');
const app93 = await client.query(`
  SELECT a.*, cp.candidate_id as cand_code, cp.full_name, cp.mobile, cp.user_id as cand_user_id
  FROM rms_applications a
  LEFT JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id
  WHERE a.application_number = 'ABF-APP-000093';
`);
console.log('ABF-APP-000093 details:');
console.table(app93.rows.map(r => ({
  id: r.id,
  application_number: r.application_number,
  status: r.status,
  candidate_id: r.candidate_id,
  cand_code: r.cand_code,
  cand_user_id: r.cand_user_id,
  mobile: r.mobile,
  job_posting_id: r.job_posting_id,
  submitted_at: r.submitted_at
})));

console.log('\n--- 4. ALL RECENT APPLICATIONS ACROSS DB ---');
const allApps = await client.query(`
  SELECT a.id, a.application_number, a.status, a.created_at, a.submitted_at, cp.candidate_id as cand_code, cp.full_name, cp.mobile, jp.title
  FROM rms_applications a
  LEFT JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id
  LEFT JOIN rms_job_postings jp ON a.job_posting_id = jp.id
  ORDER BY a.created_at DESC
  LIMIT 10;
`);
console.table(allApps.rows);

await client.end();
