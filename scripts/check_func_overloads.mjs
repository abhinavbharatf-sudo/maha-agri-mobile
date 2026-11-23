import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function checkFuncs() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const res = await client.query(`
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_book_interview_slot';
  `);
  console.log('Functions for rms_book_interview_slot:');
  console.log(res.rows);

  await client.end();
}

checkFuncs().catch(console.error);
