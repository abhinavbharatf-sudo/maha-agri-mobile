import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

const { data, error } = await sb
  .from('rms_applications')
  .select('id, application_number, status, candidate_id, job_posting_id')
  .eq('id', 'd49c4018-814e-4ff8-b21d-2c262bc3cccf');

console.log('Query rms_applications by id with anon key:');
console.log('Data:', data);
console.log('Error:', error);
