import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

async function testEdgeFunction() {
  console.log('Testing Edge Function invocation on:', supabaseUrl);
  try {
    const { data, error } = await supabase.functions.invoke('whatsapp', {
      body: { action: 'ping' }
    });
    console.log('Edge function response:', { data, error: error ? error.message : null });
  } catch (err) {
    console.error('Edge function catch:', err);
  }
}

testEdgeFunction().catch(console.error);
