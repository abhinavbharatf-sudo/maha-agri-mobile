import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const apps = await client.query(`
  SELECT id, application_number, candidate_id, status 
  FROM rms_applications 
  WHERE job_posting_id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809';
`);
console.log('Applications on Staging for feb0f61f:', apps.rows.length);

const slots = await client.query(`
  SELECT id, slot_date, slot_time 
  FROM rms_interview_slots 
  WHERE job_posting_id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809';
`);
console.log('Slots on Staging for feb0f61f:', slots.rows.length);

await client.end();
