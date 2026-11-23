import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';
import pg from 'pg';

const dbUrl = loadDatabaseUrl();
const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function inspect() {
  console.log('Target database:', dbUrl.replace(/:[^:@]+@/, ':***@'));
  const u = await pool.query('SELECT id, email, raw_app_meta_data, raw_user_meta_data FROM auth.users WHERE email = $1', ['super_admin@abhinavbharat.org']);
  console.log('auth.users:', u.rows);

  const p = await pool.query('SELECT * FROM public.profiles WHERE email = $1', ['super_admin@abhinavbharat.org']);
  console.log('public.profiles:', p.rows);

  const allP = await pool.query('SELECT id, email, full_name, role_id, designation FROM public.profiles');
  console.log('all profiles count:', allP.rows.length);
  console.log('all profiles:', allP.rows);

  const t = await pool.query("SELECT table_schema, table_name FROM information_schema.tables WHERE table_name LIKE '%role%' OR table_name LIKE '%permission%'");
  console.log('tables:', t.rows);

  const fk = await pool.query(`
    SELECT
      tc.table_schema, 
      tc.constraint_name, 
      tc.table_name, 
      kcu.column_name, 
      ccu.table_schema AS foreign_table_schema,
      ccu.table_name AS foreign_table_name,
      ccu.column_name AS foreign_column_name 
    FROM information_schema.table_constraints AS tc 
    JOIN information_schema.key_column_usage AS kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage AS ccu
      ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_name = 'profiles' AND kcu.column_name = 'role_id';
  `);
  console.log('profiles role_id FK:', fk.rows);

  const uAbf = await pool.query("SELECT id, email FROM auth.users WHERE email LIKE '%abhinav%'");
  console.log('auth.users abhinav:', uAbf.rows);
  const pAbf = await pool.query("SELECT id, email, full_name FROM public.profiles WHERE email LIKE '%abhinav%'");
  console.log('profiles abhinav:', pAbf.rows);

  const perms = await pool.query("SELECT r.key, p.key as perm_key FROM public.rbac_role_permissions rp JOIN public.rbac_roles r ON rp.role_id = r.id JOIN public.rbac_permissions p ON rp.permission_id = p.id WHERE r.key = 'super_admin'");
  console.log('super_admin permissions:', perms.rows.map(x => x.perm_key));

  await pool.end();
}

inspect().catch(e => {
  console.error(e);
  process.exit(1);
});
