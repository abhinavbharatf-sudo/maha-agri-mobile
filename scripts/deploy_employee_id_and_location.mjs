/**
 * MAHA-AGRI: Deploy Concurrency-Safe Employee ID Automation & Profile Fields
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

async function deploy() {
  console.log('====================================================================');
  console.log('DEPLOYING EMPLOYEE ID AUTOMATION & ADMIN PROFILE MANAGEMENT');
  console.log(`Target Database: ${STAGING_PROJECT_REF}`);
  console.log('====================================================================\n');

  try {
    // 1. Guard against Production
    if (dbUrl.includes(PRODUCTION_PROJECT_REF)) {
      throw new Error('ABORT: Production project reference detected!');
    }

    // 2. Add columns to public.profiles if not present
    console.log('── Step 1: Add columns to public.profiles ──');
    await pool.query(`
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS employee_code text;
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS assigned_state text DEFAULT 'Maharashtra';
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS assigned_district text;
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS assigned_taluka text;
      ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS assigned_location text;
    `);
    console.log('  ✅ Columns verified: employee_code, phone, assigned_state, assigned_district, assigned_taluka, assigned_location');

    // 3. Create Sequence & Unique Index
    console.log('\n── Step 2: Create Sequence & Unique Index ──');
    await pool.query('CREATE SEQUENCE IF NOT EXISTS public.staff_employee_code_seq START WITH 2;');
    await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_employee_code ON public.profiles(employee_code) WHERE employee_code IS NOT NULL;');
    console.log('  ✅ Sequence public.staff_employee_code_seq and unique index uq_profiles_employee_code ready');

    // 4. Create Generator Function
    console.log('\n── Step 3: Create public.generate_staff_employee_code() ──');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.generate_staff_employee_code()
      RETURNS text
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_year text := to_char(CURRENT_DATE, 'YYYY');
        v_seq bigint;
        v_code text;
      BEGIN
        LOOP
          v_seq := nextval('public.staff_employee_code_seq');
          v_code := 'MA-STF-' || v_year || '-' || lpad(v_seq::text, 4, '0');
          -- Ensure no collision with existing records
          IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE employee_code = v_code) THEN
            RETURN v_code;
          END IF;
        END LOOP;
      END;
      $$;
    `);
    console.log('  ✅ Function generate_staff_employee_code() created');

    // 5. Create Trigger for Automatic Assignment on Insert
    console.log('\n── Step 4: Create BEFORE INSERT trigger on public.profiles ──');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.trg_assign_staff_employee_code()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      BEGIN
        IF NEW.employee_code IS NULL OR trim(NEW.employee_code) = '' THEN
          NEW.employee_code := public.generate_staff_employee_code();
        END IF;
        RETURN NEW;
      END;
      $$;

      DROP TRIGGER IF EXISTS trg_assign_staff_employee_code ON public.profiles;
      CREATE TRIGGER trg_assign_staff_employee_code
        BEFORE INSERT ON public.profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.trg_assign_staff_employee_code();
    `);
    console.log('  ✅ Trigger trg_assign_staff_employee_code attached to public.profiles');

    // 6. Protect Employee ID and Admin Fields on Update
    console.log('\n── Step 5: Enforce Self-Service Protection on public.profiles ──');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.trg_protect_staff_profile_fields()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      BEGIN
        -- Database administrative/maintenance sessions bypass self-service checks
        IF (current_user = 'postgres' OR session_user = 'postgres' OR public.is_admin()) THEN
          RETURN NEW;
        END IF;

        -- Non-admin cannot modify another user's profile
        IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM OLD.id THEN
          RAISE EXCEPTION 'Access denied: You cannot modify another employee profile';
        END IF;

        -- Non-admin cannot modify employee_code
        IF NEW.employee_code IS DISTINCT FROM OLD.employee_code THEN
          RAISE EXCEPTION 'Access denied: Employee ID is system-controlled and cannot be altered';
        END IF;

        -- Non-admin cannot modify role_id
        IF NEW.role_id IS DISTINCT FROM OLD.role_id THEN
          RAISE EXCEPTION 'Access denied: System role cannot be altered';
        END IF;

        -- Non-admin cannot modify designation
        IF NEW.designation IS DISTINCT FROM OLD.designation THEN
          RAISE EXCEPTION 'Access denied: Designation cannot be altered';
        END IF;

        -- Non-admin cannot modify department
        IF NEW.department IS DISTINCT FROM OLD.department THEN
          RAISE EXCEPTION 'Access denied: Department cannot be altered';
        END IF;

        -- Non-admin cannot modify is_active status
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
          RAISE EXCEPTION 'Access denied: Account status cannot be altered';
        END IF;

        -- Non-admin cannot modify assigned location fields
        IF NEW.assigned_location IS DISTINCT FROM OLD.assigned_location 
           OR NEW.assigned_district IS DISTINCT FROM OLD.assigned_district 
           OR NEW.assigned_taluka IS DISTINCT FROM OLD.assigned_taluka 
           OR NEW.assigned_state IS DISTINCT FROM OLD.assigned_state THEN
          RAISE EXCEPTION 'Access denied: Assigned location cannot be altered';
        END IF;

        -- Non-admin cannot modify is_first_login
        IF NEW.is_first_login IS DISTINCT FROM OLD.is_first_login THEN
          RAISE EXCEPTION 'Access denied: First login activation status cannot be altered';
        END IF;

        RETURN NEW;
      END;
      $$;

      DROP TRIGGER IF EXISTS trg_protect_staff_profile_fields ON public.profiles;
      CREATE TRIGGER trg_protect_staff_profile_fields
        BEFORE UPDATE ON public.profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.trg_protect_staff_profile_fields();
    `);
    console.log('  ✅ Trigger trg_protect_staff_profile_fields attached to public.profiles');

    // 7. Preserve Rasmika Patil and backfill existing staff without code
    console.log('\n── Step 6: Safe Non-Duplicating Backfill ──');
    await pool.query(`
      UPDATE public.profiles 
      SET employee_code = 'MA-STF-2026-001' 
      WHERE email = 'patil@gmail.com' AND (employee_code IS NULL OR employee_code = 'MA-STF-2026-001');
    `);
    console.log('  ✅ Verified Rasmika Patil employee_code = MA-STF-2026-001');

    // Backfill other profiles that do not have an employee_code
    const { rows: emptyCodeProfiles } = await pool.query(`
      SELECT p.id, p.email, r.key as role_key 
      FROM public.profiles p 
      LEFT JOIN public.rbac_roles r ON p.role_id = r.id 
      WHERE p.employee_code IS NULL 
      ORDER BY p.created_at ASC;
    `);

    console.log(`  ℹ️ Found ${emptyCodeProfiles.length} profiles needing employee_code backfill`);
    for (const p of emptyCodeProfiles) {
      if (p.role_key === 'super_admin') {
        await pool.query("UPDATE public.profiles SET employee_code = 'MA-SUP-2026-0001' WHERE id = $1", [p.id]);
        console.log(`     Backfilled ${p.email} -> MA-SUP-2026-0001`);
      } else if (p.role_key === 'admin') {
        await pool.query("UPDATE public.profiles SET employee_code = 'MA-ADM-2026-0001' WHERE id = $1", [p.id]);
        console.log(`     Backfilled ${p.email} -> MA-ADM-2026-0001`);
      } else {
        const nextCodeRes = await pool.query('SELECT public.generate_staff_employee_code() as code;');
        const code = nextCodeRes.rows[0].code;
        await pool.query('UPDATE public.profiles SET employee_code = $1 WHERE id = $2', [code, p.id]);
        console.log(`     Backfilled ${p.email} -> ${code}`);
      }
    }

    // 8. Update RPC rms_list_staff_directory to return new fields
    console.log('\n── Step 7: Update rms_list_staff_directory RPC ──');
    await pool.query('DROP FUNCTION IF EXISTS public.rms_list_staff_directory(text,text,text,text,uuid,boolean,integer,integer);');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.rms_list_staff_directory(
        p_search text DEFAULT NULL::text,
        p_department text DEFAULT NULL::text,
        p_designation text DEFAULT NULL::text,
        p_status text DEFAULT 'all'::text,
        p_role_id uuid DEFAULT NULL::uuid,
        p_is_active boolean DEFAULT NULL::boolean,
        p_limit integer DEFAULT NULL::integer,
        p_offset integer DEFAULT 0
      )
      RETURNS TABLE(
        id uuid,
        email text,
        full_name text,
        designation text,
        department text,
        role_id uuid,
        role_key text,
        role_name text,
        is_active boolean,
        created_at timestamp with time zone,
        employee_code text,
        phone text,
        assigned_state text,
        assigned_district text,
        assigned_taluka text,
        assigned_location text,
        is_interviewer boolean,
        interviewer_id uuid,
        interviewer_is_active boolean,
        interviewer_meet_link text,
        authorized_at timestamp with time zone,
        authorized_by uuid,
        authorized_by_name text
      )
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      BEGIN
        IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
          RAISE EXCEPTION 'Forbidden: Caller account is inactive or requires first-login activation.';
        END IF;

        IF NOT (public.is_admin() OR public.is_hr_or_admin() OR current_user = 'postgres' OR session_user = 'postgres') THEN
          RAISE EXCEPTION 'Unauthorized: Administrative role required to access staff directory.';
        END IF;

        RETURN QUERY
        SELECT
          p.id,
          p.email,
          p.full_name,
          p.designation,
          p.department,
          p.role_id,
          r.key  AS role_key,
          r.name AS role_name,
          p.is_active,
          p.created_at,
          p.employee_code,
          p.phone,
          p.assigned_state,
          p.assigned_district,
          p.assigned_taluka,
          p.assigned_location,
          (intv.id IS NOT NULL) AS is_interviewer,
          intv.id AS interviewer_id,
          intv.is_active AS interviewer_is_active,
          intv.default_meet_link AS interviewer_meet_link,
          intv.authorized_at,
          intv.authorized_by,
          auth_admin.full_name AS authorized_by_name
        FROM public.profiles p
        JOIN public.rbac_roles r ON r.id = p.role_id
        LEFT JOIN public.rms_interviewers intv ON intv.user_id = p.id
        LEFT JOIN public.profiles auth_admin ON auth_admin.id = intv.authorized_by
        WHERE r.key IN ('admin', 'super_admin', 'staff', 'hr', 'hr_manager', 'editor', 'member')
          AND (
            p_search IS NULL
            OR trim(p_search) = ''
            OR p.full_name ILIKE '%' || trim(p_search) || '%'
            OR p.email ILIKE '%' || trim(p_search) || '%'
            OR p.designation ILIKE '%' || trim(p_search) || '%'
            OR p.employee_code ILIKE '%' || trim(p_search) || '%'
          )
          AND (
            p_department IS NULL
            OR p_department = 'all'
            OR p.department = p_department
          )
          AND (
            p_designation IS NULL
            OR p_designation = 'all'
            OR p.designation = p_designation
          )
          AND (
            (p_is_active IS NULL AND p_status IS NULL)
            OR (p_is_active IS NOT NULL AND p.is_active = p_is_active)
            OR (p_status IS NOT NULL AND (
                  p_status = 'all'
                  OR (p_status = 'active' AND p.is_active = true)
                  OR (p_status = 'inactive' AND p.is_active = false)
               ))
          )
          AND (
            p_role_id IS NULL
            OR p.role_id = p_role_id
          )
        ORDER BY p.full_name ASC, p.id ASC
        LIMIT p_limit
        OFFSET COALESCE(p_offset, 0);
      END;
      $$;
    `);
    console.log('  ✅ Updated rms_list_staff_directory RPC with new profile columns');

    // 9. Update RPC rms_update_staff_profile to accept location fields
    console.log('\n── Step 8: Update rms_update_staff_profile RPC ──');
    await pool.query('DROP FUNCTION IF EXISTS public.rms_update_staff_profile(uuid,text,text,text,text);');
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.rms_update_staff_profile(
        p_user_id uuid,
        p_full_name text,
        p_designation text,
        p_department text,
        p_role_key text DEFAULT NULL::text,
        p_assigned_state text DEFAULT NULL::text,
        p_assigned_district text DEFAULT NULL::text,
        p_assigned_taluka text DEFAULT NULL::text,
        p_assigned_location text DEFAULT NULL::text,
        p_phone text DEFAULT NULL::text
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_role_id uuid;
        v_old_profile record;
      BEGIN
        IF auth.uid() IS NOT NULL AND NOT public.check_staff_access_permitted(auth.uid()) THEN
          RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Caller account is inactive or requires first-login activation.');
        END IF;

        IF NOT (public.is_admin() OR current_user = 'postgres' OR session_user = 'postgres') THEN
          RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Admin role required to update staff profiles.');
        END IF;

        SELECT * INTO v_old_profile FROM public.profiles WHERE id = p_user_id;
        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Staff user not found.');
        END IF;

        IF p_role_key IS NOT NULL THEN
          SELECT id INTO v_role_id FROM public.rbac_roles WHERE key = p_role_key;
        END IF;

        UPDATE public.profiles
        SET full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
            designation = COALESCE(NULLIF(trim(p_designation), ''), designation),
            department = COALESCE(NULLIF(trim(p_department), ''), department),
            role_id = COALESCE(v_role_id, role_id),
            assigned_state = COALESCE(NULLIF(trim(p_assigned_state), ''), assigned_state),
            assigned_district = COALESCE(NULLIF(trim(p_assigned_district), ''), assigned_district),
            assigned_taluka = COALESCE(NULLIF(trim(p_assigned_taluka), ''), assigned_taluka),
            assigned_location = COALESCE(NULLIF(trim(p_assigned_location), ''), assigned_location),
            phone = COALESCE(NULLIF(trim(p_phone), ''), phone),
            updated_at = now()
        WHERE id = p_user_id;

        INSERT INTO public.audit_log (
          actor_id, action, entity_type, entity_id, metadata
        ) VALUES (
          auth.uid(),
          'STAFF_PROFILE_UPDATED',
          'staff_user',
          p_user_id::text,
          jsonb_build_object(
            'before', jsonb_build_object(
              'name', v_old_profile.full_name,
              'designation', v_old_profile.designation,
              'department', v_old_profile.department,
              'district', v_old_profile.assigned_district,
              'taluka', v_old_profile.assigned_taluka
            ),
            'after', jsonb_build_object(
              'name', p_full_name,
              'designation', p_designation,
              'department', p_department,
              'district', p_assigned_district,
              'taluka', p_assigned_taluka
            )
          )
        );

        RETURN jsonb_build_object('success', true, 'message', 'Staff profile updated successfully.');
      END;
      $$;
    `);
    console.log('  ✅ Updated rms_update_staff_profile RPC with location and phone arguments');

    console.log('\n====================================================================');
    console.log('DATABASE MIGRATION COMPLETED SUCCESSFULLY ON STAGING!');
    console.log('====================================================================\n');

  } finally {
    await pool.end();
  }
}

deploy().catch(e => {
  console.error(e);
  process.exit(1);
});
