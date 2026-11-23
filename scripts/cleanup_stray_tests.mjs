import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

const ids = [
  'd70332eb-cdd3-41a5-b904-93b47d4c3c9d',
  '92acd636-b061-4de3-8759-fe5cf8bba455',
];

for (const id of ids) {
  await pool.query('DELETE FROM public.audit_log WHERE entity_id = $1', [id]);
  await pool.query('DELETE FROM public.profiles WHERE id = $1', [id]);
  await pool.query('DELETE FROM auth.identities WHERE user_id = $1', [id]);
  await pool.query('DELETE FROM auth.users WHERE id = $1', [id]);
  console.log('Cleaned up', id);
}

const { rows } = await pool.query('SELECT count(*)::int as count FROM auth.users');
console.log('Total users remaining:', rows[0].count);
await pool.end();
