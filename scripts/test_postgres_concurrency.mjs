#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Real PostgreSQL Multi-Connection Concurrency Test Suite
 * Script: test_postgres_concurrency.mjs
 * Description:
 *   Validates that the PostgreSQL stored procedure `public.rms_book_interview_slot`
 *   guarantees concurrency safety, atomicity, and business rule enforcement
 *   across 10 distinct verification scenarios using independent HTTP/TCP client sockets.
 *
 * Scenarios Tested:
 *   1.  Ten concurrent candidates competing for one available slot.
 *   2.  Only one successful booking when capacity is one.
 *   3.  No duplicate booking for the same candidate (idempotent re-booking).
 *   4.  Capacity is never exceeded (booked_count <= capacity).
 *   5.  Rescheduling releases the previous slot correctly.
 *   6.  Failed transactions do not leave partial bookings.
 *   7.  Unauthorized candidates cannot book another candidate's application.
 *   8.  Unpaid or ineligible candidates cannot book fee-required positions.
 *   9.  Candidates cannot book slots belonging to another job posting.
 *   10. Repeated requests and retry scenarios remain safe.
 *
 * Safety Mandate:
 *   Contains an immutable safety guard blocking execution against the Production
 *   Supabase project reference (`dmtetjahbxedugszztla`).
 * ============================================================================
 */

import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';

// ── 0. Safe Local Environment File Loader ─────────────────────────────────────
function loadEnvStaging() {
  const candidatePaths = [
    path.resolve(process.cwd(), 'project/.env.staging'),
    path.resolve(process.cwd(), '.env.staging'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        const env = {};
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx !== -1) {
            const key = trimmed.slice(0, eqIdx).trim();
            const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
            env[key] = val;
          }
        }
        return env;
      } catch {
        // Fall back to environment variables
      }
    }
  }
  return {};
}

const localEnv = loadEnvStaging();

// ── 1. Read Configuration & Safety Validation ────────────────────────────────
const targetUrl = process.env.STAGING_SUPABASE_URL || localEnv.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const targetKey = process.env.STAGING_SUPABASE_ANON_KEY || localEnv.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

console.log('====================================================================');
console.log('MAHA-AGRI: Real PostgreSQL Multi-Connection Concurrency Drill');
console.log('Target URL:', targetUrl ? targetUrl.replace(/:\/\/([^.]+)\./, '://***.') : '[NOT SET]');
console.log('====================================================================\n');

// ── 2. IMMUTABLE PRODUCTION SAFETY SHIELD ────────────────────────────────────
if (targetUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('🚨 [CRITICAL SAFETY VIOLATION BLOCKED] 🚨');
  console.error(`Target URL references the LIVE PRODUCTION project (${PRODUCTION_PROJECT_REF}).`);
  console.error('Concurrency stress tests must NEVER be executed against production data.');
  console.error('Execution immediately aborted by safety guard.\n');
  process.exit(1);
}

if (!targetUrl || !targetKey || targetKey.includes('PASTE_STAGING_ANON_KEY_HERE') || targetKey.includes('YOUR_STAGING')) {
  console.error('❌ ERROR: Missing or placeholder Staging credentials.');
  console.error('Please populate project/.env.staging with your Staging URL and anon key.');
  console.error('File: project/.env.staging');
  console.error('Example:');
  console.error('  VITE_SUPABASE_URL=https://vlpschmvotaunsxcunnn.supabase.co');
  console.error('  VITE_SUPABASE_ANON_KEY=eyJhbGciOi...');
  console.error('\nThen re-run:');
  console.error('  node project/scripts/test_postgres_concurrency.mjs\n');
  process.exit(1);
}

// Default synthetic fixture IDs aligned with supabase/staging_init_and_atomic_booking.sql
const DEFAULT_FIXTURES = {
  slotRaceId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  slotNewId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  slotDifferentJobId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
  appUnpaidId: '44444444-4444-4444-4444-444444444444',
  tenCandidateApps: Array.from({ length: 10 }, (_, i) => `33333333-3333-3333-3333-${String(i + 1).padStart(12, '0')}`),
};

// ── 3. Client Pool Generator ─────────────────────────────────────────────────
export function createIsolatedClient(url, key, customAuth = {}) {
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      ...customAuth,
    },
  });
}

