import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function checkRoleHelpers() {
  const fns = await pool.query(`
    SELECT routine_name 
    FROM information_schema.routines 
    WHERE routine_schema = 'public' 
      AND (routine_name LIKE '%role%' OR routine_name LIKE '%admin%' OR routine_name LIKE '%access%');
  `);
  console.log('ROLE HELPER FUNCTIONS:');
  console.table(fns.rows);
  await pool.end();
}

checkRoleHelpers().catch(console.error);
