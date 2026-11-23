import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function run() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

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

  // 1. Task A: Execute Permissions Hardening
  console.log('Applying permissions hardening for public.rms_request_reschedule...');
  await client.query(`
    REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO postgres;
    GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO service_role;
  `);

  const privs = await client.query(`
    SELECT grantee, privilege_type 
    FROM information_schema.routine_privileges 
    WHERE specific_schema = 'public' AND routine_name = 'rms_request_reschedule'
    ORDER BY grantee;
  `);
  console.log('Effective permissions on rms_request_reschedule:');
  console.log(privs.rows);

  // 2. Task B: Inspect _maha_migration_history
  console.log('\n--- Task B: Migration Tracking Investigation ---');
  const cols = await client.query(`
    SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = '_maha_migration_history'
    ORDER BY ordinal_position;
  `);
  console.log('_maha_migration_history columns:', cols.rows);

  const history = await client.query(`
    SELECT * FROM public._maha_migration_history ORDER BY applied_at DESC LIMIT 15;
  `);
  console.log('Recent records in _maha_migration_history:');
  console.log(history.rows);

  // Check Supabase official schema_migrations table
  const supabaseMigrationsCheck = await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables 
      WHERE table_schema = 'supabase_migrations' AND table_name = 'schema_migrations'
    ) as exists;
  `);
  console.log('Does supabase_migrations.schema_migrations exist?', supabaseMigrationsCheck.rows[0].exists);

  if (supabaseMigrationsCheck.rows[0].exists) {
    const sbMig = await client.query(`
      SELECT * FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 10;
    `);
    console.log('supabase_migrations.schema_migrations records:', sbMig.rows);
  }

  await client.end();
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
