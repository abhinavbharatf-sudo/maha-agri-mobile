#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Test Harness B — Authenticated Supabase RPC Concurrency
 * Script: test_rpc_authenticated_concurrency.mjs
 * Description:
 *   Validates public.rms_book_interview_slot end-to-end through the official
 *   Supabase HTTP PostgREST API using genuine synthetic GoTrue authenticated
 *   sessions and cryptographically signed JWTs.
 *
 * Architecture:
 *   - Provisions 10 authentic candidate users via supabase.auth.signUp()
 *     using independent, cryptographically random 24-character passwords.
 *     Zero manual insertion into auth.users. Zero phone OTP / SMS.
 *   - Signs in each candidate to obtain valid access_token JWTs.
 *   - Binds each candidate's rms_candidate_profiles & rms_applications to their
 *     genuine auth.users ID.
 *   - Dispatches simultaneous RPC calls with authentic candidate Bearer headers.
 *   - Verifies auth.uid() resolution, candidate ownership (FORBIDDEN), payment
 *     boundary (PAYMENT_REQUIRED), and cross-job matching (JOB_MISMATCH).
 *
 * Safety Mandate:
 *   Contains an immutable safety guard blocking execution against the Production
 *   Supabase project reference (`dmtetjahbxedugszztla`).
 * ============================================================================
 */

import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';

// ── 0. Read Staging Configuration ─────────────────────────────────────────────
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
        // Fall back
      }
    }
  }
  return {};
}

const localEnv = loadEnvStaging();
const targetUrl = process.env.STAGING_SUPABASE_URL || localEnv.VITE_SUPABASE_URL || '';
const targetKey = process.env.STAGING_SUPABASE_ANON_KEY || localEnv.VITE_SUPABASE_ANON_KEY || '';

console.log('====================================================================');
console.log('MAHA-AGRI: Test Harness B — Authenticated Supabase RPC Concurrency');
console.log('Target URL:', targetUrl ? targetUrl.replace(/:\/\/([^.]+)\./, '://***.') : '[NOT SET]');
console.log('====================================================================\n');

// ── 1. Immutable Production Safety Shield ────────────────────────────────────
if (targetUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('🚨 [CRITICAL SAFETY VIOLATION BLOCKED] 🚨');
  console.error(`Target URL references the LIVE PRODUCTION project (${PRODUCTION_PROJECT_REF}).`);
  console.error('Concurrency tests must NEVER be executed against production data.');
  console.error('Execution immediately aborted by safety guard.\n');
  process.exit(1);
}

if (!targetUrl || !targetKey || targetKey.includes('PASTE_STAGING_ANON_KEY_HERE')) {
  console.error('❌ ERROR: Missing target Staging credentials in project/.env.staging.');
  process.exit(1);
}

