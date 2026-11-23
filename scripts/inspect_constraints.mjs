import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function checkConstraints() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const res = await client.query(`
    SELECT conname, contype, pg_get_constraintdef(oid) 
    FROM pg_constraint 
    WHERE conrelid = 'public.rms_applications'::regclass;
  `);
  console.log('Constraints on rms_applications:');
  console.log(res.rows);

  await client.end();
}

checkConstraints().catch(console.error);
