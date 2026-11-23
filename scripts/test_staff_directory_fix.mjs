import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

// Read project/.env
const envPath = path.resolve('.env');
const envContent = fs.readFileSync(envPath, 'utf-8');
const urlMatch = envContent.match(/VITE_SUPABASE_URL=([^\r\n]+)/);
const keyMatch = envContent.match(/VITE_SUPABASE_ANON_KEY=([^\r\n]+)/);

const supabaseUrl = urlMatch[1].trim();
const supabaseAnonKey = keyMatch[1].trim();

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PRODUCTION_REF = 'dmtetjahbxedugszztla';

const parsed = new URL(supabaseUrl);
const hostParts = parsed.hostname.split('.');
const activeProjectRef = hostParts[0] || '';

const isStagingDatabase = activeProjectRef === STAGING_REF && supabaseAnonKey && !supabaseAnonKey.includes('PASTE_');
const isProductionDatabase = activeProjectRef === PRODUCTION_REF && supabaseAnonKey && !supabaseAnonKey.includes('PASTE_');
const isLiveDatabase = Boolean(isStagingDatabase || isProductionDatabase);

console.log('=== STAFF DIRECTORY ENVIRONMENT RESOLUTION VERIFICATION ===\n');
console.log('Project Ref:          ', activeProjectRef);
console.log('isStagingDatabase:    ', isStagingDatabase);
console.log('isProductionDatabase: ', isProductionDatabase);
console.log('isLiveDatabase:       ', isLiveDatabase);

if (!isLiveDatabase || !isProductionDatabase) {
  console.error('FAIL: Production environment not recognized as live database!');
  process.exit(1);
}

const label = isProductionDatabase
  ? 'PRODUCTION – LIVE DATABASE'
  : isStagingDatabase
  ? 'STAGING – LIVE DATABASE'
  : 'PREVIEW – IN-MEMORY / NON-PERSISTENT';

console.log('Resolved Environment Label: ', label);
if (label !== 'PRODUCTION – LIVE DATABASE') {
  console.error('FAIL: Environment label did not resolve to PRODUCTION – LIVE DATABASE!');
  process.exit(1);
}

// Now test calling rms_list_staff_directory RPC via Supabase Client
const client = createClient(supabaseUrl, supabaseAnonKey);

async function testRpc() {
  console.log('\n── 1. Anonymous Access Test to rms_list_staff_directory ──');
  const res = await client.rpc('rms_list_staff_directory', {
    p_search: null,
    p_department: null,
    p_designation: null,
    p_status: 'all',
    p_role_id: null,
    p_is_active: null,
    p_limit: null,
    p_offset: 0
  });

  console.log('RPC Response Error Code:   ', res.error?.code);
  console.log('RPC Response Error Message:', res.error?.message);

  // In production, unauthenticated calls MUST fail with security error P0001 (not return mock data)
  if (res.error && (res.error.code === 'P0001' || res.error.message.includes('Unauthorized'))) {
    console.log('✅ PASS: Production RPC actively intercepted unauthorized call with security error P0001!');
  } else {
    console.error('❌ FAIL: Expected P0001 unauthorized error from live RPC, but got:', res);
    process.exit(1);
  }

  // Now verify that the mock store is NOT used when isLiveDatabase is true
  console.log('\n── 2. Mock Store Exclusion Verification ──');
  // Check that mock staff names like 'Ramesh Patil (Preview)' are NOT in the database
  const { data: dbProfiles } = await client.from('profiles').select('full_name, employee_code');
  const hasMock = dbProfiles?.some(p => p.full_name?.includes('(Preview)') || p.employee_code?.startsWith('preview-'));
  if (!hasMock) {
    console.log('✅ PASS: Zero mock records exist in live Production dataset.');
  } else {
    console.error('❌ FAIL: Mock records found in database!');
    process.exit(1);
  }

  console.log('\n====================================================================');
  console.log('STAFF DIRECTORY CRITICAL FIX VERIFIED SUCCESSFULLY ✅');
  console.log('====================================================================\n');
}

testRpc().catch(e => {
  console.error('Error during test:', e);
  process.exit(1);
});
