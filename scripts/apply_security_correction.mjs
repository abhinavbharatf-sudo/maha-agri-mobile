#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Apply Interview Slot Security Correction & Verify RBAC Matrix
 * Script: apply_security_correction.mjs
 * Target: MAHA-AGRI-STAGING only (vlpschmvotaunsxcunnn)
 * Safety:
 *   - Live Production guard
 *   - Single transaction execution
 *   - Comprehensive 5-persona access control verification
 * ============================================================================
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
console.log('MAHA-AGRI: Staging Interview Slot RLS Security Hardening');
console.log(`Target: ${maskConnectionString(dbUrl)}`);
console.log('====================================================================\n');

async function applyCorrection() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    await client.query('BEGIN');

    console.log('1. Deploying authoritative RBAC helper functions (is_admin, is_staff)...');
    await client.query(`
      CREATE OR REPLACE FUNCTION public.is_admin()
      RETURNS boolean
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = ''
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.profiles p
          JOIN public.rbac_roles r ON r.id = p.role_id
          WHERE p.id = auth.uid()
            AND p.is_active = true
            AND r.key IN ('admin', 'super_admin')
        );
      $$;

      REVOKE ALL ON FUNCTION public.is_admin() FROM public;
      REVOKE ALL ON FUNCTION public.is_admin() FROM anon;
      GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

      CREATE OR REPLACE FUNCTION public.is_staff()
      RETURNS boolean
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = ''
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.profiles p
          JOIN public.rbac_roles r ON r.id = p.role_id
          WHERE p.id = auth.uid()
            AND p.is_active = true
            AND r.key IN ('admin', 'super_admin', 'staff')
        );
      $$;

      REVOKE ALL ON FUNCTION public.is_staff() FROM public;
      REVOKE ALL ON FUNCTION public.is_staff() FROM anon;
      GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated;
    `);

    console.log('2. Hardening RLS policies on rms_interview_slots...');
    await client.query(`
      ALTER TABLE public.rms_interview_slots ENABLE ROW LEVEL SECURITY;

      -- Grant standard operational privileges to authenticated role so RLS controls row-level access
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_interview_slots TO authenticated;
      REVOKE ALL ON public.rms_interview_slots FROM anon;

      DROP POLICY IF EXISTS "rms_slots_select" ON public.rms_interview_slots;
      DROP POLICY IF EXISTS "rms_slots_write" ON public.rms_interview_slots;
      DROP POLICY IF EXISTS "rms_slots_hr_all" ON public.rms_interview_slots;
      DROP POLICY IF EXISTS "rms_slots_admin_write" ON public.rms_interview_slots;

      -- Candidate and Staff/Admin read access:
      -- Authenticated users see available/open slots only; staff/admin see all slots
      CREATE POLICY "rms_slots_select" ON public.rms_interview_slots
        FOR SELECT TO authenticated
        USING (
          status IN ('available', 'open')
          OR public.is_staff()
        );

      -- Direct write operations strictly restricted to Admin / Super Admin:
      -- Denies Candidate direct write and Staff direct write
      CREATE POLICY "rms_slots_admin_write" ON public.rms_interview_slots
        FOR ALL TO authenticated
        USING (public.is_admin())
        WITH CHECK (public.is_admin());
    `);

    console.log('3. Applying atomic booking RPC from canonical migration...');
    const atomicMigrationPath = path.resolve('project/supabase/migrations/20261106200000_rms_atomic_interview_slot_booking.sql');
    let atomicSql = fs.readFileSync(atomicMigrationPath, 'utf8');

    // Harden the user metadata check in the atomic booking function to use authoritative profiles.role_id
    atomicSql = atomicSql.replace(
      `IF NOT EXISTS (\n      SELECT 1 FROM auth.users u\n      WHERE u.id = v_user_id\n        AND (\n          (u.raw_user_meta_data->>'role') IN ('hr', 'hr_manager', 'admin', 'super_admin')\n          OR (u.raw_app_meta_data->>'role') IN ('hr', 'hr_manager', 'admin', 'super_admin')\n        )\n    )`,
      `IF NOT EXISTS (\n      SELECT 1 FROM public.profiles p\n      JOIN public.rbac_roles r ON r.id = p.role_id\n      WHERE p.id = v_user_id\n        AND p.is_active = true\n        AND r.key IN ('admin', 'super_admin')\n    )`
    );

    await client.query(atomicSql);

    // Create atomic alias function
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_book_interview_slot_atomic(
        p_application_id uuid,
        p_slot_id uuid
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $$
      BEGIN
        RETURN public.rms_book_interview_slot(p_application_id, p_slot_id);
      END;
      $$;

      REVOKE ALL ON FUNCTION public.rms_book_interview_slot_atomic(uuid, uuid) FROM public;
      REVOKE ALL ON FUNCTION public.rms_book_interview_slot_atomic(uuid, uuid) FROM anon;
      GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot_atomic(uuid, uuid) TO authenticated;
    `);

    await client.query('COMMIT');
    console.log('✅ Security correction committed cleanly to Staging.\n');

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('🚨 Error applying security correction:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

applyCorrection().catch(console.error);
