import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT u.id, u.email, u.raw_app_meta_data, p.role_id, r.key as role_key, p.is_active, p.is_first_login, (u.encrypted_password IS NOT NULL AND u.encrypted_password != '') as has_password
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    LEFT JOIN public.rbac_roles r ON r.id = p.role_id
    ORDER BY u.created_at;
  `);
  console.table(rows);
  await pool.end();
}

run().catch(console.error);
