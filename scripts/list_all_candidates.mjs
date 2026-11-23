import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const profiles = await client.query(`
  SELECT cp.id, cp.candidate_id, cp.full_name, cp.mobile, cp.created_at,
    (SELECT count(*) FROM rms_applications WHERE candidate_id = cp.id) as app_count
  FROM rms_candidate_profiles cp
  ORDER BY cp.created_at ASC;
`);
console.table(profiles.rows);

await client.end();
