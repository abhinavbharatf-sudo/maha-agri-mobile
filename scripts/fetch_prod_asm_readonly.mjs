import { createClient } from '@supabase/supabase-js';

const PROD_URL = 'https://dmtetjahbxedugszztla.supabase.co';
const PROD_ANON_KEY = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';

const client = createClient(PROD_URL, PROD_ANON_KEY, {
  auth: { persistSession: false }
});

console.log('Querying Production (READ-ONLY) for Area Sales Manager (feb0f61f-4361-4c54-a8af-3b3e531ba809)...');

const { data, error } = await client
  .from('rms_job_postings')
  .select('*')
  .eq('id', 'feb0f61f-4361-4c54-a8af-3b3e531ba809')
  .maybeSingle();

if (error) {
  console.error('Error querying production:', error);
} else {
  console.log('FOUND ORIGINAL RECORD IN PRODUCTION:');
  console.log(JSON.stringify(data, null, 2));
}
