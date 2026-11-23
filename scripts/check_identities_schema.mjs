import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT id, user_id, provider, provider_id, email FROM auth.identities;
  `);
  console.table(rows);
  await pool.end();
}

run().catch(console.error);
