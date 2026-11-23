import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const p = await pool.query('SELECT id, email, full_name, is_first_login, role_id, is_active FROM public.profiles WHERE email = $1', ['super_admin@abhinavbharat.org']);
  console.log('PROFILES:', p.rows);

  const u = await pool.query('SELECT id, email, raw_app_meta_data, raw_user_meta_data, encrypted_password FROM auth.users WHERE email = $1', ['super_admin@abhinavbharat.org']);
  console.log('AUTH.USERS:', u.rows.map(r => ({ id: r.id, email: r.email, raw_app_meta_data: r.raw_app_meta_data, raw_user_meta_data: r.raw_user_meta_data, has_pw: Boolean(r.encrypted_password) })));

  const ident = await pool.query('SELECT id, user_id, identity_data, provider FROM auth.identities WHERE user_id = $1', [u.rows[0]?.id]);
  console.log('AUTH.IDENTITIES:', ident.rows);

  await pool.end();
}

run().catch(console.error);
