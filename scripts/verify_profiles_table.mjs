import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function verifyProfiles() {
  const { rows } = await pool.query(`
    SELECT p.id, p.email, p.full_name, p.employee_code, p.designation, p.department, p.assigned_district, p.assigned_taluka, p.assigned_location, r.key as role_key
    FROM public.profiles p
    LEFT JOIN public.rbac_roles r ON p.role_id = r.id
    ORDER BY p.created_at ASC;
  `);
  console.table(rows);
  await pool.end();
}

verifyProfiles().catch(console.error);
