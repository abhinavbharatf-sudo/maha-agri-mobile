import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT id, email, instance_id, aud, role, is_sso_user, is_anonymous, confirmation_token
    FROM auth.users
    WHERE id IN ('188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', '33333333-3333-3333-3333-333333333333');
  `);
  console.log(rows);
  await pool.end();
}

run().catch(console.error);
