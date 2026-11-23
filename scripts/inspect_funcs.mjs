import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function inspectFuncs() {
  const fns = await pool.query(`
    SELECT routine_name, routine_definition 
    FROM information_schema.routines 
    WHERE routine_schema = 'public' 
      AND routine_name IN ('is_admin', 'is_hr_or_admin', 'check_staff_access_permitted');
  `);
  for (const row of fns.rows) {
    console.log(`=== ${row.routine_name} ===`);
    console.log(row.routine_definition);
  }
  await pool.end();
}

inspectFuncs().catch(console.error);
