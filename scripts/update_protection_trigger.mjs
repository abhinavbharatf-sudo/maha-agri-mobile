import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';

const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid || !dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error('[CRITICAL SECURITY VIOLATION] Not connected to Staging:', dbUrl);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

async function updateTrigger() {
  console.log('Updating trg_protect_staff_profile_fields on Staging...');
  await pool.query(`
    CREATE OR REPLACE FUNCTION public.trg_protect_staff_profile_fields()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    AS $$
    BEGIN
      -- When called by an authenticated user that is NOT an administrator:
      IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
        -- Non-admin cannot modify another user's profile
        IF auth.uid() IS DISTINCT FROM OLD.id THEN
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

        -- Non-admin cannot modify assigned_location
        IF NEW.assigned_location IS DISTINCT FROM OLD.assigned_location THEN
          RAISE EXCEPTION 'Access denied: Assigned location cannot be altered';
        END IF;

        -- Non-admin cannot modify assigned_district
        IF NEW.assigned_district IS DISTINCT FROM OLD.assigned_district THEN
          RAISE EXCEPTION 'Access denied: Assigned district cannot be altered';
        END IF;

        -- Non-admin cannot modify assigned_taluka
        IF NEW.assigned_taluka IS DISTINCT FROM OLD.assigned_taluka THEN
          RAISE EXCEPTION 'Access denied: Assigned taluka cannot be altered';
        END IF;

        -- Non-admin cannot modify is_first_login
        IF NEW.is_first_login IS DISTINCT FROM OLD.is_first_login THEN
          RAISE EXCEPTION 'Access denied: First login activation status cannot be altered directly';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$;
  `);

  console.log('✅ Trigger function updated successfully.');
  await pool.end();
}

updateTrigger().catch(console.error);
