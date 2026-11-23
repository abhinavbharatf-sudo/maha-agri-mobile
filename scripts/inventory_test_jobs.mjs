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

// 1. Verify existence of the 3 test jobs
const jobsRes = await client.query(`
  SELECT id, title, department, status, is_trashed
  FROM rms_job_postings
  WHERE id = ANY($1::uuid[])
`, [testJobIds]);
console.log('\n--- 1. TARGET TEST JOBS ---');
console.table(jobsRes.rows);

// 2. Discover all tables with foreign keys to rms_job_postings
const fkRes = await client.query(`
  SELECT
    tc.table_schema, 
    tc.table_name, 
    kcu.column_name, 
    ccu.table_name AS foreign_table_name,
    ccu.column_name AS foreign_column_name 
  FROM information_schema.table_constraints AS tc 
  JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name
    AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name
    AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' 
    AND ccu.table_name = 'rms_job_postings';
`);
console.log('\n--- 2. FOREIGN KEYS REFERENCING rms_job_postings ---');
console.table(fkRes.rows);

// 3. Check records in rms_applications
const appsRes = await client.query(`
  SELECT id, application_number, candidate_id, job_posting_id, status, created_at
  FROM rms_applications
  WHERE job_posting_id = ANY($1::uuid[])
`, [testJobIds]);
console.log('\n--- 3. LINKED APPLICATIONS IN rms_applications ---');
console.table(appsRes.rows);
const linkedAppIds = appsRes.rows.map(r => r.id);
const linkedCandidateIds = [...new Set(appsRes.rows.map(r => r.candidate_id))];

// 4. Check candidates associated with these applications
const candRes = await client.query(`
  SELECT cp.id, cp.candidate_id, cp.full_name, cp.mobile, cp.user_id,
    (SELECT count(*) FROM rms_applications a WHERE a.candidate_id = cp.id AND NOT (a.job_posting_id = ANY($1::uuid[]))) AS other_apps_count
  FROM rms_candidate_profiles cp
  WHERE cp.id = ANY($2::uuid[])
`, [testJobIds, linkedCandidateIds.length > 0 ? linkedCandidateIds : ['00000000-0000-0000-0000-000000000000']]);
console.log('\n--- 4. CANDIDATES ASSOCIATED WITH LINKED APPLICATIONS ---');
console.table(candRes.rows);

// 5. Check interview slots referencing these jobs
const slotsRes = await client.query(`
  SELECT id, slot_date, slot_time, job_posting_id, capacity, booked_count, status
  FROM rms_interview_slots
  WHERE job_posting_id = ANY($1::uuid[])
`, [testJobIds]);
console.log('\n--- 5. INTERVIEW SLOTS EXCLUSIVELY LINKED TO TEST JOBS ---');
console.table(slotsRes.rows);
const linkedSlotIds = slotsRes.rows.map(r => r.id);

// 6. Check interview bookings for these applications or slots
const bookingsRes = await client.query(`
  SELECT b.id, b.booking_reference, b.slot_id, b.application_id, b.candidate_id, b.status
  FROM rms_interview_bookings b
  WHERE b.application_id = ANY($1::uuid[]) 
     OR (b.slot_id = ANY($2::uuid[]))
`, [
  linkedAppIds.length > 0 ? linkedAppIds : ['00000000-0000-0000-0000-000000000000'],
  linkedSlotIds.length > 0 ? linkedSlotIds : ['00000000-0000-0000-0000-000000000000']
]);
console.log('\n--- 6. LINKED INTERVIEW BOOKINGS ---');
console.table(bookingsRes.rows);
const linkedBookingIds = bookingsRes.rows.map(r => r.id);

// 7. Check interview evaluations
const evalsRes = await client.query(`
  SELECT id, booking_id, candidate_id, application_id, total_score, recommendation
  FROM rms_interview_evaluations
  WHERE application_id = ANY($1::uuid[]) 
     OR (booking_id IS NOT NULL AND booking_id = ANY($2::uuid[]))
`, [
  linkedAppIds.length > 0 ? linkedAppIds : ['00000000-0000-0000-0000-000000000000'],
  linkedBookingIds.length > 0 ? linkedBookingIds : ['00000000-0000-0000-0000-000000000000']
]);
console.log('\n--- 7. LINKED INTERVIEW EVALUATIONS ---');
console.table(evalsRes.rows);

// 8. Check interview sessions / logs / reattempts
const otherTables = [
  'rms_interview_sessions',
  'rms_interview_reschedule_requests',
  'rms_interview_no_shows',
  'rms_interview_disconnections',
  'rms_interview_feedback',
  'rms_interview_scores',
  'rms_interview_slot_assignments',
  'rms_interviewer_slot_allocations',
  'rms_application_timeline',
  'rms_candidate_notifications'
];

for (const t of otherTables) {
  try {
    const colsRes = await client.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = $1
    `, [t]);
    const cols = colsRes.rows.map(r => r.column_name);
    let conditions = [];
    let params = [];
    if (cols.includes('job_posting_id')) {
      params.push(testJobIds);
      conditions.push(`job_posting_id = ANY($${params.length}::uuid[])`);
    }
    if (cols.includes('application_id') && linkedAppIds.length > 0) {
      params.push(linkedAppIds);
      conditions.push(`application_id = ANY($${params.length}::uuid[])`);
    }
    if (cols.includes('booking_id') && linkedBookingIds.length > 0) {
      params.push(linkedBookingIds);
      conditions.push(`booking_id = ANY($${params.length}::uuid[])`);
    }
    if (cols.includes('slot_id') && linkedSlotIds.length > 0) {
      params.push(linkedSlotIds);
      conditions.push(`slot_id = ANY($${params.length}::uuid[])`);
    }

    if (conditions.length > 0) {
      const q = `SELECT count(*) as cnt FROM ${t} WHERE ${conditions.join(' OR ')}`;
      const cRes = await client.query(q, params);
      console.log(`Table ${t}: ${cRes.rows[0].cnt} linked rows`);
    } else {
      console.log(`Table ${t}: No matching columns to check directly`);
    }
  } catch (err) {
    console.log(`Table ${t}: Does not exist or error (${err.message})`);
  }
}

await client.end();
