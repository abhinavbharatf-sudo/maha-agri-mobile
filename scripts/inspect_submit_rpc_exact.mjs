import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const res = await client.query(`
  SELECT proname, prosrc, pg_get_function_arguments(p.oid) as args
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' AND proname = 'rms_submit_candidate_application'
`);

console.log('ARGS:', res.rows[0].args);
console.log('SRC:\n', res.rows[0].prosrc);

await client.end();
