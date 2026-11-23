/**
 * MAHA-AGRI: Apply Staff Dashboard Security & Data Corrections
 * Target: STAGING ONLY (vlpschmvotaunsxcunnn)
 */

import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF) || dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function applyCorrections() {
  console.log('====================================================================');
  console.log('APPLYING STAFF DASHBOARD TARGETED CORRECTIONS (STAGING ONLY)');
  console.log(`Target: ${STAGING_PROJECT_REF}`);
  console.log('====================================================================\n');

  try {
    // 1. Add employee_code and assigned_location to profiles if not exist
    console.log('── Step 1: Add employee_code & assigned_location to public.profiles ──');
    await pool.query('ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS employee_code text;');
    await pool.query('ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS assigned_location text;');
    console.log('  ✅ Added columns employee_code and assigned_location to public.profiles');

    // 2. Assign actual employee_code for Rasmika Patil
    console.log('\n── Step 2: Assign employee_code for Rasmika Patil ──');
    await pool.query("UPDATE public.profiles SET employee_code = 'MA-STF-2026-001' WHERE email = 'patil@gmail.com';");
    console.log('  ✅ Set employee_code = MA-STF-2026-001 for patil@gmail.com');

    // 3. Enforce RBAC on public.audit_log
    console.log('\n── Step 3: Enforce is_admin() RBAC on public.audit_log ──');
    await pool.query('ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;');
    await pool.query('DROP POLICY IF EXISTS read_audit_log_authenticated ON public.audit_log;');
    await pool.query(`
      CREATE POLICY read_audit_log_authenticated ON public.audit_log
        FOR SELECT TO authenticated
        USING (public.is_admin());
    `);
    console.log('  ✅ Updated read_audit_log_authenticated policy to require public.is_admin()');

    // 4. Verify Rasmika Patil record
    const { rows: patilRows } = await pool.query("SELECT id, email, full_name, employee_code, assigned_location FROM public.profiles WHERE email = 'patil@gmail.com';");
    console.log('\n── Step 4: Verification ──');
    console.log('Patil record in DB:', patilRows[0]);

    console.log('\n====================================================================');
    console.log('DATABASE CORRECTIONS APPLIED SUCCESSFULLY ON STAGING!');
    console.log('====================================================================\n');

  } finally {
    await pool.end();
  }
}

applyCorrections().catch(e => {
  console.error(e);
  process.exit(1);
});
