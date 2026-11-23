import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function checkProfilesPolicies() {
  const p = await pool.query(`
    SELECT policyname, permissive, roles, cmd, qual, with_check 
    FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'profiles';
  `);
  console.log('PROFILES POLICIES:');
  console.table(p.rows);

  const trgs = await pool.query(`
    SELECT trigger_name, event_manipulation, action_statement 
    FROM information_schema.triggers 
    WHERE event_object_schema = 'public' AND event_object_table = 'profiles';
  `);
  console.log('PROFILES TRIGGERS:');
  console.table(trgs.rows);

  await pool.end();
}

checkProfilesPolicies().catch(console.error);
