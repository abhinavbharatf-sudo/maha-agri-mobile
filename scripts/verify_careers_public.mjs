import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const sb = createClient(url, anonKey, { auth: { persistSession: false } });

// Query public careers jobs exactly as Careers.tsx does
const { data, error } = await sb
  .from('rms_job_postings')
  .select('*')
  .eq('is_trashed', false)
  .order('created_at', { ascending: false });

console.log('Public Careers Query Count:', data?.length);
console.table(data?.map(j => ({
  id: j.id,
  title: j.title,
  department: j.department,
  status: j.status,
  is_trashed: j.is_trashed
})));
