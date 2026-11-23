import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('Target database URL does not match staging ref: vlpschmvotaunsxcunnn');
  process.exit(1);
}

if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ABORT: Attempting to connect to production database reference!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('Connected to Staging Supabase (vlpschmvotaunsxcunnn). Applying migration...');

const sql = fs.readFileSync('supabase/migrations/20261121224500_add_rms_resolve_candidate_application.sql', 'utf8');
await client.query('BEGIN');
try {
  await client.query(sql);
  await client.query('COMMIT');
  console.log('Successfully deployed 20261121224500_add_rms_resolve_candidate_application.sql!');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Migration failed, rolled back:', err);
  process.exit(1);
} finally {
  await client.end();
}
