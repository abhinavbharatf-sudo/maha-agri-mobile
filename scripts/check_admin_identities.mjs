import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT * FROM auth.identities WHERE user_id = '33333333-3333-3333-3333-333333333333';
  `);
  console.log('Admin identities count:', rows.length);
  await pool.end();
}

run().catch(console.error);
