import fs from 'fs';
import path from 'path';
import pg from 'pg';

async function main() {
  const pool = new pg.Pool({
    connectionString: process.env.PROD_DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  const client = await pool.connect();

  try {
    console.log('=== PRODUCTION DATABASE DIRECT AUDIT ===\n');

    // 1. Ledger
    const { rows: ledger } = await client.query(
      'SELECT id, migration_name, checksum, applied_at, execution_time_ms, status FROM public._production_migration_ledger ORDER BY id ASC;'
    );
    console.log('── 1. Migration Ledger Entries (' + ledger.length + ' total) ──');
    console.table(ledger.map(l => ({
      id: l.id,
      name: l.migration_name.slice(0, 40),
      status: l.status,
      time_ms: l.execution_time_ms,
      applied_at: l.applied_at.toISOString().slice(0, 19),
      checksum: l.checksum.slice(0, 12) + '...'
    })));

    // 2. Data counts
    console.log('\n── 2. Data Entity Counts ──');
    const { rows: [jobs] } = await client.query('SELECT count(*) FROM public.rms_job_postings;');
    const { rows: [candidates] } = await client.query('SELECT count(*) FROM public.rms_candidate_profiles;');
    const { rows: [apps] } = await client.query('SELECT count(*) FROM public.rms_applications;');
    const { rows: [users] } = await client.query('SELECT count(*) FROM auth.users;');
    const { rows: [profiles] } = await client.query('SELECT count(*) FROM public.profiles;');

    console.log('Job Postings:       ', jobs.count);
    console.log('Candidate Profiles: ', candidates.count);
    console.log('Applications:       ', apps.count);
    console.log('Auth Users:         ', users.count);
    console.log('Public Profiles:    ', profiles.count);

    // 3. Profiles detail
    console.log('\n── 3. Staff & Admin Profiles Detail ──');
    const { rows: profDetails } = await client.query(`
      SELECT p.id, p.email, p.employee_code, r.key as role_key, p.is_active, p.is_first_login
      FROM public.profiles p
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id
      ORDER BY p.created_at ASC;
    `);
    console.table(profDetails);

    // 4. Sequence state
    const { rows: [seq] } = await client.query("SELECT last_value, is_called FROM public.staff_employee_code_seq;");
    console.log('\n── 4. Staff Employee Code Sequence ──');
    console.log('Sequence last_value:', seq.last_value, 'is_called:', seq.is_called);

    // 5. Functions & Security Definer
    console.log('\n── 5. Core Functions Security & Search Path ──');
    const { rows: fns } = await client.query(`
      SELECT proname, prosecdef, prosrc
      FROM pg_proc
      WHERE proname IN (
        'is_admin', 'is_staff', 'is_hr_or_admin',
        'rms_book_interview_slot', 'rms_create_or_invite_staff',
        'rms_list_staff_directory', 'rms_authorize_interviewer',
        'rms_get_interviewer_audit_history', 'rms_submit_interview_evaluation',
        'rms_record_final_selection', 'check_staff_access_permitted'
      ) AND pronamespace = 'public'::regnamespace
      ORDER BY proname;
    `);
    console.table(fns.map(f => ({
      name: f.proname,
      security_definer: f.prosecdef
    })));

  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
