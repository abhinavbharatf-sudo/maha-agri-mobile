import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

const depCheck = await client.query(`
  SELECT 
    d.classid::regclass,
    d.objid,
    d.refobjid::regclass,
    p.proname
  FROM pg_depend d
  JOIN pg_proc p ON p.oid = d.objid
  WHERE p.proname = 'rms_list_staff_directory';
`);
console.log('Dependencies on rms_list_staff_directory:', depCheck.rows);

await client.end();
