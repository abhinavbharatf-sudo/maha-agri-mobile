import pg from 'pg';
import fs from 'fs';

const stagingEnv = fs.readFileSync('project/.env.staging', 'utf8');
const dbUrl = stagingEnv.match(/DATABASE_URL=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

const r = await client.query(`
  SELECT pg_get_functiondef(p.oid) as def
  FROM pg_proc p
  WHERE p.proname = 'rms_request_reschedule';
`);
console.log(r.rows[0].def);
await client.end();