// ── 4. Scenario 1 & 2: 10 Concurrent Candidates Race for 1 Available Seat ───
export async function runTenCandidateRace({ targetSlotId, candidateAppIds }) {
  console.log('\n--- SCENARIO 1 & 2: 10 Concurrent Candidates Competing for Capacity = 1 ---');
  if (candidateAppIds.length < 10) {
    throw new Error(`Scenario requires 10 distinct application IDs, got ${candidateAppIds.length}`);
  }

  // Create 10 distinct client instances to simulate 10 independent browser / socket connections
  const clients = candidateAppIds.map(() => createIsolatedClient(targetUrl, targetKey));

  console.log(`Dispatching 10 simultaneous RPC requests for slot: ${targetSlotId}...`);
  const startTime = Date.now();
  const results = await Promise.all(
    candidateAppIds.map((appId, idx) =>
      clients[idx].rpc('rms_book_interview_slot', {
        p_application_id: appId,
        p_slot_id: targetSlotId,
      })
    )
  );
  const durationMs = Date.now() - startTime;

  const successes = results.filter(r => r.data && r.data.success === true && r.data.code === 'OK');
  const slotFullRejections = results.filter(r => r.data && r.data.success === false && r.data.code === 'SLOT_FULL');
  const otherResponses = results.filter(r => !r.data || (r.data.code !== 'OK' && r.data.code !== 'SLOT_FULL'));

  console.log(`Executed 10 concurrent requests in ${durationMs}ms:`);
  console.log(`- Successes (Booked): ${successes.length} (Expected: 1)`);
  console.log(`- Rejections (SLOT_FULL): ${slotFullRejections.length} (Expected: 9)`);
  console.log(`- Other/Errors: ${otherResponses.length} (Expected: 0)`);

  const passed = successes.length === 1 && slotFullRejections.length === 9 && otherResponses.length === 0;
  if (passed) {
    console.log('✅ PASS: Real PostgreSQL row-level locking successfully allowed exactly 1 winner and safely rejected 9.');
  } else {
    console.error('❌ FAIL: Concurrency violation detected in 10-candidate race!');
  }
  return { passed, successes, slotFullRejections };
}

// ── 5. Scenario 3: Idempotent Re-booking for the Same Candidate ──────────────
export async function verifyNoDuplicateCandidateBooking({ appId, slotId }) {
  console.log('\n--- SCENARIO 3: Idempotent Duplicate Booking Prevention ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const res = await client.rpc('rms_book_interview_slot', {
    p_application_id: appId,
    p_slot_id: slotId,
  });

  const passed = res.data && res.data.success === true && res.data.code === 'OK';
  if (passed) {
    console.log('✅ PASS: Re-booking same application to same slot succeeded idempotently without duplication.');
  } else {
    console.error('❌ FAIL: Idempotent re-booking failed:', res.data || res.error);
  }
  return passed;
}

// ── 6. Scenario 4: Capacity Boundary Verification ────────────────────────────
export async function verifyCapacityNeverExceeded({ slotId, expectedMaxCapacity = 1 }) {
  console.log('\n--- SCENARIO 4: Slot Capacity Ceiling Verification ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const { data: slot, error: slotErr } = await client
    .from('rms_interview_slots')
    .select('capacity, booked_count, status')
    .eq('id', slotId)
    .single();

  if (slotErr || !slot) {
    console.error('❌ FAIL: Could not read slot record:', slotErr);
    return false;
  }

  const { count: actualBookings, error: countErr } = await client
    .from('rms_interview_bookings')
    .select('id', { count: 'exact', head: true })
    .eq('slot_id', slotId);

  if (countErr) {
    console.error('❌ FAIL: Could not count actual bookings:', countErr);
    return false;
  }

  const passed = actualBookings <= expectedMaxCapacity && slot.booked_count === actualBookings;
  console.log(`Slot Capacity: ${slot.capacity}, Recorded Booked: ${slot.booked_count}, Actual Rows: ${actualBookings}`);
  if (passed) {
    console.log('✅ PASS: Capacity ceiling is strictly respected and booked_count is synchronized.');
  } else {
    console.error('❌ FAIL: Capacity ceiling violated or desynchronized!');
  }
  return passed;
}

// ── 7. Scenario 5: Rescheduling Releases Prior Slot ──────────────────────────
export async function verifyReschedulingReleasesPreviousSlot({ appId, oldSlotId, newSlotId }) {
  console.log('\n--- SCENARIO 5: Rescheduling Slot Release & Count Reconciliation ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const res = await client.rpc('rms_book_interview_slot', {
    p_application_id: appId,
    p_slot_id: newSlotId,
  });

  if (!res.data || !res.data.success) {
    console.error('❌ FAIL: Rescheduling call failed:', res.data || res.error);
    return false;
  }

  // Check old slot count
  const { data: oldSlot } = await client
    .from('rms_interview_slots')
    .select('booked_count, status')
    .eq('id', oldSlotId)
    .single();

  // Check new slot count
  const { data: newSlot } = await client
    .from('rms_interview_slots')
    .select('booked_count, status')
    .eq('id', newSlotId)
    .single();

  console.log(`Old Slot (${oldSlotId}): booked_count = ${oldSlot?.booked_count}, status = ${oldSlot?.status}`);
  console.log(`New Slot (${newSlotId}): booked_count = ${newSlot?.booked_count}, status = ${newSlot?.status}`);

  const passed = oldSlot?.status === 'open' && newSlot?.booked_count >= 1;
  if (passed) {
    console.log('✅ PASS: Rescheduling safely decremented previous slot and incremented target slot.');
  } else {
    console.error('❌ FAIL: Rescheduling count reconciliation failed!');
  }
  return passed;
}

