import pg from 'pg';
import fs from 'fs';
import path from 'path';

const { Client } = pg;

async function run() {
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

  const migrationPath = path.resolve('supabase/migrations/20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');

  console.log('Connecting to Staging Supabase (vlpschmvotaunsxcunnn)...');
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log('Connected.');

  console.log('Applying migration...');
  await client.query(sql);
  console.log('Migration executed successfully.');

  // Verification 1: Column exists
  const colRes = await client.query(`
    SELECT column_name, data_type, column_default, is_nullable
    FROM information_schema.columns
    WHERE table_name = 'rms_interview_slots' AND column_name = 'duration_minutes';
  `);
  console.log('duration_minutes column info:', colRes.rows);

  // Verification 2: Function exists and permissions
  const fnRes = await client.query(`
    SELECT routine_name, routine_type, security_type
    FROM information_schema.routines
    WHERE specific_schema = 'public' AND routine_name = 'rms_request_reschedule';
  `);
  console.log('rms_request_reschedule routine info:', fnRes.rows);

  await client.end();
  console.log('Done.');
}

run().catch(err => {
  console.error('Migration error:', err);
  process.exit(1);
});
