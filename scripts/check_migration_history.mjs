import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function check() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const tables = await client.query(`
    SELECT table_schema, table_name 
    FROM information_schema.tables 
    WHERE table_name LIKE '%migration%'
  `);
  console.log('Migration tables found:', tables.rows);

  for (const t of tables.rows) {
    const fullTable = `"${t.table_schema}"."${t.table_name}"`;
    try {
      const recs = await client.query(`SELECT * FROM ${fullTable} ORDER BY 1 DESC LIMIT 10`);
      console.log(`Records in ${fullTable}:`, recs.rows);
    } catch (e) {
      console.log(`Error reading ${fullTable}:`, e.message);
    }
  }

  // Also check public privileges on rms_request_reschedule
  const privs = await client.query(`
    SELECT grantee, privilege_type 
    FROM information_schema.routine_privileges 
    WHERE routine_name = 'rms_request_reschedule';
  `);
  console.log('Privileges on rms_request_reschedule:', privs.rows);

  await client.end();
}

check().catch(e => {
  console.error(e);
  process.exit(1);
});
