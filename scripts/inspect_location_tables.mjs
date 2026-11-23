import pg from 'pg';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const pool = new pg.Pool({ connectionString: loadDatabaseUrl(), ssl: { rejectUnauthorized: false } });

async function inspectMasterTables() {
  const t = await pool.query(`
    SELECT table_schema, table_name 
    FROM information_schema.tables 
    WHERE table_name LIKE '%district%' OR table_name LIKE '%taluka%' OR table_name LIKE '%state%' OR table_name LIKE '%location%'
    ORDER BY table_schema, table_name;
  `);
  console.log('LOCATION / DISTRICT TABLES:');
  console.table(t.rows);

  // Check profiles columns again
  const profCols = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles'
    ORDER BY ordinal_position;
  `);
  console.log('PROFILES COLUMNS:');
  console.table(profCols.rows);

  await pool.end();
}

inspectMasterTables().catch(console.error);
