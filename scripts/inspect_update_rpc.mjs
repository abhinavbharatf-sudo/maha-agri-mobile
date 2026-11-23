import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function inspectUpdateRpc() {
  const fns = await pool.query(`
    SELECT routine_name, routine_definition 
    FROM information_schema.routines 
    WHERE routine_schema = 'public' 
      AND routine_name = 'rms_update_staff_profile';
  `);
  console.log(fns.rows[0]?.routine_definition);
  await pool.end();
}

inspectUpdateRpc().catch(console.error);
