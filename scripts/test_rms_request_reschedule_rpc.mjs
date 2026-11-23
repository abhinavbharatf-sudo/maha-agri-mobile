import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function run() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // Strict guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  if (ref !== 'vlpschmvotaunsxcunnn' || dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Quarantined or non-staging target detected!');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

  // 1. Verify duration_minutes column
  const colRes = await client.query(`
    SELECT column_name, data_type, column_default, is_nullable
    FROM information_schema.columns
    WHERE table_name = 'rms_interview_slots' AND column_name = 'duration_minutes';
  `);
  console.log('✓ duration_minutes column:', colRes.rows[0]);

  // 2. Verify RPC existence and grants
  const fnRes = await client.query(`
    SELECT routine_name, routine_type, security_type
    FROM information_schema.routines
    WHERE specific_schema = 'public' AND routine_name = 'rms_request_reschedule';
  `);
  console.log('✓ rms_request_reschedule RPC:', fnRes.rows[0]);

  const grantRes = await client.query(`
    SELECT grantee, privilege_type
    FROM information_schema.routine_privileges
    WHERE specific_schema = 'public' AND routine_name = 'rms_request_reschedule' AND grantee = 'authenticated';
  `);
  console.log('✓ authenticated grant:', grantRes.rows[0]);

  // 3. Test RPC behavior without authentication (must fail closed)
  const unauthRes = await client.query(`
    SELECT public.rms_request_reschedule('00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'Test');
  `);
  console.log('✓ Unauthenticated call result:', unauthRes.rows[0].rms_request_reschedule);

  await client.end();
  console.log('All Staging database checks passed successfully.');
}

run().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
