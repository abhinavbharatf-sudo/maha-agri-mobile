import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const envLocal = fs.readFileSync('.env.local', 'utf8');
let supabaseUrl = '';
let anonKey = '';

for (const line of envLocal.split('\n')) {
  if (line.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = line.split('=')[1].trim();
  if (line.startsWith('VITE_SUPABASE_ANON_KEY=')) anonKey = line.split('=')[1].trim();
}

const client = createClient(supabaseUrl, anonKey);

// In the browser, when clicking Confirm Booking:
// What does bookApplicationToSlot send when mobile in storage is empty or undefined?
console.log('1. Call with dummy app id and mobile = null:');
const res1 = await client.rpc('rms_book_interview_slot', {
  p_application_id: 'dummy-app-1794425235088',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
  p_candidate_mobile: null
});
console.log('Response 1:', res1);

console.log('\n2. Call with dummy app id and mobile = "":');
const res2 = await client.rpc('rms_book_interview_slot', {
  p_application_id: 'dummy-app-1794425235088',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
  p_candidate_mobile: ''
});
console.log('Response 2:', res2);

console.log('\n3. Call with dummy app id and mobile = "9890001122":');
const res3 = await client.rpc('rms_book_interview_slot', {
  p_application_id: 'dummy-app-1794425235088',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
  p_candidate_mobile: '9890001122'
});
console.log('Response 3:', res3);
