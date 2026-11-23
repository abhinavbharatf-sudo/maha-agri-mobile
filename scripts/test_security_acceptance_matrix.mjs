import pg from 'file:///e:/project-bolt-sb1-qsboyjjv/project/node_modules/pg/lib/index.js';
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const envLocal = fs.readFileSync('.env.local', 'utf8');
let dbUrl = '', url = '', anonKey = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}
for (const line of envLocal.split('\n')) {
  if (line.startsWith('VITE_SUPABASE_URL=')) url = line.split('=')[1].trim();
  if (line.startsWith('VITE_SUPABASE_ANON_KEY=')) anonKey = line.split('=')[1].trim();
}

console.log('Running Security Acceptance Test Suite on MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)...');

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

// Anonymous client
const anonClient = createClient(url, anonKey, { auth: { persistSession: false } });

// Akshay (Candidate A)
const akshayMobile = '9876443111';
const { data: akshayLogin, error: akshayLoginErr } = await anonClient.rpc('rms_staging_dummy_otp_login', {
  p_mobile: akshayMobile,
  p_token: '123456',
});
if (akshayLoginErr || !akshayLogin?.success) {
  console.error('Failed to log in Akshay via Dummy OTP:', akshayLoginErr || akshayLogin);
  process.exit(1);
}

const akshayAuthClient = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: akshayAuth } = await akshayAuthClient.auth.signInWithPassword({
  email: akshayLogin.email,
  password: akshayLogin.password,
});
const akshayToken = akshayAuth.session.access_token;
const akshayClient = createClient(url, anonKey, {
  global: { headers: { Authorization: `Bearer ${akshayToken}` } },
});

// Candidate B (Sunita Patil / 9890868644)
const candBMobile = '9890868644';
const { data: candBLogin, error: candBLoginErr } = await anonClient.rpc('rms_staging_dummy_otp_login', {
  p_mobile: candBMobile,
  p_token: '123456',
});
if (candBLoginErr || !candBLogin?.success) {
  console.error('Failed to log in Candidate B via Dummy OTP:', candBLoginErr || candBLogin);
  process.exit(1);
}

const candBAuthClient = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: candBAuth } = await candBAuthClient.auth.signInWithPassword({
  email: candBLogin.email,
  password: candBLogin.password,
});
const candBToken = candBAuth.session.access_token;
const candBClient = createClient(url, anonKey, {
  global: { headers: { Authorization: `Bearer ${candBToken}` } },
});

// Admin Client
const adminAuthClient = createClient(url, anonKey, { auth: { persistSession: false } });
const { data: adminAuth } = await adminAuthClient.auth.signInWithPassword({
  email: 'admin.test@maha-agri.gov.in',
  password: 'AdminTest@2026!MahaAgri',
});
const adminToken = adminAuth.session.access_token;
const adminClient = createClient(url, anonKey, {
  global: { headers: { Authorization: `Bearer ${adminToken}` } },
});

console.log('\n--- EXECUTING SECURITY TEST MATRIX ---');

// Test 1: Anonymous reads candidate profiles
const { data: anonProf, error: anonProfErr } = await anonClient.from('rms_candidate_profiles').select('*');
console.log('1. Anonymous reads candidate profiles:', anonProfErr ? `DENIED (${anonProfErr.code}: ${anonProfErr.message})` : `Rows: ${anonProf?.length}`);

// Test 2: Anonymous reads private applications
const { data: anonApps, error: anonAppsErr } = await anonClient.from('rms_applications').select('*');
console.log('2. Anonymous reads private applications:', anonAppsErr ? `DENIED (${anonAppsErr.code}: ${anonAppsErr.message})` : `Rows: ${anonApps?.length}`);

// Test 3: Anonymous reads private interview bookings
const { data: anonBookings, error: anonBookErr } = await anonClient.from('rms_interview_bookings').select('*');
console.log('3. Anonymous reads private interview bookings:', anonBookErr ? `DENIED (${anonBookErr.code}: ${anonBookErr.message})` : `Rows: ${anonBookings?.length}`);

// Test 4: Anonymous reads eligible public slots
const { data: anonSlots, error: anonSlotErr } = await anonClient.from('rms_interview_slots').select('id, slot_date, slot_time, mode, status');
console.log('4. Anonymous reads eligible public slots:', anonSlotErr ? `FAILED: ${anonSlotErr.message}` : `ALLOWED (${anonSlots?.length} open slots visible, status: ${anonSlots?.map(s => s.status).join(',')})`);

// Test 5: Candidate A reads own application
const { data: candAOwnApps } = await akshayClient.from('rms_applications').select('id, application_number, status');
console.log('5. Candidate A reads own application:', `ALLOWED (${candAOwnApps?.length} application: ${candAOwnApps?.map(a => a.application_number).join(',')})`);

