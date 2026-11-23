import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn') || dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('FATAL SAFETY VIOLATION: Database URL mismatch.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const targetIds = [
  '0f7edd2a-41d4-48a8-a897-0092c0b38171',
  '9f6f07af-f09d-46e8-b176-cdd442dac631',
  'b6935672-4262-43ce-bf72-b79a1bcdfa2b',
  'fed1dfd3-bfc1-40af-8e3d-deb1d3858fed',
];

const res = await client.query('DELETE FROM rms_job_postings WHERE id = ANY($1)', [targetIds]);
console.log(`Rollback completed: deleted ${res.rowCount} restored jobs.`);

await client.end();
