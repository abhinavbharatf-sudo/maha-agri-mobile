import { createClient } from '@supabase/supabase-js';

async function test() {
  const url = 'https://vlpschmvotaunsxcunnn.supabase.co';
  const anonKey = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';

  const supabaseAnon = createClient(url, anonKey);

  console.log('--- 1. Testing connection with valid staging key ---');
  const profRes = await supabaseAnon.from('profiles').select('id').limit(1);
  console.log('Profiles query error:', profRes.error);
  console.log('Profiles query data:', profRes.data);

  console.log('\n--- 2. Querying rms_interview_slots as ANON ---');
  const res1 = await supabaseAnon
    .from('rms_interview_slots')
    .select('*')
    .eq('job_posting_id', '7a3601d6-b285-4927-b3e1-60a37d049e31');
  console.log('Anon status:', res1.status, res1.statusText);
  console.log('Anon error:', res1.error);
  console.log('Anon data count:', res1.data ? res1.data.length : 0);
  if (res1.data) console.log('Anon data:', res1.data);

  console.log('\n--- 3. Testing listAvailableSlots exact query ---');
  const today = new Date().toISOString().split('T')[0];
  console.log('Today date filter:', today);
  const res2 = await supabaseAnon
    .from('rms_interview_slots')
    .select('*')
    .eq('job_posting_id', '7a3601d6-b285-4927-b3e1-60a37d049e31')
    .eq('status', 'open')
    .gte('slot_date', today)
    .order('slot_date')
    .order('slot_time');
  console.log('listAvailableSlots status:', res2.status, res2.statusText);
  console.log('listAvailableSlots error:', res2.error);
  console.log('listAvailableSlots data count:', res2.data ? res2.data.length : 0);
  if (res2.data) console.log('listAvailableSlots data:', res2.data);
}

test().catch(console.error);
