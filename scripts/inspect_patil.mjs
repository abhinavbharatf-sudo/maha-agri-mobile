import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';
import pg from 'pg';

const dbUrl = loadDatabaseUrl();
const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function inspect() {
  const u = await pool.query("SELECT id, email, raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE email = 'patil@gmail.com'");
  console.log('auth.users patil:', u.rows);

  const p = await pool.query("SELECT * FROM public.profiles WHERE email = 'patil@gmail.com'");
  console.log('public.profiles patil:', p.rows);

  const idents = await pool.query("SELECT id, provider, user_id FROM auth.identities WHERE user_id = '79171301-8516-4845-a048-1e479866bc58'");
  console.log('identities:', idents.rows);

  const audit = await pool.query("SELECT * FROM public.audit_log WHERE entity_id = '79171301-8516-4845-a048-1e479866bc58'");
  console.log('audit:', audit.rows);

  await pool.end();
}

inspect().catch(e => {
  console.error(e);
  process.exit(1);
});
