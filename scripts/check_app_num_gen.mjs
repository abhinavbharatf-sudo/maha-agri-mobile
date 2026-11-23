import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const seq = await client.query(`
  SELECT last_value FROM pg_sequences WHERE sequencename LIKE '%application%' OR sequencename LIKE '%rms%';
`);
console.log('Sequences:', seq.rows);

const func = await client.query(`
  SELECT proname, prosrc FROM pg_proc WHERE proname LIKE '%application_number%';
`);
console.log('App number generator function:', func.rows[0]);

await client.end();
