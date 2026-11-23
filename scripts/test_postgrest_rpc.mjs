import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

// Read .env manually
const envPath = path.resolve('project/.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const env = {};
envContent.split('\n').forEach(line => {
  const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (match) {
    let value = match[2] || '';
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    env[match[1]] = value.trim();
  }
});

const supabaseUrl = env.VITE_SUPABASE_URL;
const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY;

console.log('Testing Supabase Client URL:', supabaseUrl);

const supabase = createClient(supabaseUrl, supabaseAnonKey);

const res = await supabase.rpc('rms_list_staff_directory', {
  p_search: null,
  p_department: null,
  p_designation: null,
  p_status: 'all'
});

console.log('Direct PostgREST RPC call result:');
console.log('Error:', res.error);
console.log('Data length:', res.data ? res.data.length : null);
