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

// Strictly verify Staging
if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('FATAL: Not staging!');
  process.exit(1);
}

const { Client } = pg;
const client = new Client({ connectionString: dbUrl });

async function check() {
  await client.connect();

  console.log('--- 1. Check Protected Candidates ---');
  const candCheck = await client.query(`
    SELECT a.application_number, c.full_name, c.candidate_id, a.status as app_status, b.id as booking_id, b.attendance_status
    FROM rms_applications a
    JOIN rms_candidate_profiles c ON a.candidate_id = c.id
    LEFT JOIN rms_interview_bookings b ON b.application_id = a.id
    WHERE a.application_number IN ('ABF-APP-000078', 'ABF-APP-000080')
       OR c.full_name ILIKE '%Rohit Chavan%';
  `);
  console.table(candCheck.rows);

  console.log('--- 2. Check New Tables Created ---');
  const tables = ['rms_interview_sessions', 'rms_technical_interruptions', 'rms_no_show_requests', 'rms_evaluation_templates', 'rms_evaluation_criteria', 'rms_interview_rounds'];
  for (const t of tables) {
    const r = await client.query(`SELECT COUNT(*) FROM ${t}`);
    console.log(`Table ${t}: ${r.rows[0].count} rows`);
  }

  console.log('--- 3. Check Interview Slots on 15 Nov 2026 ---');
  const slotCheck = await client.query(`
    SELECT id, slot_date, slot_time, mode, capacity, booked_count, status
    FROM rms_interview_slots
    WHERE slot_date = '2026-11-15'
    ORDER BY slot_time;
  `);
  console.table(slotCheck.rows);

  await client.end();
}

check().catch(console.error);
