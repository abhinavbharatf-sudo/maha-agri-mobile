import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

async function run() {
  const pool = new pg.Pool({
    connectionString: loadDatabaseUrl(),
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
  });

  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.email, p.full_name, p.designation, p.department, p.role_id, r.key as role_key, r.name as role_name
      FROM public.profiles p
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id
      WHERE p.id IN ('188cbd6a-2d8d-4ead-b5cb-cb4c4eb6c976', 'f97e87bf-b065-4ca9-8b6b-455f68914b4c', '33333333-3333-3333-3333-333333333333');
    `);
    console.table(rows);
  } finally {
    await pool.end();
  }
}

run().catch(console.error);
