import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('Target database URL does not match staging ref: vlpschmvotaunsxcunnn');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const res = await client.query(`
  SELECT pg_get_functiondef(p.oid) as def
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' AND p.proname = 'rms_submit_candidate_application';
`);

console.log('Current definition of rms_submit_candidate_application on Staging:');
console.log(res.rows[0]?.def);

await client.end();
