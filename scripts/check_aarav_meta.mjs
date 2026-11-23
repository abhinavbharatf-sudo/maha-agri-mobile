import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT id, email, raw_app_meta_data, raw_user_meta_data
    FROM auth.users
    WHERE id = '188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976';
  `);
  console.log(rows[0]);
  await pool.end();
}

run().catch(console.error);
