import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const trigRes = await client.query(`
  SELECT trigger_name, event_manipulation, action_statement, action_timing
  FROM information_schema.triggers
  WHERE event_object_table = 'rms_job_postings';
`);
console.table(trigRes.rows);

await client.end();
