import pg from 'pg';
import fs from 'fs';

const stagingEnv = fs.readFileSync('project/.env.staging', 'utf8');
const dbUrlMatch = stagingEnv.match(/DATABASE_URL=(.*)/);

const client = new pg.Client({ connectionString: dbUrlMatch[1].trim() });
await client.connect();

const rls = await client.query(`
  SELECT polname, polcmd, polroles::regrole[], polqual, polwithcheck 
  FROM pg_policy 
  WHERE polrelid = 'rms_interview_bookings'::regclass;
`);
console.log('rms_interview_bookings RLS policies:');
console.table(rls.rows);

// Also check patil's role in profiles/staff
const patilProfile = await client.query(`
  SELECT * FROM profiles WHERE email = 'patil@gmail.com';
`);
console.log('patil in profiles:');
console.table(patilProfile.rows);

await client.end();
