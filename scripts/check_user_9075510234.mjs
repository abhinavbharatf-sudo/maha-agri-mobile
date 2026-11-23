import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const profile = await client.query('SELECT * FROM rms_candidate_profiles WHERE user_id = $1', ['c1f289bf-570b-4230-b882-9299e954acff']);
console.log('Profile for 9075510234:');
console.log(JSON.stringify(profile.rows[0], null, 2));

const apps = await client.query('SELECT id, application_number, job_posting_id, status, application_data FROM rms_applications WHERE candidate_id = $1', ['c1f289bf-570b-4230-b882-9299e954acff']);
console.log('Applications count:', apps.rows.length);
for (const a of apps.rows) {
  console.log({
    id: a.id,
    app_num: a.application_number,
    status: a.status,
    master_profile: a.application_data?.master_profile
  });
}

await client.end();
