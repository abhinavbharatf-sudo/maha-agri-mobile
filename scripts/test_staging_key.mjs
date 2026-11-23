import { createClient } from '@supabase/supabase-js';

const urlStaging = 'https://vlpschmvotaunsxcunnn.supabase.co';
const key = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';

const client = createClient(urlStaging, key);
const res = await client.from('profiles').select('id').limit(1);
console.log('Staging with key result:');
console.log('Error:', res.error);
console.log('Data:', res.data);

const rpcRes = await client.rpc('rms_list_staff_directory');
console.log('Staging RPC result:');
console.log('RPC Error:', rpcRes.error);
console.log('RPC Data count:', rpcRes.data?.length);