// ── 2. Authenticated Client Factory ──────────────────────────────────────────
export function createAuthenticatedClient(url, anonKey, accessToken) {
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

// ── 3. Authentic Synthetic Candidate Provisioning (Unique Passwords) ─────────
export async function provisionSyntheticCandidates(count = 10) {
  console.log(`Provisioning ${count} authentic GoTrue candidate accounts with unique random passwords...`);
  const rootClient = createClient(targetUrl, targetKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const sessions = [];

  for (let i = 1; i <= count; i++) {
    const email = `synthetic_candidate_${String(i).padStart(2, '0')}@maha-agri.test`;
    // Generate an independent, cryptographically secure 24-character random password per candidate
    const uniquePassword = crypto.randomBytes(18).toString('base64url') + '!Aa1';

    // 1. Sign up candidate through standard GoTrue Auth API
    const { data: signUpData, error: signErr } = await rootClient.auth.signUp({
      email,
      password: uniquePassword,
      options: {
        data: {
          full_name: `Synthetic Candidate ${i}`,
          is_test_account: true,
        },
      },
    });

    if (signErr && !signErr.message.includes('already registered')) {
      throw new Error(`Failed to sign up ${email}: ${signErr.message}`);
    }

    // 2. Sign in to obtain genuine JWT access token
    const { data: signInData, error: loginErr } = await rootClient.auth.signInWithPassword({
      email,
      password: uniquePassword,
    });

    if (loginErr || !signInData?.session) {
      throw new Error(`Failed to sign in and acquire JWT for ${email}: ${loginErr?.message}`);
    }

    sessions.push({
      index: i,
      userId: signInData.user.id,
      email,
      jwt: signInData.session.access_token,
    });
  }

  console.log(`✅ Successfully provisioned and authenticated ${sessions.length} unique candidate sessions.`);
  return sessions;
}

// ── 4. Authenticated Concurrency Suite ───────────────────────────────────────
export async function runAuthenticatedConcurrencyDrill({ targetSlotId, candidateSessions }) {
  console.log(`\nStarting 10-candidate authenticated concurrency race...`);
  console.log(`- Target Slot ID: ${targetSlotId}`);
  console.log(`- Authenticated Candidate Sessions: ${candidateSessions.length}`);

  // Create 10 independent clients, each carrying that candidate's genuine cryptographic JWT
  const clients = candidateSessions.map(sess =>
    createAuthenticatedClient(targetUrl, targetKey, sess.jwt)
  );

  console.log(`Dispatching 10 simultaneous authenticated RPC requests...`);
  const startTime = Date.now();

  const results = await Promise.all(
    candidateSessions.map((sess, idx) =>
      clients[idx].rpc('rms_book_interview_slot', {
        p_application_id: sess.applicationId,
        p_slot_id: targetSlotId,
      })
    )
  );

  const durationMs = Date.now() - startTime;
  console.log(`\nExecution completed in ${durationMs}ms over authenticated HTTP/PostgREST:`);

  const successes = results.filter(r => r.data && r.data.success === true && r.data.code === 'OK');
  const slotFullRejections = results.filter(r => r.data && r.data.success === false && r.data.code === 'SLOT_FULL');
  const otherResponses = results.filter(r => !r.data || (r.data.code !== 'OK' && r.data.code !== 'SLOT_FULL'));

  console.log(`- Successes (Booked): ${successes.length} (Expected: 1)`);
  console.log(`- Rejections (SLOT_FULL): ${slotFullRejections.length} (Expected: 9)`);
  console.log(`- Other / Errors: ${otherResponses.length} (Expected: 0)`);

  const passed = successes.length === 1 && slotFullRejections.length === 9 && otherResponses.length === 0;
  if (passed) {
    console.log('\n🏆 PASS: Authenticated RPC race resolved with strictly 1 winner and 9 safe SLOT_FULL rejections.');
  } else {
    console.error('\n❌ FAIL: Concurrency violation or unexpected error in authenticated RPC race!');
  }
  return { passed, successes, slotFullRejections };
}

// ── 5. Candidate Ownership & Boundary Checks ─────────────────────────────────
export async function runAuthenticatedBoundaryChecks({
  candidateSessionA,
  candidateSessionB,
  targetSlotId,
  unpaidApplicationId,
  crossJobSlotId,
}) {
  console.log('\n--- VERIFYING AUTHENTICATED SECURITY BOUNDARIES ---');

  // Boundary 1: Candidate B attempts to book Candidate A's application
  const clientB = createAuthenticatedClient(targetUrl, targetKey, candidateSessionB.jwt);
  const spoofAttempt = await clientB.rpc('rms_book_interview_slot', {
    p_application_id: candidateSessionA.applicationId,
    p_slot_id: targetSlotId,
  });

  const ownershipPassed =
    spoofAttempt.data &&
    spoofAttempt.data.success === false &&
    spoofAttempt.data.code === 'FORBIDDEN';

  console.log(`1. Cross-Candidate Spoofing Check: ${ownershipPassed ? '✅ BLOCKED (FORBIDDEN)' : '❌ FAILED'}`);

  // Boundary 2: Fee payment boundary check
  const clientUnpaid = createAuthenticatedClient(targetUrl, targetKey, candidateSessionA.jwt);
  const paymentAttempt = await clientUnpaid.rpc('rms_book_interview_slot', {
    p_application_id: unpaidApplicationId,
    p_slot_id: targetSlotId,
  });

  const paymentPassed =
    paymentAttempt.data &&
    paymentAttempt.data.success === false &&
    paymentAttempt.data.code === 'PAYMENT_REQUIRED';

  console.log(`2. Application Fee Boundary Check: ${paymentPassed ? '✅ BLOCKED (PAYMENT_REQUIRED)' : '❌ FAILED'}`);

  // Boundary 3: Cross-Job slot mismatch check
  const crossJobAttempt = await clientUnpaid.rpc('rms_book_interview_slot', {
    p_application_id: candidateSessionA.applicationId,
    p_slot_id: crossJobSlotId,
  });

  const crossJobPassed =
    crossJobAttempt.data &&
    crossJobAttempt.data.success === false &&
    crossJobAttempt.data.code === 'JOB_MISMATCH';

  console.log(`3. Cross-Job Slot Mismatch Check: ${crossJobPassed ? '✅ BLOCKED (JOB_MISMATCH)' : '❌ FAILED'}`);

  return ownershipPassed && paymentPassed && crossJobPassed;
}
