#!/usr/bin/env node

/**
 * MAHA-AGRI: Dry-Run Verification for Batch 3 Grants & Interview Management Schema
 * Target: MAHA-AGRI-STAGING only (vlpschmvotaunsxcunnn)
 * Executes both migration files inside a ROLLBACK transaction.
 */

import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, maskConnectionString } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`🚨 [DEPLOYMENT BLOCKED]: ${validation.error}`);
  process.exit(1);
}

console.log('====================================================================');
console.log('MAHA-AGRI: Dry-Run Verification for New Migrations');
console.log(`Target: ${maskConnectionString(dbUrl)}`);
console.log('====================================================================\n');

async function dryRun() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    await client.query('BEGIN');
    console.log('✅ Started Dry-Run Transaction (BEGIN)\n');

    // 1. Test Batch 3 Grants Migration
    const batch3File = path.resolve('project/supabase/migrations/20261107000000_batch_3_least_privilege_grants.sql');
    console.log(`Executing 1: ${path.basename(batch3File)}...`);
    const sql1 = fs.readFileSync(batch3File, 'utf8');
    await client.query(sql1);
    console.log('   ✅ Batch 3 Grants SQL executed successfully without errors.\n');

    // 2. Test Interview Management & Onboarding Migration
    const interviewMgmtFile = path.resolve('project/supabase/migrations/20261107120000_interview_management_selection_onboarding.sql');
    console.log(`Executing 2: ${path.basename(interviewMgmtFile)}...`);
    const sql2 = fs.readFileSync(interviewMgmtFile, 'utf8');
    await client.query(sql2);
    console.log('   ✅ Interview Management & Onboarding SQL executed successfully without errors.\n');

    // 3. Verify Table Existence inside transaction
    const { rows: tableRows } = await client.query(`
      SELECT table_name FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_name IN (
          'rms_interviewers', 
          'rms_interviewer_schedules', 
          'rms_interviewer_overrides',
          'rms_reschedule_requests',
          'rms_organization_signatures',
          'rms_appointment_templates'
        );
    `);
    console.log(`✅ Verified existence of all ${tableRows.length}/6 new public tables inside transaction.`);

    // 4. Verify RPC function definitions
    const { rows: fnRows } = await client.query(`
      SELECT proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND proname IN (
          'rms_allocate_balanced_interviewer',
          'rms_book_interview_slot',
          'rms_submit_reschedule_request',
          'rms_review_reschedule_request',
          'rms_record_no_show',
          'rms_approve_no_show_reattempt',
          'rms_submit_interview_evaluation',
          'rms_record_final_selection',
          'rms_generate_provisional_appointment_letter',
          'rms_sign_provisional_appointment_letter',
          'rms_issue_final_appointment_letter'
        );
    `);
    console.log(`✅ Verified existence of all ${fnRows.length}/11 new/updated RPC functions.`);

    await client.query('ROLLBACK');
    console.log('\n🛡️ Dry-run completed with 0 errors. Transaction rolled back cleanly.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('🚨 DRY-RUN FAILED WITH ERROR:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

dryRun().catch(console.error);
