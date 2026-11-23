import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

const res = await client.query(`
  SELECT b.id, b.application_id, b.slot_id, b.attendance_status, b.round_number, s.slot_date, s.slot_time
  FROM public.rms_interview_bookings b
  JOIN public.rms_interview_slots s ON s.id = b.slot_id
  WHERE b.application_id = 'd49c4018-814e-4ff8-b21d-2c262bc3cccf';
`);

console.log('Bookings for Patil application:', res.rows);

await client.end();
