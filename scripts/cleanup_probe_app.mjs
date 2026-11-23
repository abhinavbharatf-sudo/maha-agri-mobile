import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

await client.query(`
  DELETE FROM rms_applications WHERE application_number = 'ABF-APP-000091';
`);
console.log('Cleaned up test probe application ABF-APP-000091.');

const apps = await client.query(`
  SELECT a.id, a.application_number, a.status, jp.title as job_title, cp.candidate_id, cp.full_name
  FROM rms_applications a
  JOIN rms_job_postings jp ON a.job_posting_id = jp.id
  JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id;
`);
console.table(apps.rows);

await client.end();