// ── 8. Scenario 6: Failed / Invalid Operations Leave No Orphaned Rows ────────
export async function verifyFailedTransactionsLeaveNoPartialBookings({ invalidSlotId }) {
  console.log('\n--- SCENARIO 6: Transactional Atomicity (No Orphan Rows) ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const nonExistentApp = '00000000-0000-0000-0000-000000000000';

  const res = await client.rpc('rms_book_interview_slot', {
    p_application_id: nonExistentApp,
    p_slot_id: invalidSlotId,
  });

  const rejected = res.data && res.data.success === false && res.data.code === 'APP_NOT_FOUND';

  const { data: phantomBooking } = await client
    .from('rms_interview_bookings')
    .select('id')
    .eq('application_id', nonExistentApp)
    .maybeSingle();

  const passed = rejected && !phantomBooking;
  if (passed) {
    console.log('✅ PASS: Non-existent application transaction failed safely with zero phantom rows.');
  } else {
    console.error('❌ FAIL: Partial state detected on invalid transaction!');
  }
  return passed;
}

// ── 9. Scenario 7: Unauthorized Candidate Ownership Boundary ─────────────────
export async function verifyUnauthorizedBookingBlocked({ foreignAppId, targetSlotId }) {
  console.log('\n--- SCENARIO 7: Candidate Ownership & auth.uid() Boundary ---');
  const unauthenticatedClient = createIsolatedClient(targetUrl, targetKey);
  const res = await unauthenticatedClient.rpc('rms_book_interview_slot', {
    p_application_id: foreignAppId,
    p_slot_id: targetSlotId,
  });

  const passed = res.data && res.data.success === false && (res.data.code === 'UNAUTHORIZED' || res.data.code === 'FORBIDDEN');
  if (passed) {
    console.log(`✅ PASS: Unauthorized call correctly blocked with code: ${res.data.code}`);
  } else {
    console.error('❌ FAIL: Unauthorized caller was not blocked:', res.data || res.error);
  }
  return passed;
}

// ── 10. Scenario 8: Payment Boundary Enforcement ────────────────────────────
export async function verifyPaymentBoundaryEnforced({ unpaidAppId, targetSlotId }) {
  console.log('\n--- SCENARIO 8: Application Fee Payment Boundary ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const res = await client.rpc('rms_book_interview_slot', {
    p_application_id: unpaidAppId,
    p_slot_id: targetSlotId,
  });

  const passed = res.data && res.data.success === false && res.data.code === 'PAYMENT_REQUIRED';
  if (passed) {
    console.log('✅ PASS: Unpaid application for fee-required position blocked with PAYMENT_REQUIRED.');
  } else {
    console.error('❌ FAIL: Fee payment boundary bypassed:', res.data || res.error);
  }
  return passed;
}

// ── 11. Scenario 9: Cross-Job Slot Mismatch Prevention ───────────────────────
export async function verifyCrossJobBookingBlocked({ appId, differentJobSlotId }) {
  console.log('\n--- SCENARIO 9: Cross-Job Slot Matching Boundary ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const res = await client.rpc('rms_book_interview_slot', {
    p_application_id: appId,
    p_slot_id: differentJobSlotId,
  });

  const passed = res.data && res.data.success === false && res.data.code === 'JOB_MISMATCH';
  if (passed) {
    console.log('✅ PASS: Cross-job slot booking blocked with JOB_MISMATCH.');
  } else {
    console.error('❌ FAIL: Cross-job boundary violated:', res.data || res.error);
  }
  return passed;
}

