import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const rls = await client.query(`
  SELECT polname, polcmd, polroles::text, pg_get_expr(polqual, polrelid) as qual, pg_get_expr(polwithcheck, polrelid) as with_check
  FROM pg_policy 
  WHERE polrelid = 'rms_interview_bookings'::regclass;
`);
console.table(rls.rows);
await client.end();
