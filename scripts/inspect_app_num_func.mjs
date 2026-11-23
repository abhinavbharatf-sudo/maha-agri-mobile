import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
let dbUrl = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}
const u = new URL(dbUrl.trim().replace(/^postgres(ql)?:\/\//, 'http://'));
const ref = u.username.split('.')[1];
if (ref !== 'vlpschmvotaunsxcunnn') throw new Error('Not staging!');
if (dbUrl.includes('dmtetjahbxedugszztla')) throw new Error('Production URL!');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

const f = await client.query(`
  SELECT pg_get_functiondef(oid) as def
  FROM pg_proc
  WHERE proname = 'rms_generate_application_number';
`);
console.log(f.rows[0].def);

await client.end();
