import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT pg_get_functiondef('handle_password_change_clear_first_login'::regproc) as def;
  `);
  console.log(rows[0].def);
  await pool.end();
}

run().catch(console.error);
