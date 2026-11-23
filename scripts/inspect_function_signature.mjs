import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

const res = await client.query(`
  SELECT 
    p.proname,
    pg_get_function_identity_arguments(p.oid) as args,
    pg_get_function_arguments(p.oid) as full_args,
    pg_get_functiondef(p.oid) as def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'rms_list_staff_directory';
`);

console.log('Functions found:', res.rows.length);
res.rows.forEach((r, idx) => {
  console.log(`\nFunction #${idx + 1}:`);
  console.log('proname:', r.proname);
  console.log('args:', r.args);
  console.log('full_args:', r.full_args);
  console.log('def:\n', r.def);
});

// Also check permissions/grants on rms_list_staff_directory
const grants = await client.query(`
  SELECT grantee, privilege_type
  FROM information_schema.routine_privileges
  WHERE routine_name = 'rms_list_staff_directory';
`);
console.log('\nGrants on rms_list_staff_directory:', grants.rows);

await client.end();
