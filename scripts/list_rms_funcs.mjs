import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const res = await client.query(`
  SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' AND p.proname ILIKE 'rms_%'
  ORDER BY p.proname;
`);

console.log('RMS functions on Staging:');
for (const row of res.rows) {
  console.log(`${row.proname}(${row.args})`);
}

await client.end();
