import { createClient } from '@supabase/supabase-js';

const prodUrl = 'https://dmtetjahbxedugszztla.supabase.co';
const prodKey = 'sb_publishable_LI1Z-g6SAHi4GrBeQF3U3g_WHMDXbgg';
const prodClient = createClient(prodUrl, prodKey, { auth: { persistSession: false } });

async function checkMigrationHistory() {
  console.log('=== CHECKING MIGRATION HISTORY ON PRODUCTION ===');

  // 1. Try querying supabase_migrations.schema_migrations
  const { data: migs, error: migErr } = await prodClient
    .from('schema_migrations')
    .select('*')
    .order('version', { ascending: true });
  console.log('schema_migrations in public:', { count: migs?.length, error: migErr?.message });

  // 2. Check candidate table columns
  const candidateCols = [
    'aadhaar_hash',
    'permanent_address_line1',
    'permanent_district',
    'permanent_taluka',
    'permanent_pincode',
    'caste_category',
    'alternate_mobile'
  ];
  console.log('\n--- Checking Candidate Profile Columns ---');
  for (const c of candidateCols) {
    const { error } = await prodClient.from('rms_candidate_profiles').select(c).limit(1);
    if (!error) console.log(`   ✅ rms_candidate_profiles.${c}: EXISTS`);
    else console.log(`   ❌ rms_candidate_profiles.${c}: MISSING (${error.code})`);
  }

  // 3. Check if rms_aadhaar_check_audit table exists
  const { error: auditErr } = await prodClient.from('rms_aadhaar_check_audit').select('*').limit(1);
  console.log('\nrms_aadhaar_check_audit table:', auditErr ? `MISSING (${auditErr.code})` : 'EXISTS');
}

checkMigrationHistory().catch(console.error);
