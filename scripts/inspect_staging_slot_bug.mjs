import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function run() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('=== COLUMNS OF rms_interview_slots ===');
  const cols = await client.query(`
    SELECT column_name, data_type, udt_name 
    FROM information_schema.columns 
    WHERE table_name = 'rms_interview_slots'
  `);
  for (const c of cols.rows) {
    console.log(c.column_name, ':', c.data_type, '(' + c.udt_name + ')');
  }

  // Check the exact slot record raw string representation
  console.log('\n=== RAW SLOT b0781eae-f78c-4643-aee4-3becd76bc458 ===');
  const rawSlot = await client.query(`
    SELECT id, job_posting_id, slot_date::text as slot_date_text, slot_time::text as slot_time_text, status, capacity, booked_count 
    FROM public.rms_interview_slots 
    WHERE id = 'b0781eae-f78c-4643-aee4-3becd76bc458'
  `);
  console.log(rawSlot.rows[0]);

  // Check how PostgREST / Supabase JS queries this slot!
  // In api.ts:
  // supabase.from('rms_interview_slots').select('*').eq('job_posting_id', jobPostingId).eq('status', 'open').gte('slot_date', '2026-11-12')
  const querySim = await client.query(`
    SELECT id, slot_date, slot_time, status 
    FROM public.rms_interview_slots 
    WHERE job_posting_id = '7a3601d6-b285-4927-b3e1-60a37d049e31'
      AND status = 'open'
      AND slot_date >= '2026-11-12'
  `);
  console.log('\n=== SQL QUERY SIMULATION (job: 7a3601d6, status: open, date >= 2026-11-12) ===');
  console.log('Matches in direct SQL:', querySim.rows.length);
  for (const r of querySim.rows) {
    console.log(r);
  }

  await client.end();
}

run().catch(console.error);
