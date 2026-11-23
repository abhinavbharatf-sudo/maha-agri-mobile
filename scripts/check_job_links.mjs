import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const res = await client.query('SELECT id, title, workflow_template_id FROM rms_job_postings');
console.table(res.rows);

await client.end();
