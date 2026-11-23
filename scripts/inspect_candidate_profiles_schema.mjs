import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function check() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const cols = await client.query(`
    SELECT column_name, data_type, is_nullable, column_default 
    FROM information_schema.columns 
    WHERE table_name = 'rms_candidate_profiles';
  `);
  console.log('rms_candidate_profiles columns:', cols.rows);

  const apps = await client.query(`
    SELECT id, candidate_id, job_posting_id, application_number 
    FROM public.rms_applications 
    WHERE candidate_id = '94f4e260-7727-4860-aa59-8b7823ae793f';
  `);
  console.log('Existing apps for candidate 90:', apps.rows);

  await client.end();
}

check().catch(console.error);
