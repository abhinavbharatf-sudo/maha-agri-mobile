import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();
const res = await client.query('SELECT id, application_number, job_posting_id, status FROM rms_applications WHERE application_number = $1', ['ABF-APP-000080']);
console.log('App 80:', res.rows);
await client.end();
