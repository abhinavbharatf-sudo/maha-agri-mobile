import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('Target database URL does not match staging ref: vlpschmvotaunsxcunnn');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const res = await client.query(`
  SELECT id, title, slug, status, is_trashed, closing_date, application_close_date, never_close_applications, created_at, updated_at
  FROM rms_job_postings
  ORDER BY created_at DESC;
`);

console.log('Total jobs in rms_job_postings:', res.rows.length);
console.table(res.rows);

const targetIds = [
  '0f7edd2a-41d4-48a8-a897-0092c0b38171', // Sales Executive
  '9f6f07af-f09d-46e8-b176-cdd442dac631', // Taluka Co-ordinator
  'b6935672-4262-43ce-bf72-b79a1bcdfa2b', // MAHA-AGRIDOOT
  'fed1dfd3-bfc1-40af-8e3d-deb1d3858fed', // District Co-ordinator
];

console.log('\n--- Specific target jobs ---');
for (const id of targetIds) {
  const job = res.rows.find(r => r.id === id);
  if (job) {
    console.log(`Found [${job.title}] (${job.id}): status=${job.status}, is_trashed=${job.is_trashed}, closing_date=${job.closing_date}, never_close=${job.never_close_applications}`);
  } else {
    console.log(`NOT FOUND: ${id}`);
  }
}

await client.end();
