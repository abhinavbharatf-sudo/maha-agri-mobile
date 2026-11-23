import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function checkEmployeeCode() {
  const codeCols = await pool.query(`
    SELECT table_schema, table_name, column_name 
    FROM information_schema.columns 
    WHERE column_name LIKE '%employee%' OR column_name LIKE '%code%'
    ORDER BY table_schema, table_name;
  `);
  console.log('COLUMNS with employee or code:');
  console.table(codeCols.rows);

  const u = await pool.query("SELECT id, email, raw_user_meta_data, raw_app_meta_data FROM auth.users WHERE email = 'patil@gmail.com'");
  console.log('PATIL AUTH USER META:', u.rows[0]);

  const allU = await pool.query("SELECT id, email, raw_user_meta_data, raw_app_meta_data FROM auth.users");
  console.log('ALL AUTH USERS META:');
  console.log(allU.rows.map(r => ({ email: r.email, user_meta: r.raw_user_meta_data, app_meta: r.raw_app_meta_data })));

  await pool.end();
}

checkEmployeeCode().catch(console.error);
