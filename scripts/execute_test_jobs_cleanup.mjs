import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ERROR: Production project reference detected!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('CONNECTED TO STAGING: vlpschmvotaunsxcunnn');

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

const slotIdsQuery = await client.query(`SELECT id FROM rms_interview_slots WHERE job_posting_id = ANY($1::uuid[])`, [testJobIds]);
const slotIds = slotIdsQuery.rows.map(r => r.id);

console.log(`\nStarting atomic transactional cleanup:`);
console.log(` - Test jobs to delete: ${testJobIds.length}`);
console.log(` - Test applications to delete: ${appIds.length}`);
console.log(` - Test interview slots to delete: ${slotIds.length}`);
console.log(` - Test interview bookings to delete: ${bookingIds.length}`);

await client.query('BEGIN');

try {
  // Step 1: Delete notification queue entries
  const delNotif = await client.query(
    `DELETE FROM rms_notification_queue WHERE booking_id = ANY($1::uuid[]) OR entity_id = ANY($2::text[])`,
    [bookingIds, bookingIds]
  );
  console.log(`[1/7] Deleted from rms_notification_queue: ${delNotif.rowCount} rows`);

  // Step 2: Delete interview bookings
  const delBookings = await client.query(
    `DELETE FROM rms_interview_bookings WHERE id = ANY($1::uuid[])`,
    [bookingIds]
  );
  console.log(`[2/7] Deleted from rms_interview_bookings: ${delBookings.rowCount} rows`);

  // Step 3: Delete interview slots
  const delSlots = await client.query(
    `DELETE FROM rms_interview_slots WHERE id = ANY($1::uuid[])`,
    [slotIds]
  );
  console.log(`[3/7] Deleted from rms_interview_slots: ${delSlots.rowCount} rows`);

  // Step 4: Delete application status log
  const delLogs = await client.query(
    `DELETE FROM rms_application_status_log WHERE application_id = ANY($1::uuid[])`,
    [appIds]
  );
  console.log(`[4/7] Deleted from rms_application_status_log: ${delLogs.rowCount} rows`);

  // Step 5: Delete applications
  const delApps = await client.query(
    `DELETE FROM rms_applications WHERE id = ANY($1::uuid[])`,
    [appIds]
  );
  console.log(`[5/7] Deleted from rms_applications: ${delApps.rowCount} rows`);

  // Step 6: Delete job analytics
  const delAnalytics = await client.query(
    `DELETE FROM rms_job_analytics WHERE job_id = ANY($1::uuid[])`,
    [testJobIds]
  );
  console.log(`[6/7] Deleted from rms_job_analytics: ${delAnalytics.rowCount} rows`);

  // Step 7: Delete the 3 test job postings
  const delJobs = await client.query(
    `DELETE FROM rms_job_postings WHERE id = ANY($1::uuid[])`,
    [testJobIds]
  );
  console.log(`[7/7] Deleted from rms_job_postings: ${delJobs.rowCount} rows`);

  await client.query('COMMIT');
  console.log('\nTRANSACTION COMMITTED SUCCESSFULLY.');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('\nTRANSACTION ROLLED BACK DUE TO ERROR:', err);
  process.exit(1);
}

// Verification queries
console.log('\n=== POST-CLEANUP VERIFICATION ===');

const remainingJobs = await client.query(`
  SELECT id, title, department, status, is_trashed
  FROM rms_job_postings
  ORDER BY title ASC;
`);
console.log(`Remaining job postings (Expected: 4): ${remainingJobs.rows.length}`);
console.table(remainingJobs.rows);

const testJobsCheck = await client.query(`
  SELECT id, title FROM rms_job_postings WHERE id = ANY($1::uuid[]);
`, [testJobIds]);
console.log(`Remaining test jobs with specified IDs (Expected: 0): ${testJobsCheck.rows.length}`);

const remainingApps = await client.query(`
  SELECT a.id, a.application_number, a.status, jp.title as job_title, cp.candidate_id, cp.full_name
  FROM rms_applications a
  JOIN rms_job_postings jp ON a.job_posting_id = jp.id
  JOIN rms_candidate_profiles cp ON a.candidate_id = cp.id;
`);
console.log(`Remaining applications in system (Expected: 1): ${remainingApps.rows.length}`);
console.table(remainingApps.rows);

const remainingSlots = await client.query(`
  SELECT count(*) as total_slots,
    sum(case when job_posting_id = ANY($1::uuid[]) then 1 else 0 end) as test_slots
  FROM rms_interview_slots;
`, [testJobIds]);
console.log(`Interview slots summary:`, remainingSlots.rows[0]);

const remainingBookings = await client.query(`
  SELECT count(*) as total_bookings,
    sum(case when id = ANY($1::uuid[]) then 1 else 0 end) as test_bookings
  FROM rms_interview_bookings;
`, [bookingIds]);
console.log(`Interview bookings summary:`, remainingBookings.rows[0]);

const candidateProfiles = await client.query(`
  SELECT candidate_id, full_name, mobile FROM rms_candidate_profiles
  WHERE candidate_id IN ('ABF-CAND-000058', 'ABF-CAND-000084', 'ABF-CAND-000087', 'ABF-CAND-000118')
  ORDER BY candidate_id;
`);
console.log(`Preserved Candidate profiles:`);
console.table(candidateProfiles.rows);

await client.end();
console.log('\n=== VERIFICATION COMPLETE ===');
