import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function run() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  if (ref !== 'vlpschmvotaunsxcunnn' || dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Quarantined or non-staging target detected!');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  // 1. Check constraints on _maha_migration_history
  const conRes = await client.query(`
    SELECT conname, contype 
    FROM pg_constraint c 
    JOIN pg_class t ON t.oid = c.conrelid 
    WHERE t.relname = '_maha_migration_history';
  `);
  console.log('Constraints on _maha_migration_history:', conRes.rows);

  // 2. Max batch_id
  const batchRes = await client.query(`
    SELECT COALESCE(MAX(batch_id), 0) as max_batch FROM public._maha_migration_history;
  `);
  const nextBatch = parseInt(batchRes.rows[0].max_batch, 10) + 1;
  console.log('Next batch_id:', nextBatch);

  // 3. Reconcile 20261123210000 safely and idempotently
  const insertSql = `
    INSERT INTO public._maha_migration_history (version, name, batch_id, applied_at)
    SELECT '20261123210000', 'rms_interview_slot_duration_and_self_service_reschedule', $1, now()
    WHERE NOT EXISTS (
      SELECT 1 FROM public._maha_migration_history WHERE version = '20261123210000'
    );
  `;
  const insertRes = await client.query(insertSql, [nextBatch]);
  console.log('Reconciliation insert result:', insertRes.rowCount ? 'Inserted 1 row' : 'Already recorded');

  // 4. Verify entry in _maha_migration_history
  const rec = await client.query(`
    SELECT * FROM public._maha_migration_history WHERE version = '20261123210000';
  `);
  console.log('Verified migration record:', rec.rows[0]);

  await client.end();
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
