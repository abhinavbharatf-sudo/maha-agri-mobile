import pg from 'pg';
import fs from 'fs';

async function backup() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }
  const u = new URL(dbUrl.trim().replace(/^postgres(ql)?:\/\//, 'http://'));
  const ref = u.username.split('.')[1];
  console.log('Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got ' + ref);
  if (dbUrl.includes('dmtetjahbxedugszztla')) throw new Error('FAIL-CLOSED: Production detected!');

  const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

  const backupData = {
    timestamp: new Date().toISOString(),
    project_ref: ref,
    candidate_profiles: (await pool.query('SELECT * FROM public.rms_candidate_profiles')).rows,
    applications: (await pool.query('SELECT * FROM public.rms_applications')).rows,
    interview_bookings: (await pool.query('SELECT * FROM public.rms_interview_bookings')).rows,
    interview_slots: (await pool.query('SELECT * FROM public.rms_interview_slots')).rows,
    candidate_documents: (await pool.query('SELECT * FROM public.rms_candidate_documents')).rows,
    payments: (await pool.query('SELECT * FROM public.rms_payments')).rows,
  };

  fs.writeFileSync('scripts/staging_security_closure_backup.json', JSON.stringify(backupData, null, 2));
  console.log('Backup written successfully to scripts/staging_security_closure_backup.json');

  // Verify Akshay Patil & Rohit Chavan
  const akshayApp = backupData.applications.find(a => a.id === '3f7477ce-df1f-4771-b0af-73f8597feb6f');
  console.log('Akshay App in backup:', akshayApp?.application_number, '| Status:', akshayApp?.status);

  const akshayBooking = backupData.interview_bookings.find(b => b.id === '93bf1d44-ed87-46a4-a1d6-a370fa283b80');
  console.log('Akshay Booking in backup:', akshayBooking?.id, '| Slot:', akshayBooking?.slot_id);

  const rohitApp = backupData.applications.find(a => a.application_number === 'APP-TEST-506cc519');
  console.log('Rohit App in backup:', rohitApp?.application_number, '| Status:', rohitApp?.status);

  await pool.end();
}

backup().catch(console.error);
