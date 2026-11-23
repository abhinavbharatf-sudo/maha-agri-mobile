import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function run() {
  const { rows } = await pool.query(`
    SELECT tgname, pg_get_triggerdef(oid) as def
    FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass;
  `);
  for (const r of rows) {
    console.log(`\n=== TRIGGER ${r.tgname} ===\n${r.def}`);
  }
  await pool.end();
}

run().catch(console.error);
