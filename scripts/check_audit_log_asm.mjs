import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const cols = await client.query(`
  SELECT column_name, data_type 
  FROM information_schema.columns 
  WHERE table_schema = 'public' AND table_name = 'audit_log';
`);
console.table(cols.rows);

const auditRes = await client.query(`
  SELECT id, action, entity_type, entity_id, metadata, created_at 
  FROM audit_log 
  WHERE entity_id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'
     OR metadata::text ILIKE '%Area Sales Manager%'
     OR metadata::text ILIKE '%feb0f61f%'
  ORDER BY created_at DESC LIMIT 10;
`);
console.table(auditRes.rows);

await client.end();
