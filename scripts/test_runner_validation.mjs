#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Dry-Run Target Validation Test Suite
 * Script: test_runner_validation.mjs
 * Description:
 *   Validates all security guards, URL parsing, credentials masking, and
 *   manifest integrity in deploy_batch1.mjs WITHOUT connecting to any database.
 * ============================================================================
 */

import {
  PRODUCTION_PROJECT_REF,
  STAGING_PROJECT_REF,
  BATCH_1_MIGRATIONS,
  validateDatabaseUrl,
  maskConnectionString,
} from './deploy_batch1.mjs';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('====================================================================');
console.log('MAHA-AGRI: Deployment Runner Pre-Deployment Security Test Suite');
console.log('Testing Offline Target Validation & Safety Guards');
console.log('====================================================================\n');

// ── Test 1: Valid Staging Pooler URL ──────────────────────────────────────────
console.log('Test 1: Valid Staging Pooler URL');
const validPoolerUrl = `postgresql://postgres.${STAGING_PROJECT_REF}:SecretPass123!@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`;
const res1 = validateDatabaseUrl(validPoolerUrl);
assert(res1.valid === true, 'Valid Staging pooler URL is accepted');
assert(res1.parsed?.hostname === 'aws-0-ap-south-1.pooler.supabase.com', 'Hostname matches expected pooler');
assert(res1.parsed?.username === `postgres.${STAGING_PROJECT_REF}`, 'Username matches expected staging pooler format');
assert(res1.parsed?.database === 'postgres', 'Database name matches /postgres');

// ── Test 2: Valid Staging Direct URL ──────────────────────────────────────────
console.log('\nTest 2: Valid Staging Direct Connection URL');
const validDirectUrl = `postgresql://postgres:SecretPass123!@db.${STAGING_PROJECT_REF}.supabase.co:5432/postgres`;
const res2 = validateDatabaseUrl(validDirectUrl);
assert(res2.valid === true, 'Valid Staging direct URL is accepted');
assert(res2.parsed?.hostname === `db.${STAGING_PROJECT_REF}.supabase.co`, 'Hostname matches direct Staging DB host');
assert(res2.parsed?.username === 'postgres', 'Direct username matches postgres');

// ── Test 3: Production Project Ref Rejection ─────────────────────────────────
console.log('\nTest 3: Production URL Rejection (Live Production Guard)');
const prodUrls = [
  `postgresql://postgres.${PRODUCTION_PROJECT_REF}:SecretPass123!@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
  `postgresql://postgres:SecretPass123!@db.${PRODUCTION_PROJECT_REF}.supabase.co:5432/postgres`,
  `postgresql://postgres.${STAGING_PROJECT_REF}:pwd@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?dummy=${PRODUCTION_PROJECT_REF}`
];
for (const pUrl of prodUrls) {
  const resProd = validateDatabaseUrl(pUrl);
  assert(resProd.valid === false, `Production reference rejected: ${pUrl.substring(0, 35)}...`);
  assert(resProd.error.includes('CRITICAL SAFETY VIOLATION'), 'Error identifies critical safety violation');
}

// ── Test 4: Unknown / Unrecognized Host Rejection ────────────────────────────
console.log('\nTest 4: Unknown Host Rejection');
const unknownHostUrl = `postgresql://postgres.${STAGING_PROJECT_REF}:SecretPass123!@unauthorized-db.example.com:5432/postgres`;
const res4 = validateDatabaseUrl(unknownHostUrl);
assert(res4.valid === false, 'Unknown host is rejected');
assert(res4.error.includes('Unrecognized host'), 'Error identifies unrecognized host');

// ── Test 5: Malformed URL Rejection ──────────────────────────────────────────
console.log('\nTest 5: Malformed URL Rejection');
const malformedUrls = [
  'not_a_valid_url',
  'http://localhost:5432/postgres',
  'postgresql://'
];
for (const mUrl of malformedUrls) {
  const resMalformed = validateDatabaseUrl(mUrl);
  assert(resMalformed.valid === false, `Malformed URL rejected: '${mUrl}'`);
}

// ── Test 6: Missing / Empty DATABASE_URL Rejection ───────────────────────────
console.log('\nTest 6: Missing / Empty DATABASE_URL Rejection');
assert(validateDatabaseUrl(null).valid === false, 'Null DATABASE_URL is rejected');
assert(validateDatabaseUrl(undefined).valid === false, 'Undefined DATABASE_URL is rejected');
assert(validateDatabaseUrl('').valid === false, 'Empty string DATABASE_URL is rejected');
assert(validateDatabaseUrl('   ').valid === false, 'Whitespace DATABASE_URL is rejected');

// ── Test 7: Password Sanitization & Masking ──────────────────────────────────
console.log('\nTest 7: Password Sanitization & Masking');
const secretPassword = 'SUPER_SECRET_COMPLEX_PASSWORD_123';
const sampleUrl = `postgresql://postgres.${STAGING_PROJECT_REF}:${secretPassword}@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`;
const masked = maskConnectionString(sampleUrl);
assert(!masked.includes(secretPassword), 'Raw password NEVER appears in masked connection string');
assert(masked.includes(':****@'), 'Password is appropriately replaced with :****@');

// ── Test 8: Batch 1 Manifest Integrity Check ─────────────────────────────────
console.log('\nTest 8: Batch 1 Migration Manifest Check');
assert(BATCH_1_MIGRATIONS.length === 9, 'Exactly 9 migrations defined in Batch 1 manifest');
const expectedMigrations = [
  '20260711083026_0001_enterprise_foundation_core.sql',
  '20260711083041_0002_profile_auto_creation_trigger.sql',
  '20260711083237_0003_search_rpc.sql',
  '20260711150602_0004_rms_core_profiles_campaigns_jobs_vacancies.sql',
  '20260711150637_0005_rms_workflow_engine.sql',
  '20260711150704_0006_rms_drives_batches_registrations.sql',
  '20260711150729_0007_rms_applications_workflow_state.sql',
  '20260711150809_0008_rms_operations_interviews_docs_payments_training.sql',
  '20260711150845_0009_rms_notifications.sql'
];
for (let i = 0; i < expectedMigrations.length; i++) {
  assert(BATCH_1_MIGRATIONS[i].file === expectedMigrations[i], `Migration ${i + 1} matches canonical file '${expectedMigrations[i]}'`);
}

// ── Test 9: CLI --dry-run invocation ─────────────────────────────────────────
console.log('\n====================================================================');
console.log(`Test Summary: Passed=${passed}, Failed=${failed}`);
console.log('====================================================================\n');

if (failed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
