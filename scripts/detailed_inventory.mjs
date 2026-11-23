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

console.log('=== COMPREHENSIVE DEPENDENCY INVENTORY ===');

// 1. Applications on these jobs
const apps = await client.query(`
  SELECT id, application_number, candidate_id, job_posting_id, status, created_at
  FROM rms_applications
  WHERE job_posting_id = ANY($1::uuid[])
`, [testJobIds]);
console.log(`\n1. Applications directly on test jobs: ${apps.rows.length}`);
console.table(apps.rows);
const appIds = apps.rows.map(r => r.id);
const candidateIds = [...new Set(apps.rows.map(r => r.candidate_id))];

// 2. Slots for these jobs
const slots = await client.query(`
  SELECT id, slot_date, slot_time, job_posting_id, capacity, booked_count, status
  FROM rms_interview_slots
  WHERE job_posting_id = ANY($1::uuid[])
`, [testJobIds]);
console.log(`\n2. Interview slots on test jobs: ${slots.rows.length}`);
console.log(`Slot IDs count: ${slots.rows.length}`);
const slotIds = slots.rows.map(r => r.id);

// 3. Bookings referencing these applications OR these slots
const bookings = await client.query(`
  SELECT id, application_id, slot_id, booked_at, attendance_status
  FROM rms_interview_bookings
  WHERE application_id = ANY($1::uuid[])
     OR (slot_id IS NOT NULL AND slot_id = ANY($2::uuid[]))
`, [
  appIds.length > 0 ? appIds : ['00000000-0000-0000-0000-000000000000'],
  slotIds.length > 0 ? slotIds : ['00000000-0000-0000-0000-000000000000']
]);
console.log(`\n3. Interview bookings referencing test apps/slots: ${bookings.rows.length}`);
console.table(bookings.rows);
const bookingIds = bookings.rows.map(r => r.id);

// 4. Evaluations referencing these applications
const evals = await client.query(`
  SELECT id, application_id, total_score, recommendation
  FROM rms_interview_evaluations
  WHERE application_id = ANY($1::uuid[])
`, [
  appIds.length > 0 ? appIds : ['00000000-0000-0000-0000-000000000000']
]);
console.log(`\n4. Interview evaluations referencing test apps: ${evals.rows.length}`);
console.table(evals.rows);
const evalIds = evals.rows.map(r => r.id);

// 5. Check all other FKs to rms_applications
const appFks = await client.query(`
  SELECT
    tc.table_name, 
    kcu.column_name
  FROM information_schema.table_constraints AS tc 
  JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' 
    AND ccu.table_name = 'rms_applications'
    AND tc.table_schema = 'public';
`);
console.log('\n5. Tables referencing rms_applications:');
for (const row of appFks.rows) {
  if (appIds.length > 0) {
    const countRes = await client.query(`SELECT count(*) FROM ${row.table_name} WHERE ${row.column_name} = ANY($1::uuid[])`, [appIds]);
    console.log(` - ${row.table_name}.${row.column_name}: ${countRes.rows[0].count} rows`);
  }
}

// 6. Check all other FKs to rms_interview_slots
const slotFks = await client.query(`
  SELECT
    tc.table_name, 
    kcu.column_name
  FROM information_schema.table_constraints AS tc 
  JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' 
    AND ccu.table_name = 'rms_interview_slots'
    AND tc.table_schema = 'public';
`);
console.log('\n6. Tables referencing rms_interview_slots:');
for (const row of slotFks.rows) {
  if (slotIds.length > 0) {
    const countRes = await client.query(`SELECT count(*) FROM ${row.table_name} WHERE ${row.column_name} = ANY($1::uuid[])`, [slotIds]);
    console.log(` - ${row.table_name}.${row.column_name}: ${countRes.rows[0].count} rows`);
  }
}

// 7. Check all other FKs to rms_interview_bookings
const bookingFks = await client.query(`
  SELECT
    tc.table_name, 
    kcu.column_name
  FROM information_schema.table_constraints AS tc 
  JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' 
    AND ccu.table_name = 'rms_interview_bookings'
    AND tc.table_schema = 'public';
`);
console.log('\n7. Tables referencing rms_interview_bookings:');
for (const row of bookingFks.rows) {
  if (bookingIds.length > 0) {
    const countRes = await client.query(`SELECT count(*) FROM ${row.table_name} WHERE ${row.column_name} = ANY($1::uuid[])`, [bookingIds]);
    console.log(` - ${row.table_name}.${row.column_name}: ${countRes.rows[0].count} rows`);
  }
}

// 8. Candidates check
console.log('\n8. Candidates linked to these test applications:');
for (const cId of candidateIds) {
  const cRes = await client.query(`
    SELECT cp.id, cp.candidate_id, cp.full_name, cp.mobile, cp.user_id,
      (SELECT count(*) FROM rms_applications WHERE candidate_id = cp.id) AS total_apps,
      (SELECT count(*) FROM rms_applications WHERE candidate_id = cp.id AND job_posting_id = ANY($1::uuid[])) AS test_job_apps,
      (SELECT count(*) FROM rms_applications WHERE candidate_id = cp.id AND NOT (job_posting_id = ANY($1::uuid[]))) AS original_job_apps
    FROM rms_candidate_profiles cp
    WHERE cp.id = $2
  `, [testJobIds, cId]);
  console.log(cRes.rows[0]);
}

await client.end();
