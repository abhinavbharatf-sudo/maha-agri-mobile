import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

const { data, error } = await sb
  .from('rms_candidate_profiles')
  .select('*')
  .eq('mobile', '9075510234');

console.log('Query rms_candidate_profiles with anon key:');
console.log('Data:', data);
console.log('Error:', error);
