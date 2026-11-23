import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT proname, pg_get_functiondef(oid) as def
    FROM pg_proc
    WHERE proname IN ('is_admin', 'is_hr_or_admin');
  `);
  for (const r of rows) {
    console.log(`\n=== FUNCTION ${r.proname} ===\n${r.def}`);
  }
  await pool.end();
}

run().catch(console.error);
