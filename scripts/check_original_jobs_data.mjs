import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const originalJobIds = [
  '0f7edd2a-41d4-48a8-a897-0092c0b38171', // Sales Executive
  '9f6f07af-f09d-46e8-b176-cdd442dac631', // Taluka Co-ordinator
  'b6935672-4262-43ce-bf72-b79a1bcdfa2b', // MAHA-AGRIDOOT
  'fed1dfd3-bfc1-40af-8e3d-deb1d3858fed'  // District Co-ordinator
];

const origApps = await client.query(`
  SELECT a.id, a.application_number, a.status, a.job_posting_id, jp.title as job_title, cp.candidate_id, cp.full_name
  FROM rms_applications a
  JOIN rms_job_postings jp ON a.job_posting_id = jp.id
  JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id
  WHERE a.job_posting_id = ANY($1::uuid[]);
`, [originalJobIds]);
console.log('Applications on original jobs:');
console.table(origApps.rows);

const origSlots = await client.query(`
  SELECT s.id, s.slot_date, s.slot_time, s.capacity, s.booked_count, s.status, jp.title
  FROM rms_interview_slots s
  JOIN rms_job_postings jp ON s.job_posting_id = jp.id
  WHERE s.job_posting_id = ANY($1::uuid[]);
`, [originalJobIds]);
console.log('Slots on original jobs:');
console.table(origSlots.rows);

await client.end();