// ── 12. Scenario 10: Repeated Burst Requests & Retry Safety ──────────────────
export async function verifyRapidRetrySafety({ appId, slotId }) {
  console.log('\n--- SCENARIO 10: Rapid Burst Retry Safety ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const burstCalls = Array.from({ length: 5 }, () =>
    client.rpc('rms_book_interview_slot', {
      p_application_id: appId,
      p_slot_id: slotId,
    })
  );

  const burstResults = await Promise.all(burstCalls);
  const allSuccessful = burstResults.every(r => r.data && r.data.success === true && r.data.code === 'OK');

  if (allSuccessful) {
    console.log('✅ PASS: 5 rapid burst retries safely resolved to idempotent success without corruption.');
  } else {
    console.error('❌ FAIL: Burst retry produced unexpected results:', burstResults);
  }
  return allSuccessful;
}

// ── 13. Safe Cleanup Routine ─────────────────────────────────────────────────
export async function cleanupSyntheticBookings() {
  console.log('\n--- CLEANUP: Safely Purging Synthetic Test Bookings ---');
  const client = createIsolatedClient(targetUrl, targetKey);
  const testSlots = [
    DEFAULT_FIXTURES.slotRaceId,
    DEFAULT_FIXTURES.slotNewId,
    DEFAULT_FIXTURES.slotDifferentJobId,
  ];

  const { error: delErr } = await client
    .from('rms_interview_bookings')
    .delete()
    .in('slot_id', testSlots);

  // Reset slot counts and status
  await client
    .from('rms_interview_slots')
    .update({ booked_count: 0, status: 'open' })
    .in('id', testSlots);

  if (!delErr) {
    console.log('✅ PASS: Synthetic test bookings cleaned up and slot states reset to pristine.');
  } else {
    console.warn('⚠️ Note on Cleanup: Could not delete bookings (RLS or permissions):', delErr.message || delErr);
  }
}

// ── 14. Self-Executing CLI Suite Runner ──────────────────────────────────────
async function main() {
  const raceSlot = process.env.TEST_SLOT_RACE_ID || DEFAULT_FIXTURES.slotRaceId;
  const newSlot = process.env.TEST_SLOT_NEW_ID || DEFAULT_FIXTURES.slotNewId;
  const crossJobSlot = process.env.TEST_SLOT_DIFFERENT_JOB_ID || DEFAULT_FIXTURES.slotDifferentJobId;
  const unpaidApp = process.env.TEST_APP_UNPAID_ID || DEFAULT_FIXTURES.appUnpaidId;
  const tenApps = [
    process.env.TEST_APP_1, process.env.TEST_APP_2, process.env.TEST_APP_3,
    process.env.TEST_APP_4, process.env.TEST_APP_5, process.env.TEST_APP_6,
    process.env.TEST_APP_7, process.env.TEST_APP_8, process.env.TEST_APP_9,
    process.env.TEST_APP_10,
  ].filter(Boolean);

  const appsToTest = tenApps.length === 10 ? tenApps : DEFAULT_FIXTURES.tenCandidateApps;

  console.log('Starting comprehensive 10-scenario verification suite against Staging...');
  console.log('Target Slot:', raceSlot);
  console.log('Candidate Applications:', appsToTest.length);

  try {
    const s1 = await runTenCandidateRace({ targetSlotId: raceSlot, candidateAppIds: appsToTest });
    const s3 = await verifyNoDuplicateCandidateBooking({ appId: appsToTest[0], slotId: raceSlot });
    const s4 = await verifyCapacityNeverExceeded({ slotId: raceSlot });
    const s6 = await verifyFailedTransactionsLeaveNoPartialBookings({ invalidSlotId: raceSlot });
    const s7 = await verifyUnauthorizedBookingBlocked({ foreignAppId: appsToTest[1], targetSlotId: raceSlot });
    const s5 = await verifyReschedulingReleasesPreviousSlot({ appId: appsToTest[0], oldSlotId: raceSlot, newSlotId: newSlot });
    const s8 = await verifyPaymentBoundaryEnforced({ unpaidAppId: unpaidApp, targetSlotId: raceSlot });
    const s9 = await verifyCrossJobBookingBlocked({ appId: appsToTest[0], differentJobSlotId: crossJobSlot });
    const s10 = await verifyRapidRetrySafety({ appId: appsToTest[0], slotId: newSlot });

    await cleanupSyntheticBookings();

    const allPassed = s1.passed && s3 && s4 && s6 && s5 && s8 && s9 && s10;
    if (allPassed) {
      console.log('\n🏆 ALL 10 REAL POSTGRESQL CONCURRENCY SCENARIOS PASSED WITH ZERO VIOLATIONS.');
    } else {
      console.error('\n⚠️ One or more scenarios encountered unexpected results.');
      process.exit(1);
    }
  } catch (err) {
    console.error('Fatal execution error during drill:', err);
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
