import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl } from './deploy_batch1.mjs';

const envContent = fs.readFileSync(path.resolve(process.cwd(), 'project/.env.local'), 'utf8');
let supabaseUrl = '';
let supabaseAnonKey = '';
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (trimmed.startsWith('VITE_SUPABASE_URL=')) supabaseUrl = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('VITE_SUPABASE_ANON_KEY=')) supabaseAnonKey = trimmed.split('=')[1].replace(/^["']|["']$/g, '');
}

async function testFetch(token, label, payload) {
  console.log(`\n--- Probing: ${label} ---`);
  const headers = {
    'apikey': supabaseAnonKey,
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${supabaseUrl}/functions/v1/admin-provision-staff`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  console.log(`HTTP Status: ${res.status} ${res.statusText}`);
  const text = await res.text();
  console.log('Response Body:', text);
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    return { status: res.status, text };
  }
}

async function run() {
  const payload = {
    action: 'create_staff',
    email: 'new_staff_test@mahaagri.gov.in',
    full_name: 'New Test Staff',
    designation: 'Other Staff',
    department: 'General Operations',
    role_key: 'staff',
  };

  // 1. Without Token (What happens in browser if not logged in to Supabase Auth)
  await testFetch(null, 'No Token (or Anon Key)', payload);

  // 2. With Mock Demo Token ('demo-jwt-access-token')
  await testFetch('demo-jwt-access-token', 'Mock Demo Token', payload);
}

run().catch(console.error);
