import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const res = await client.query(`
  SELECT column_name, data_type 
  FROM information_schema.columns 
  WHERE table_name = 'rms_job_postings' 
  ORDER BY ordinal_position;
`);
console.log('Total columns in rms_job_postings:', res.rows.length);
console.log(res.rows.map(r => `${r.column_name} (${r.data_type})`));

await client.end();
