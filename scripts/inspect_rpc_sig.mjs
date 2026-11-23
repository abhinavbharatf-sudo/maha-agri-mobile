import pg from 'pg';
import fs from 'fs';
const envPath = fs.existsSync('.env.staging') ? '.env.staging' : 'project/.env.staging';
const env = fs.readFileSync(envPath, 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const res = await client.query(`
  SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as ret
  FROM pg_proc p
  WHERE p.proname = 'rms_book_interview_slot'
`);
console.log('Overloads of rms_book_interview_slot:', res.rows);
await client.end();
