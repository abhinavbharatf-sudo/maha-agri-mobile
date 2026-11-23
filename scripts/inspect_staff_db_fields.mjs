import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function inspect() {
  const cols = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles'
    ORDER BY ordinal_position;
  `);
  console.log('PROFILES COLUMNS:');
  console.table(cols.rows);

  const patil = await pool.query("SELECT * FROM public.profiles WHERE email = 'patil@gmail.com'");
  console.log('PATIL PROFILE:', patil.rows[0]);

  // Check audit_log RLS and policies
  const auditPolicies = await pool.query(`
    SELECT policyname, permissive, roles, cmd, qual, with_check 
    FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'audit_log';
  `);
  console.log('AUDIT_LOG POLICIES:', auditPolicies.rows);

  // Check users table columns if present
  const userCols = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'users'
    ORDER BY ordinal_position;
  `);
  console.log('USERS TABLE COLUMNS (if any):', userCols.rows);

  await pool.end();
}

inspect().catch(console.error);
