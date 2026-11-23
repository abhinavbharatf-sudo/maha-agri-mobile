import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const testJobIds = [
  '1ea25988-c6c2-4ec7-94cb-2c70734531be',
  '467d3db9-6079-45a5-acad-2cd9f4f7c4d5',
  '7a3601d6-b285-4927-b3e1-60a37d049e31'
];

const appIds = [
  'ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad',
  '3f7477ce-df1f-4771-b0af-73f8597feb6f',
  '8cfcc155-4c5c-41c2-8eee-a88d1ef68607',
  '3a935066-ec17-46c2-8a21-6f48b79d5eb1',
  '5466ae00-cc6a-47f7-886d-740303a7b875'
];

const bookingIds = [
  'eb8abb00-aec7-4c34-9aca-c796660ea615',
  '93bf1d44-ed87-46a4-a1d6-a370fa283b80',
  'd71dd337-4cd2-4443-be5d-9ef0db160a19',
  'b78df575-9233-4539-bfa9-7b05f8ae6ced'
];

const allTargetUuids = [...testJobIds, ...appIds, ...bookingIds];

const tablesRes = await client.query(`
  SELECT table_name 
  FROM information_schema.tables 
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
`);

console.log('Searching all public tables for any occurrence of target UUIDs...');
for (const row of tablesRes.rows) {
  const t = row.table_name;
  const colsRes = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = $1 AND data_type IN ('uuid', 'text');
  `, [t]);

  for (const c of colsRes.rows) {
    try {
      let q;
      if (c.data_type === 'uuid') {
        q = `SELECT count(*) FROM ${t} WHERE ${c.column_name} = ANY($1::uuid[])`;
        const res = await client.query(q, [allTargetUuids]);
        if (Number(res.rows[0].count) > 0) {
          console.log(`FOUND: ${t}.${c.column_name} has ${res.rows[0].count} matching rows`);
        }
      } else if (c.data_type === 'text') {
        q = `SELECT count(*) FROM ${t} WHERE ${c.column_name} = ANY($1::text[])`;
        const res = await client.query(q, [allTargetUuids]);
        if (Number(res.rows[0].count) > 0) {
          console.log(`FOUND: ${t}.${c.column_name} has ${res.rows[0].count} matching rows`);
        }
      }
    } catch (err) {}
  }
}

await client.end();
console.log('Search complete.');
