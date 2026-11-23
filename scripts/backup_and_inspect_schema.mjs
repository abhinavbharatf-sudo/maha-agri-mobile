import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
let dbUrl = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}
const u = new URL(dbUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
const ref = u.username.split('.')[1];
console.log('Target Ref:', ref);
if (ref !== 'vlpschmvotaunsxcunnn') {
  console.error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got:', ref);
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('FAIL-CLOSED: Production URL detected!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

console.log('=== 1. COLUMNS OF rms_candidate_profiles ===');
const colsProf = await client.query(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_name = 'rms_candidate_profiles'
  ORDER BY ordinal_position;
`);
console.log(colsProf.rows);

console.log('=== 2. COLUMNS OF rms_applications ===');
const colsApp = await client.query(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_name = 'rms_applications'
  ORDER BY ordinal_position;
`);
console.log(colsApp.rows);

console.log('=== 3. CONSTRAINTS ON rms_candidate_profiles ===');
const constrProf = await client.query(`
  SELECT conname, pg_get_constraintdef(oid)
  FROM pg_constraint
  WHERE conrelid = 'public.rms_candidate_profiles'::regclass;
`);
console.log(constrProf.rows);

console.log('=== 4. CONSTRAINTS ON rms_applications ===');
const constrApp = await client.query(`
  SELECT conname, pg_get_constraintdef(oid)
  FROM pg_constraint
  WHERE conrelid = 'public.rms_applications'::regclass;
`);
console.log(constrApp.rows);

// === 5. BACKUP EXISTING RECORDS ===
const candBackup = await client.query(`SELECT * FROM public.rms_candidate_profiles;`);
const appBackup = await client.query(`SELECT * FROM public.rms_applications;`);
const bookingBackup = await client.query(`SELECT * FROM public.rms_interview_bookings;`);
const slotBackup = await client.query(`SELECT * FROM public.rms_interview_slots;`);

const backupData = {
  timestamp: new Date().toISOString(),
  target_ref: ref,
  candidate_profiles: candBackup.rows,
  applications: appBackup.rows,
  interview_bookings: bookingBackup.rows,
  interview_slots: slotBackup.rows,
};

fs.writeFileSync('scripts/staging_pre_correction_backup.json', JSON.stringify(backupData, null, 2));
console.log('Backup written to scripts/staging_pre_correction_backup.json with', {
  candidates: candBackup.rows.length,
  applications: appBackup.rows.length,
  bookings: bookingBackup.rows.length,
  slots: slotBackup.rows.length,
});

await client.end();
