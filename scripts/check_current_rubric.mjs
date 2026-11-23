import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envPath = path.resolve(__dirname, '../.env.staging');
const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().slice('DATABASE_URL='.length).trim();
  }
}

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('FATAL: Not staging!');
  process.exit(1);
}

const { Client } = pg;
const client = new Client({ connectionString: dbUrl });

async function check() {
  await client.connect();
  const res = await client.query(`
    SELECT t.name as template_name, c.name as criterion_name, c.max_marks, c.weight, c.sort_order
    FROM rms_evaluation_criteria c
    JOIN rms_evaluation_templates t ON c.template_id = t.id
    ORDER BY c.sort_order;
  `);
  console.table(res.rows);
  await client.end();
}

check().catch(console.error);
