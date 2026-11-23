import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('.env.local', 'utf8');
const supabaseUrl = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(supabaseUrl, anonKey);

console.log('Testing rms_resolve_candidate_application under role: anon...');
const { data, error } = await sb.rpc('rms_resolve_candidate_application', {
  p_job_id: 'feb0f61f-4361-4c54-a8af-3b3e531ba809',
  p_candidate_mobile: '9075510234'
});

console.log('Resolution result:', data, error);
