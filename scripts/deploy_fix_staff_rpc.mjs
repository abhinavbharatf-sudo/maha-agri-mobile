import fs from 'fs';
import path from 'path';
import pg from 'pg';
import {
  loadDatabaseUrl,
  validateDatabaseUrl,
  maskConnectionString,
  STAGING_PROJECT_REF,
  PRODUCTION_PROJECT_REF
} from './deploy_batch1.mjs';

const { Client } = pg;

console.log('====================================================================');
console.log('MAHA-AGRI: Deploy Fix Staff Directory RPC Parameters');
console.log(`Target:      MAHA-AGRI-STAGING (${STAGING_PROJECT_REF})`);
console.log('====================================================================\n');

const dbUrl = loadDatabaseUrl();
if (!dbUrl) {
  console.error('CRITICAL ABORT: DATABASE_URL could not be located.');
  process.exit(1);
}

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`VALIDATION FAILED: ${validation.error}`);
  process.exit(1);
}

const isStagingTarget = validation.parsed.username.includes(STAGING_PROJECT_REF) || validation.parsed.hostname.includes(STAGING_PROJECT_REF);
const isProdTarget = validation.parsed.username.includes(PRODUCTION_PROJECT_REF) || validation.parsed.hostname.includes(PRODUCTION_PROJECT_REF);

if (!isStagingTarget || isProdTarget) {
  console.error('CRITICAL ABORT: Target is NOT verified Staging. Aborting.');
  process.exit(1);
}

console.log(`✅ [SAFETY] Verified Staging destination (${STAGING_PROJECT_REF})`);
console.log(`✅ [SAFETY] Confirmed Production is blocked (${PRODUCTION_PROJECT_REF})`);
console.log(`Connecting to: ${maskConnectionString(dbUrl)}...`);

const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

try {
  const sqlFile = path.resolve('project/supabase/migrations/20261108160000_fix_staff_directory_rpc_parameters.sql');
  const sqlContent = fs.readFileSync(sqlFile, 'utf8');

  console.log('\nApplying migration 20261108160000_fix_staff_directory_rpc_parameters.sql...');
  await client.query('BEGIN;');
  await client.query(sqlContent);
  await client.query('COMMIT;');
  console.log('✅ Migration applied successfully.');

  // Explicitly notify PostgREST to reload schema cache
  await client.query("NOTIFY pgrst, 'reload schema';");
  console.log("✅ Sent NOTIFY pgrst, 'reload schema'");

  // Verify new function signature in pg_proc
  const fnRes = await client.query(`
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_arguments(p.oid) as full_args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_list_staff_directory';
  `);
  console.log('\nVerified Deployed RPC:');
  console.log('  Function:', fnRes.rows[0]?.proname);
  console.log('  Args:', fnRes.rows[0]?.args);
  console.log('  Full Args:', fnRes.rows[0]?.full_args);

} catch (err) {
  await client.query('ROLLBACK;').catch(() => {});
  console.error('❌ Deployment error:', err);
  process.exit(1);
} finally {
  await client.end();
}
