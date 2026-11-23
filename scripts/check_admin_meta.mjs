import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT id, email, encrypted_password, raw_app_meta_data, raw_user_meta_data
    FROM auth.users
    WHERE id = '33333333-3333-3333-3333-333333333333';
  `);
  console.log(rows[0]);
  await pool.end();
}

run().catch(console.error);
