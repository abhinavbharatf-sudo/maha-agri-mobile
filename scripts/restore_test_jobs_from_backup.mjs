import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Staging ONLY!');
  process.exit(1);
}

const backup = JSON.parse(fs.readFileSync('project/scripts/test_jobs_cleanup_backup.json', 'utf8'));
const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('Restoring test jobs and linked records from backup...');
await client.query('BEGIN');

try {
  // 1. Restore rms_job_postings
  for (const row of backup.records.rms_job_postings) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_job_postings (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 2. Restore rms_job_analytics
  for (const row of backup.records.rms_job_analytics) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_job_analytics (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 3. Restore rms_applications
  for (const row of backup.records.rms_applications) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_applications (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 4. Restore rms_application_status_log
  for (const row of backup.records.rms_application_status_log) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_application_status_log (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 5. Restore rms_interview_slots
  for (const row of backup.records.rms_interview_slots) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_interview_slots (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 6. Restore rms_interview_bookings
  for (const row of backup.records.rms_interview_bookings) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_interview_bookings (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  // 7. Restore rms_notification_queue
  for (const row of backup.records.rms_notification_queue) {
    const cols = Object.keys(row);
    const vals = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`
      INSERT INTO rms_notification_queue (${cols.join(', ')})
      VALUES (${placeholders})
      ON CONFLICT (id) DO NOTHING;
    `, vals);
  }

  await client.query('COMMIT');
  console.log('Restore complete.');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Restore failed and rolled back:', err);
} finally {
  await client.end();
}
