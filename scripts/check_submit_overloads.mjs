import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const res = await client.query(`
  SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as identity_args, pg_get_function_arguments(p.oid) as full_args
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' AND p.proname = 'rms_submit_candidate_application';
`);

console.table(res.rows);

await client.end();
