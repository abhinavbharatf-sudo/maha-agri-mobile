import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}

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

console.log('Fetching all affected records for backup...');

const backup = {
  timestamp: new Date().toISOString(),
  target_environment: 'vlpschmvotaunsxcunnn (STAGING ONLY)',
  testJobIds,
  appIds,
  bookingIds,
  records: {}
};

backup.records.rms_job_postings = (await client.query(
  `SELECT * FROM rms_job_postings WHERE id = ANY($1::uuid[])`, [testJobIds]
)).rows;

backup.records.rms_applications = (await client.query(
  `SELECT * FROM rms_applications WHERE id = ANY($1::uuid[])`, [appIds]
)).rows;

backup.records.rms_interview_slots = (await client.query(
  `SELECT * FROM rms_interview_slots WHERE job_posting_id = ANY($1::uuid[])`, [testJobIds]
)).rows;

backup.records.rms_interview_bookings = (await client.query(
  `SELECT * FROM rms_interview_bookings WHERE id = ANY($1::uuid[])`, [bookingIds]
)).rows;

backup.records.rms_notification_queue = (await client.query(
  `SELECT * FROM rms_notification_queue WHERE booking_id = ANY($1::uuid[]) OR entity_id = ANY($2::text[])`, [bookingIds, bookingIds]
)).rows;

backup.records.rms_application_status_log = (await client.query(
  `SELECT * FROM rms_application_status_log WHERE application_id = ANY($1::uuid[])`, [appIds]
)).rows;

backup.records.rms_job_analytics = (await client.query(
  `SELECT * FROM rms_job_analytics WHERE job_id = ANY($1::uuid[])`, [testJobIds]
)).rows;

const backupJson = JSON.stringify(backup, null, 2);
fs.writeFileSync('project/scripts/test_jobs_cleanup_backup.json', backupJson, 'utf8');

console.log('Backup saved successfully: project/scripts/test_jobs_cleanup_backup.json');
console.log('Record counts in backup:');
for (const [k, v] of Object.entries(backup.records)) {
  console.log(` - ${k}: ${v.length} rows`);
}

await client.end();
