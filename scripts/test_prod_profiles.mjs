import { createClient } from '@supabase/supabase-js';

const url = 'https://dmtetjahbxedugszztla.supabase.co';
const key = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';

const client = createClient(url, key);

// 1. Try querying profiles
const pRes = await client.from('profiles').select('id, email, full_name, role_id, is_active').limit(5);
console.log('Profiles on dmtetjahbxedugszztla:');
console.log('Error:', pRes.error);
console.log('Count:', pRes.data?.length);
console.log('Sample:', pRes.data);

// 2. Try querying rbac_roles
const rRes = await client.from('rbac_roles').select('id, key, name').limit(5);
console.log('\nRoles on dmtetjahbxedugszztla:');
console.log('Error:', rRes.error);
console.log('Sample:', rRes.data);

// 3. Check if columns designation and department exist on profiles
const colRes = await client.from('profiles').select('designation, department').limit(1);
console.log('\nProfiles designation/department columns:');
console.log('Error:', colRes.error);
console.log('Sample:', colRes.data);
