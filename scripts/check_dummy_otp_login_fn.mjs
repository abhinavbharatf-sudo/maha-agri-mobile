import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const fn = await client.query(`
  SELECT proname, prosrc 
  FROM pg_proc 
  WHERE proname = 'rms_staging_dummy_otp_login';
`);
console.log(fn.rows[0]?.prosrc);

await client.end();
