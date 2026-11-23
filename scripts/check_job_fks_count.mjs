import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const testJobIds = [
  '1ea25988-c6c2-4ec7-94cb-2c70734531be',
  '467d3db9-6079-45a5-acad-2cd9f4f7c4d5',
  '7a3601d6-b285-4927-b3e1-60a37d049e31'
];

const otherJobFks = [
  'rms_campaign_job_postings',
  'rms_vacancies',
  'rms_drive_job_postings',
  'rms_job_analytics',
  'rms_job_badges',
  'rms_recruitment_steps',
  'rms_job_faqs',
  'rms_appointment_templates'
];

for (const t of otherJobFks) {
  try {
    const colName = t.includes('analytics') || t.includes('badges') || t.includes('steps') || t.includes('faqs') ? 'job_id' : 'job_posting_id';
    const r = await client.query(`SELECT count(*) FROM ${t} WHERE ${colName} = ANY($1::uuid[])`, [testJobIds]);
    console.log(`${t}.${colName}: ${r.rows[0].count} rows`);
  } catch (err) {
    console.log(`${t}: ${err.message}`);
  }
}

await client.end();
