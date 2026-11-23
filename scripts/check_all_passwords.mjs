import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT id, email, encrypted_password
    FROM auth.users;
  `);
  for (const r of rows) {
    console.log(`${r.id} | ${r.email} | pwd: ${r.encrypted_password ? r.encrypted_password.substring(0, 15) + '...' : 'NULL'}`);
  }
  await pool.end();
}

run().catch(console.error);
