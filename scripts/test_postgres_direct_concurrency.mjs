#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Test Harness A — Direct PostgreSQL Multi-Connection Concurrency
 * Script: test_postgres_direct_concurrency.mjs
 * Description:
 *   Validates PostgreSQL row-level locking (SELECT ... FOR UPDATE) inside
 *   public.rms_book_interview_slot using direct TCP socket connections
 *   via the native 'pg' (node-postgres) driver.
 *
 * Architecture:
 *   - Connects directly to the PostgreSQL database pooler or direct instance.
 *   - Opens 10 independent client connections.
 *   - Executes concurrent transactions with explicit BEGIN / COMMIT blocks.
 *   - Injects request.jwt.claims context inside the transaction to simulate
 *     the authenticated caller identity (clearly labeled as test context).
 *
 * Safety Mandate:
 *   Contains an immutable safety guard blocking execution against the Production
 *   Supabase project reference (`dmtetjahbxedugszztla`).
 * ============================================================================
 */

import pg from 'pg';
import fs from 'fs';
import path from 'path';

const { Client } = pg;
const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';

// ── 0. Read Environment Configuration ─────────────────────────────────────────
function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.STAGING_DATABASE_URL) return process.env.STAGING_DATABASE_URL;

  const candidatePaths = [
    path.resolve(process.cwd(), 'project/.env.staging'),
    path.resolve(process.cwd(), '.env.staging'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('DATABASE_URL=') || trimmed.startsWith('STAGING_DATABASE_URL=')) {
            return trimmed.split('=')[1].trim().replace(/^["']|["']$/g, '');
          }
        }
      } catch {
        // Continue
      }
    }
  }
  return null;
}

const dbUrl = loadDatabaseUrl();

console.log('====================================================================');
console.log('MAHA-AGRI: Test Harness A — Direct PostgreSQL Native Concurrency (pg)');
console.log('Target Database:', dbUrl ? dbUrl.replace(/:([^@:]+)@/, ':****@') : '[NOT SET]');
console.log('====================================================================\n');

// ── 1. Immutable Production Safety Shield ────────────────────────────────────
if (!dbUrl) {
  console.error('❌ ERROR: Missing Staging DATABASE_URL.');
  console.error('Please configure DATABASE_URL in project/.env.staging or as an environment variable.');
  console.error('Example:');
  console.error('  DATABASE_URL="postgresql://postgres.vlpschmvotaunsxcunnn:[PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"\n');
  process.exit(1);
}

if (dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('🚨 [CRITICAL SAFETY VIOLATION BLOCKED] 🚨');
  console.error(`DATABASE_URL references the LIVE PRODUCTION project (${PRODUCTION_PROJECT_REF}).`);
  console.error('Direct concurrency stress tests must NEVER be executed against production data.');
  console.error('Execution immediately aborted by safety guard.\n');
  process.exit(1);
}

// ── 2. Run Direct PostgreSQL 10-Connection Concurrency Drill ─────────────────
export async function runDirectPostgresConcurrencyDrill({ targetSlotId, candidateProfiles }) {
  console.log(`Connecting 10 independent PostgreSQL client sockets to Staging...`);
  const clients = Array.from({ length: 10 }, () => new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } }));

  try {
    await Promise.all(clients.map(c => c.connect()));
    console.log('✅ All 10 independent client sockets connected successfully.');

    console.log(`\nDispatching 10 simultaneous transactions for Slot: ${targetSlotId}...`);
    const startTime = Date.now();

    const results = await Promise.all(
      clients.map(async (client, idx) => {
        const candidate = candidateProfiles[idx];
        try {
          await client.query('BEGIN');
          // Injected test context: explicitly simulating candidate session for auth.uid()
          await client.query(`SET LOCAL "request.jwt.claims" = $1`, [
            JSON.stringify({ sub: candidate.userId, role: 'authenticated' }),
          ]);

          const res = await client.query(
            `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result`,
            [candidate.applicationId, targetSlotId]
          );

          await client.query('COMMIT');
          return { clientIdx: idx, data: res.rows[0].result };
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          return { clientIdx: idx, error: err.message };
        }
      })
    );

    const durationMs = Date.now() - startTime;
    console.log(`\nExecution completed in ${durationMs}ms across 10 native connections:`);

    const successes = results.filter(r => r.data && r.data.success === true && r.data.code === 'OK');
    const slotFullRejections = results.filter(r => r.data && r.data.success === false && r.data.code === 'SLOT_FULL');
    const errors = results.filter(r => r.error || (!r.data));

    console.log(`- Successes (Booked): ${successes.length} (Expected: 1)`);
    console.log(`- Rejections (SLOT_FULL): ${slotFullRejections.length} (Expected: 9)`);
    console.log(`- Errors / Exceptions: ${errors.length} (Expected: 0)`);

    const passed = successes.length === 1 && slotFullRejections.length === 9 && errors.length === 0;
    if (passed) {
      console.log('\n🏆 PASS: Native PostgreSQL SELECT FOR UPDATE row-level locking perfectly serialized concurrent writes.');
      console.log(`Winner: Client Connection #${successes[0].clientIdx + 1}`);
    } else {
      console.error('\n❌ FAIL: Concurrency violation detected in native PostgreSQL drill!');
    }
    return passed;
  } finally {
    await Promise.all(clients.map(c => c.end().catch(() => {})));
  }
}

// Default export runner
if (process.env.RUN_DIRECT_TEST) {
  // Can be invoked directly once fixtures are seeded
}
