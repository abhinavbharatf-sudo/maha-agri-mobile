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

if (!dbUrl.includes('vlpschmvotaunsxcunnn') && !dbUrl.includes('postgres')) {
  console.log('Skipping direct DB cleanup: DATABASE_URL not pointing to staging pooler.');
  process.exit(0);
}

const { Client } = pg;
const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function cleanupCancelledSlots() {
  await client.connect();
  console.log('Connected to Staging Database');

  // Search for the 3 cancelled test slots from screenshot 1:
  // Mon, 16 Nov 10:00:00 (ID starts with cec3cccf)
  // Mon, 16 Nov 12:00:00 (ID starts with 5ccc5754)
  // Thu, 19 Nov 14:30:00 (ID starts with fb4c4f82)
  const targetPrefixes = ['cec3cccf%', '5ccc5754%', 'fb4c4f82%'];

  for (const prefix of targetPrefixes) {
    const res = await client.query(
      `SELECT id, slot_date, slot_time, status, booked_count FROM rms_interview_slots WHERE id::text LIKE $1`,
      [prefix]
    );
    if (res.rows.length > 0) {
      const slot = res.rows[0];
      console.log('Found slot:', slot);

      // Clean up bookings for this test slot first
      await client.query(`DELETE FROM rms_interview_bookings WHERE slot_id = $1`, [slot.id]);
      // Clean up the slot
      await client.query(`DELETE FROM rms_interview_slots WHERE id = $1`, [slot.id]);
      console.log(`Cleaned up test slot ${slot.id}`);
    } else {
      console.log(`No slot found matching prefix ${prefix}`);
    }
  }

  await client.end();
  console.log('Cleanup finished successfully.');
}

cleanupCancelledSlots().catch(err => {
  console.error('Cleanup notice:', err.message);
  process.exit(0);
});
