import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function checkIdentitySchema() {
  const t = await pool.query("SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema IN ('identity', 'master', 'public') AND table_name IN ('users', 'profiles', 'districts')");
  console.table(t.rows);
  await pool.end();
}

checkIdentitySchema().catch(console.error);
