import { createClient } from '@supabase/supabase-js';

const url = 'https://vlpschmvotaunsxcunnn.supabase.co';
const anonKey = 'sb_publishable_N21oPnDeuZJwdZGeWAtHag_rcMWdUkP';

const supabase = createClient(url, anonKey);

async function test() {
  // Login as candidate 8766443100
  const email = 'cand_8766443100@maha-agri.test';
  const password = 'MahaAgriStaging@2026!8766443100';

  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({ email, password });
  if (authErr) {
    console.error('Auth error:', authErr);
    return;
  }
  console.log('Logged in user id:', authData.user.id);

  // Attempt upsert
  const payload = {
    user_id: authData.user.id,
    mobile: '8766443100',
    full_name: 'RAKESH BABA LUTE',
    date_of_birth: '1995-05-15',
    gender: 'male',
    father_name: 'BABA LUTE',
    mother_name: 'KUSUM LUTE',
    address_line1: 'AT POST KHARBI',
    taluka: 'NAGPUR RURAL',
    district: 'NAGPUR',
    state: 'MAHARASHTRA',
    pincode: '440034',
    aadhaar_hash: 'test_hash_123',
    permanent_same_as_current: true,
    permanent_address_line1: 'AT POST KHARBI',
    permanent_district: 'NAGPUR',
    permanent_taluka: 'NAGPUR RURAL',
    permanent_pincode: '440034',
    profile_complete: true,
  };

  const { data, error } = await supabase
    .from('rms_candidate_profiles')
    .upsert(payload, { onConflict: 'user_id' })
    .select()
    .single();

  console.log('Upsert result:', { data, error });
}

test().catch(console.error);
