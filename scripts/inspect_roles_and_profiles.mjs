import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

const { rows: roles } = await pool.query('SELECT * FROM public.rbac_roles');
console.log('RBAC Roles:', roles);

const { rows: profiles } = await pool.query(`
  SELECT p.id, p.email, p.full_name, p.employee_code, p.designation, p.department, r.key as role_key
  FROM public.profiles p
  LEFT JOIN public.rbac_roles r ON r.id = p.role_id
  ORDER BY p.created_at ASC
`);
console.log('\nAll Profiles:');
console.table(profiles);

await pool.end();
