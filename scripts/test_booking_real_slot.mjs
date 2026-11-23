import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

// Find available pooled slots or ASM slots
const { data: slots, error: slotErr } = await sb
  .from('rms_interview_slots')
  .select('id, slot_date, slot_time, capacity, booked_count, status, job_posting_id')
  .eq('status', 'open')
  .or('job_posting_id.eq.feb0f61f-4361-4c54-a8af-3b3e531ba809,job_posting_id.is.null')
  .gte('slot_date', new Date().toISOString().split('T')[0])
  .order('slot_date')
  .limit(5);

console.log('Slots found:', slots?.length, slotErr);
if (slots && slots.length > 0) {
  const slot = slots[0];
  console.log('Testing booking on slot:', slot);

  const { data: bookData, error: bookErr } = await sb.rpc('rms_book_interview_slot', {
    p_application_id: 'd49c4018-814e-4ff8-b21d-2c262bc3cccf',
    p_slot_id: slot.id,
    p_candidate_mobile: '9075510234'
  });
  console.log('Booking response:', JSON.stringify(bookData, null, 2), bookErr);
}
