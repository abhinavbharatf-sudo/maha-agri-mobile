/**
 * MAHA-AGRI: Scope Employee ID Trigger Exclusively to Staff Profiles (INSERT OR UPDATE)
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

async function applyTriggerScopeCorrection() {
  console.log('====================================================================');
  console.log('MAHA-AGRI: APPLY TRIGGER SCOPE CORRECTION (BEFORE INSERT OR UPDATE)');
  console.log(`Target:     STAGING (${STAGING_PROJECT_REF})`);
  console.log('====================================================================\n');

  try {
    // 1. Update trg_assign_staff_employee_code
    console.log('── 1. Update trg_assign_staff_employee_code Trigger Function ──');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.trg_assign_staff_employee_code()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_role_key text := NULL;
      BEGIN
        -- If employee_code is already explicitly provided or already assigned, keep it untouched
        IF NEW.employee_code IS NOT NULL AND trim(NEW.employee_code) != '' THEN
          RETURN NEW;
        END IF;

        -- Look up role key if role_id is present
        IF NEW.role_id IS NOT NULL THEN
          SELECT key INTO v_role_key FROM public.rbac_roles WHERE id = NEW.role_id;
        END IF;

        -- Strictly scope MA-STF-YYYY-NNNN generation to Staff profiles only.
        -- Non-staff profiles (super_admin, admin, member, candidate, volunteer) never receive automatic staff IDs.
        IF v_role_key = 'staff' OR (
          v_role_key IS NULL
          AND NEW.designation IS NOT NULL
          AND NEW.designation NOT IN ('Super Administrator', 'Admin', 'Administrator', 'Member', 'Candidate', 'Volunteer', 'Farmer', 'Citizen')
          AND (NEW.department IS NULL OR NEW.department != 'Platform Governance')
        ) THEN
          NEW.employee_code := public.generate_staff_employee_code();
        END IF;

        RETURN NEW;
      END;
      $$;

      DROP TRIGGER IF EXISTS trg_assign_staff_employee_code ON public.profiles;
      CREATE TRIGGER trg_assign_staff_employee_code
        BEFORE INSERT OR UPDATE ON public.profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.trg_assign_staff_employee_code();
    `);
    console.log('  ✅ Function and Trigger attached to BEFORE INSERT OR UPDATE ON public.profiles');

    // 2. Ensure candidate.test has employee_code = NULL
    await pool.query(`
      UPDATE public.profiles p
      SET employee_code = NULL
      FROM public.rbac_roles r
      WHERE p.role_id = r.id
        AND r.key = 'member'
        AND p.email = 'candidate.test@maha-agri.gov.in';
    `);

    // 3. Verify existing profiles
    const { rows: verifyRows } = await pool.query(`
      SELECT p.email, p.employee_code, r.key as role_key
      FROM public.profiles p
      LEFT JOIN public.rbac_roles r ON r.id = p.role_id
      ORDER BY p.created_at ASC;
    `);
    console.table(verifyRows);

  } finally {
    await pool.end();
  }
}

applyTriggerScopeCorrection().catch(err => {
  console.error('Error applying trigger correction:', err);
  process.exit(1);
});
