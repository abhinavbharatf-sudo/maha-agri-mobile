import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const apps = await client.query(`
  SELECT a.id, a.application_number, a.status, a.created_at, cp.full_name, cp.mobile, cp.candidate_id
  FROM rms_applications a
  LEFT JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id
  ORDER BY a.created_at DESC
  LIMIT 15;
`);
console.table(apps.rows);

await client.end();
