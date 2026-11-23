import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function listUsers() {
  const { rows } = await pool.query('SELECT u.id, u.email, p.full_name, p.designation, r.key as role_key FROM auth.users u LEFT JOIN public.profiles p ON u.id = p.id LEFT JOIN public.rbac_roles r ON p.role_id = r.id ORDER BY u.created_at ASC');
  console.log('All Users in Staging:');
  console.table(rows);
  await pool.end();
}

listUsers().catch(console.error);
