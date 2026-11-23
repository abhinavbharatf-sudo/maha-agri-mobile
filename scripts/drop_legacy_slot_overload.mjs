import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function dropOverload() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // 1. Strict Fail-Closed Staging Guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  console.log('Target Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got: ' + ref);
  }
  if (dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production reference detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

  // 2. Drop the legacy 2-parameter overload
  console.log('Dropping legacy overload: public.rms_book_interview_slot(uuid, uuid)...');
  await client.query('DROP FUNCTION IF EXISTS public.rms_book_interview_slot(uuid, uuid);');

  // 3. Verify exactly one function remains in pg_proc
  const res = await client.query(`
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_book_interview_slot';
  `);
  console.log('Remaining functions in pg_proc for rms_book_interview_slot:');
  console.log(res.rows);

  if (res.rows.length !== 1) {
    throw new Error('FAIL: Expected exactly 1 function, found ' + res.rows.length);
  }

  // 4. Ensure EXECUTE grant to authenticated and anon
  await client.query(`
    GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(uuid, uuid, text) TO authenticated, anon;
  `);

  console.log('Function overload ambiguity successfully resolved.');
  await client.end();
}

dropOverload().catch(err => {
  console.error(err);
  process.exit(1);
});
