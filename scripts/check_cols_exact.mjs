import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const cols = await client.query(`
  SELECT table_name, column_name, data_type 
  FROM information_schema.columns 
  WHERE table_schema = 'public' 
    AND table_name IN ('rms_interview_bookings', 'rms_interview_evaluations', 'rms_interview_slots', 'rms_applications')
  ORDER BY table_name, ordinal_position;
`);
console.table(cols.rows);

await client.end();
