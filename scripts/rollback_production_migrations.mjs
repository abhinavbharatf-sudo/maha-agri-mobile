/**
 * MAHA-AGRI Government Digital Operations Platform
 * ABF DIGITAL PRODUCTION CONTROLLED ROLLBACK SCRIPT
 * Target: dmtetjahbxedugszztla
 *
 * Safety Mandates:
 * 1. Requires explicit `--confirm-rollback` flag.
 * 2. Strictly drops ONLY newly added staff, interview, and activation procedures.
 * 3. NEVER drops core user tables, NEVER touches rms_job_postings, candidate records, or payments.
 */

import fs from 'fs';
import path from 'path';
import pg from 'pg';

function loadEnvFile() {
  const envPath = path.resolve('.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
    for (const line of lines) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match && !process.env[match[1]]) {
        process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
}
loadEnvFile();

const TARGET_PROJECT_REF = 'dmtetjahbxedugszztla';

if (!process.argv.includes('--confirm-rollback')) {
  console.error('❌ Safety Guard: You must supply --confirm-rollback to execute this script.');
  process.exit(1);
}

async function rollback() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: ABF DIGITAL PRODUCTION CONTROLLED ROLLBACK');
  console.log(`Target: ${TARGET_PROJECT_REF}`);
  console.log('Timestamp:', new Date().toISOString());
  console.log('====================================================================\n');

  const dbUrl = process.env.DATABASE_URL || process.env.PROD_DATABASE_URL;
  if (!dbUrl || !dbUrl.includes(TARGET_PROJECT_REF)) {
    console.error('❌ Missing or invalid database URL for production rollback.');
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  const client = await pool.connect();

  try {
    console.log('Starting transaction for controlled rollback...');
    await client.query('BEGIN;');

    // 1. Drop remediated and staff security functions
    console.log('── Step 1: Dropping staff management & security functions ──');
    await client.query(`
      DROP FUNCTION IF EXISTS public.rms_list_staff_directory(text,text,text,text,uuid,boolean,integer,integer);
      DROP FUNCTION IF EXISTS public.rms_get_interviewer_audit_history();
      DROP FUNCTION IF EXISTS public.rms_authorize_interviewer(uuid,text);
      DROP FUNCTION IF EXISTS public.rms_deauthorize_interviewer(uuid,text);
      DROP FUNCTION IF EXISTS public.rms_create_or_invite_staff(text,text,text,text,text);
      DROP FUNCTION IF EXISTS public.check_staff_access_permitted(uuid);
      DROP FUNCTION IF EXISTS public.rms_activate_staff_account(text,text);
      DROP FUNCTION IF EXISTS public.rms_verify_staff_activation_token(text);
      DROP FUNCTION IF EXISTS public.rms_change_initial_password(text,text);
      DROP FUNCTION IF EXISTS public.rms_update_staff_profile(uuid,text,text,text,text,text,text,text,text,text);
      DROP FUNCTION IF EXISTS public.rms_toggle_staff_status(uuid,boolean);
      DROP FUNCTION IF EXISTS public.generate_staff_employee_code();
    `);

    // 2. Drop profile triggers
    console.log('── Step 2: Dropping custom profile triggers ──');
    await client.query(`
      DROP TRIGGER IF EXISTS trg_assign_staff_employee_code ON public.profiles;
      DROP TRIGGER IF EXISTS trg_protect_staff_profile_fields ON public.profiles;
      DROP FUNCTION IF EXISTS public.trg_assign_staff_employee_code();
      DROP FUNCTION IF EXISTS public.trg_protect_staff_profile_fields();
    `);

    // 3. Drop interview management procedures and tables
    console.log('── Step 3: Dropping interview management procedures and tables ──');
    await client.query(`
      DROP FUNCTION IF EXISTS public.rms_book_interview_slot(uuid,uuid);
      DROP FUNCTION IF EXISTS public.rms_save_interview_evaluation(uuid,jsonb);
      DROP FUNCTION IF EXISTS public.rms_submit_final_selection(uuid,text,text);
      DROP FUNCTION IF EXISTS public.rms_allocate_balanced_interviewer(date,time);

      DROP TABLE IF EXISTS public.rms_organization_signatures CASCADE;
      DROP TABLE IF EXISTS public.rms_appointment_templates CASCADE;
      DROP TABLE IF EXISTS public.rms_reschedule_requests CASCADE;
      DROP TABLE IF EXISTS public.rms_interviewer_overrides CASCADE;
      DROP TABLE IF EXISTS public.rms_interviewer_schedules CASCADE;
      DROP TABLE IF EXISTS public.rms_interviewers CASCADE;
      DROP SEQUENCE IF EXISTS public.staff_employee_code_seq;
    `);

    // 4. Clear ledger
    console.log('── Step 4: Resetting migration ledger ──');
    await client.query('DROP TABLE IF EXISTS public._production_migration_ledger;');

    await client.query('COMMIT;');
    console.log('\n✅ [COMMITTED] Controlled rollback completed successfully.');
    console.log('Core user accounts, job postings, candidate profiles, and payments remain preserved.\n');

  } catch (err) {
    await client.query('ROLLBACK;');
    console.error('❌ Rollback failed! Transaction aborted:', err.message);
  } finally {
    client.release();
    await pool.end();
  }
}

rollback().catch(console.error);
