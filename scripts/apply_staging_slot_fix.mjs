import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function executeFix() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // 1. Strict Project Reference Verification Guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  console.log('Detected project reference:', ref);

  if (ref !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Project reference ' + ref + ' does not match expected Staging project vlpschmvotaunsxcunnn! Aborting.');
  }
  if (dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: ABF DIGITAL Production reference detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

  // 2. Apply least-privilege SELECT grant to anon
  console.log('Applying GRANT SELECT ON public.rms_interview_slots TO anon...');
  await client.query('GRANT SELECT ON public.rms_interview_slots TO anon;');

  // 3. Add dedicated SELECT RLS policy for anon
  console.log('Creating RLS policy rms_slots_anon_select...');
  await client.query('DROP POLICY IF EXISTS "rms_slots_anon_select" ON public.rms_interview_slots;');
  await client.query(`
    CREATE POLICY "rms_slots_anon_select" ON public.rms_interview_slots
      FOR SELECT TO anon
      USING (status = ANY (ARRAY['available'::text, 'open'::text]));
  `);

  // 4. Verify table grants for anon
  const grantsRes = await client.query(`
    SELECT grantee, privilege_type 
    FROM information_schema.role_table_grants 
    WHERE table_name = 'rms_interview_slots' AND grantee = 'anon';
  `);
  console.log('Current grants for anon on rms_interview_slots:');
  console.log(grantsRes.rows);

  // 5. Verify RLS policies on rms_interview_slots
  const policiesRes = await client.query(`
    SELECT policyname, roles, cmd, qual 
    FROM pg_policies 
    WHERE tablename = 'rms_interview_slots';
  `);
  console.log('Active RLS policies on rms_interview_slots:');
  console.log(policiesRes.rows);

  await client.end();
  console.log('Database permission fix completed successfully.');
}

executeFix().catch(err => {
  console.error(err);
  process.exit(1);
});