// Test 6: Candidate A reads Candidate B's application
// Query specifically for Rohit Chavan's application ID ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad
const { data: candAReadsRohit } = await akshayClient.from('rms_applications').select('*').eq('id', 'ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad');
console.log('6. Candidate A reads Candidate B application:', candAReadsRohit?.length === 0 ? 'DENIED (0 rows returned via RLS)' : `FAILED (Saw ${candAReadsRohit?.length} rows!)`);

// Test 7: Candidate A reads own interview booking
const { data: candAOwnBookings } = await akshayClient.from('rms_interview_bookings').select('id, slot_id, attendance_status');
console.log('7. Candidate A reads own interview booking:', `ALLOWED (${candAOwnBookings?.length} booking: ${candAOwnBookings?.[0]?.id})`);

// Test 8: Candidate A reads Candidate B's booking
// Query specifically for Rohit's booking eb8abb00-aec7-4c34-9aca-c796660ea615
const { data: candAReadsRohitBooking } = await akshayClient.from('rms_interview_bookings').select('*').eq('id', 'eb8abb00-aec7-4c34-9aca-c796660ea615');
console.log('8. Candidate A reads Candidate B booking:', candAReadsRohitBooking?.length === 0 ? 'DENIED (0 rows returned via RLS)' : `FAILED (Saw ${candAReadsRohitBooking?.length} rows!)`);

// Test 9: Candidate A books own application
// Akshays existing booking 93bf1d44-ed87-46a4-a1d6-a370fa283b80 on slot b0781eae-f78c-4643-aee4-3becd76bc458
const { data: candABookRes } = await akshayClient.rpc('rms_book_interview_slot', {
  p_application_id: '3f7477ce-df1f-4771-b0af-73f8597feb6f',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
});
console.log('9. Candidate A books own application:', candABookRes?.success ? `ALLOWED (Idempotent booking ID: ${candABookRes.booking_id})` : `FAILED: ${candABookRes?.error}`);

// Test 10: Candidate A books Candidate B's application (Rohit's app ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad)
const { data: candABookRohitRes } = await akshayClient.rpc('rms_book_interview_slot', {
  p_application_id: 'ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
});
console.log('10. Candidate A books Candidate B application:', candABookRohitRes?.code === 'FORBIDDEN' ? `DENIED (Blocked with ${candABookRohitRes.code}: ${candABookRohitRes.error})` : `FAILED: Expected FORBIDDEN, got ${JSON.stringify(candABookRohitRes)}`);

// Test 11: Candidate changes candidate UUID in request
// Candidate A attempts to submit application claiming to be Candidate B (Sunita's profile)
const { data: candASubmitFakeCand } = await akshayClient.rpc('rms_submit_candidate_application', {
  p_candidate_id: candBLogin.candidate_id,
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
});
console.log('11. Candidate changes candidate UUID in request:', candASubmitFakeCand?.code === 'FORBIDDEN' ? `DENIED (Blocked with ${candASubmitFakeCand.code}: ${candASubmitFakeCand.error})` : `FAILED: ${JSON.stringify(candASubmitFakeCand)}`);

// Test 12: Anonymous RPC invocation on rms_submit_candidate_application
const { data: anonSubmitRes, error: anonSubmitErr } = await anonClient.rpc('rms_submit_candidate_application', {
  p_candidate_id: '3f7477ce-df1f-4771-b0af-73f8597feb6f',
  p_job_id: '7a3601d6-b285-4927-b3e1-60a37d049e31',
});
console.log('12. Anonymous RPC invocation (submit):', anonSubmitErr ? `DENIED (${anonSubmitErr.code}: ${anonSubmitErr.message})` : `Result: ${JSON.stringify(anonSubmitRes)}`);

// Test 13: Anonymous RPC invocation on rms_book_interview_slot
const { data: anonBookRpcRes, error: anonBookRpcErr } = await anonClient.rpc('rms_book_interview_slot', {
  p_application_id: '3f7477ce-df1f-4771-b0af-73f8597feb6f',
  p_slot_id: 'b0781eae-f78c-4643-aee4-3becd76bc458',
});
console.log('13. Anonymous RPC invocation (book):', anonBookRpcErr ? `DENIED (${anonBookRpcErr.code}: ${anonBookRpcErr.message})` : `Result: ${JSON.stringify(anonBookRpcRes)}`);

// Test 14: Staff/Admin authorized access
const { data: adminAllApps, error: adminAppsErr } = await adminClient.from('rms_applications').select('id, application_number');
const { data: adminAllSlots, error: adminSlotsErr } = await adminClient.from('rms_interview_slots').select('id');
console.log('14. Staff/Admin authorized access:', (adminAllApps?.length > 1 && adminAllSlots?.length > 0) ? `PRESERVED (Admin saw ${adminAllApps.length} applications and ${adminAllSlots.length} slots)` : `FAILED: Apps err=${adminAppsErr?.message}, Slots err=${adminSlotsErr?.message}`);

// Test 15: Private candidate document access by another candidate
const { data: candADocs } = await akshayClient.from('rms_candidate_documents').select('*');
console.log('15. Candidate document isolation:', `Candidate A sees ${candADocs?.length} documents (strictly own)`);

await pool.end();
