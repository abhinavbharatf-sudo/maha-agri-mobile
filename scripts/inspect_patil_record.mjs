import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const res = await client.query('SELECT user_id, full_name, mobile, gender, date_of_birth, aadhaar_hash FROM rms_candidate_profiles WHERE full_name ILIKE $1', ['%PATIL%']);
console.log('Candidate Profiles matching PATIL:');
console.log(JSON.stringify(res.rows, null, 2));

const apps = await client.query('SELECT id, application_number, candidate_id, job_posting_id, status, application_data FROM rms_applications WHERE candidate_id IN (SELECT user_id FROM rms_candidate_profiles WHERE full_name ILIKE $1)', ['%PATIL%']);
console.log('Applications matching PATIL:');
for (const a of apps.rows) {
  console.log({
    id: a.id,
    num: a.application_number,
    status: a.status,
    master_profile: a.application_data?.master_profile
  });
}

await client.end();
