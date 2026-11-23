import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PROD_REF = 'dmtetjahbxedugszztla';

// Read .env.staging
const envPath = path.resolve(__dirname, '../.env.staging');
if (!fs.existsSync(envPath)) {
  console.error(`FATAL: .env.staging not found at ${envPath}`);
  process.exit(1);
}

const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().split('=')[1].trim();
  }
}

if (!dbUrl) {
  console.error('FATAL: DATABASE_URL not found in .env.staging');
  process.exit(1);
}

// Strict Safety Guard: verify staging project ref
if (!dbUrl.includes(STAGING_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL does not match staging ref: ${STAGING_REF}`);
  process.exit(1);
}

if (dbUrl.includes(PROD_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL contains production ref: ${PROD_REF}! ABORTING.`);
  process.exit(1);
}

console.log(`[BACKUP] Target verified: STAGING ref ${STAGING_REF}`);

const { Client } = pg;
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function runBackup() {
  await client.connect();
  console.log('[BACKUP] Connected to Staging PostgreSQL database.');

  // Find all tables starting with rms_
  const tablesRes = await client.query(`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
      AND (
        table_name LIKE 'rms_interview%' 
        OR table_name LIKE 'rms_evaluation%' 
        OR table_name LIKE 'rms_reschedule%'
        OR table_name LIKE 'rms_no_show%'
        OR table_name LIKE 'rms_technical%'
      )
    ORDER BY table_name;
  `);

  const tables = tablesRes.rows.map(r => r.table_name);
  console.log(`[BACKUP] Found ${tables.length} tables to back up:`, tables);

  const backupData = {
    timestamp: new Date().toISOString(),
    projectRef: STAGING_REF,
    tables: {}
  };

  for (const table of tables) {
    // Get column definitions
    const colRes = await client.query(`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position;
    `, [table]);

    // Get rows
    const dataRes = await client.query(`SELECT * FROM public."${table}";`);

    backupData.tables[table] = {
      columns: colRes.rows,
      rowCount: dataRes.rows.length,
      rows: dataRes.rows
    };
    console.log(`[BACKUP] Backed up ${table}: ${dataRes.rows.length} rows`);
  }

  const backupFile = path.resolve(__dirname, 'pre_interview_system_backup.json');
  fs.writeFileSync(backupFile, JSON.stringify(backupData, null, 2), 'utf8');
  console.log(`[BACKUP] Backup completed successfully to ${backupFile}`);

  await client.end();
}

runBackup().catch(err => {
  console.error('[BACKUP] Error running backup:', err);
  process.exit(1);
});
