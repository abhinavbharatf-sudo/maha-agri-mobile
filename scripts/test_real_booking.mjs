import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

// Find available slots for ASM job
const { data: slots } = await sb
  .from('rms_interview_slots')
  .select('id, slot_date, slot_time, capacity, booked_count, status')
  .eq('job_posting_id', 'feb0f61f-4361-4c54-a8af-3b3e531ba809')
  .eq('status', 'open')
  .order('slot_date')
  .limit(3);

console.log('Available slots:', slots);

if (slots?.length) {
  // Test booking application d49c4018-814e-4ff8-b21d-2c262bc3cccf to the first open slot
  const testSlot = slots[0];
  console.log('Testing booking to slot:', testSlot);

  const { data: bookData, error: bookErr } = await sb.rpc('rms_book_interview_slot', {
    p_application_id: 'd49c4018-814e-4ff8-b21d-2c262bc3cccf',
    p_slot_id: testSlot.id,
    p_candidate_mobile: '9075510234'
  });
  console.log('Book result:', bookData, bookErr);
}
