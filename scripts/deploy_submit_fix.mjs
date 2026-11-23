import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('Safety violation: Not staging');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== Deploying Database Enhancements on Staging ===');

// 1. Update rms_resolve_candidate_profile with mobile ownership sync
await client.query(`
  CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_profile(
    p_mobile    text,
    p_full_name text DEFAULT NULL
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, auth, pg_temp
  AS $$
  DECLARE
    v_clean_mobile  text;
    v_profile       record;
    v_caller_id     uuid;
    v_is_staff      boolean := false;
    v_caller_phone  text;
    v_caller_email  text;
  BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'AUTH_REQUIRED',
        'error', 'Authentication required. Anonymous candidate profile resolution is prohibited.'
      );
    END IF;

    SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

    v_clean_mobile := right(regexp_replace(COALESCE(p_mobile, ''), '\\D', '', 'g'), 10);
    IF length(v_clean_mobile) != 10 THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'INVALID_MOBILE',
        'error', 'A valid 10-digit Indian mobile number is required.'
      );
    END IF;

    -- Retrieve caller auth details
    SELECT phone, email INTO v_caller_phone, v_caller_email
    FROM auth.users
    WHERE id = v_caller_id;

    -- Check existing profile
    SELECT * INTO v_profile
    FROM public.rms_candidate_profiles
    WHERE mobile = v_clean_mobile
    LIMIT 1;

    IF FOUND THEN
      -- Ownership check: Caller must own this profile, or caller phone matches candidate mobile, or caller is staff
      IF v_profile.user_id = v_caller_id THEN
        -- Exact match
        NULL;
      ELSIF right(regexp_replace(COALESCE(v_caller_phone, ''), '\\D', '', 'g'), 10) = v_clean_mobile
         OR v_caller_email = 'cand_' || v_clean_mobile || '@maha-agri.test' THEN
        -- Caller authenticated with this mobile; synchronize user_id to current session
        UPDATE public.rms_candidate_profiles
        SET user_id = v_caller_id, updated_at = now()
        WHERE id = v_profile.id
        RETURNING * INTO v_profile;
      ELSIF NOT v_is_staff THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'FORBIDDEN',
          'error', 'Forbidden: You cannot access another candidate profile.'
        );
      END IF;

      IF p_full_name IS NOT NULL AND trim(p_full_name) != '' AND (v_profile.full_name IS NULL OR v_profile.full_name = '' OR v_profile.full_name LIKE 'Candidate %') THEN
        UPDATE public.rms_candidate_profiles
        SET full_name = trim(p_full_name),
            updated_at = now()
        WHERE id = v_profile.id
        RETURNING * INTO v_profile;
      END IF;

      RETURN jsonb_build_object(
        'success', true,
        'is_new', false,
        'profile', row_to_json(v_profile)
      );
    END IF;

    -- Insert new profile linked to caller
    INSERT INTO public.rms_candidate_profiles (
      user_id, mobile, full_name, profile_complete, created_at, updated_at
    ) VALUES (
      v_caller_id,
      v_clean_mobile,
      COALESCE(NULLIF(trim(p_full_name), ''), 'Candidate ' || right(v_clean_mobile, 4)),
      false,
      now(), now()
    )
    RETURNING * INTO v_profile;

    RETURN jsonb_build_object(
      'success', true,
      'is_new', true,
      'profile', row_to_json(v_profile)
    );
  END;
  $$;
`);
console.log('✓ Updated rms_resolve_candidate_profile with mobile ownership sync.');

// 2. Update rms_submit_candidate_application with exact defaults
await client.query(`
  CREATE OR REPLACE FUNCTION public.rms_submit_candidate_application(
    p_candidate_id       uuid,
    p_job_id             uuid,
    p_application_data   jsonb DEFAULT '{}'::jsonb,
    p_preferred_district text DEFAULT NULL,
    p_preferred_taluka   text DEFAULT NULL
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, auth, pg_temp
  AS $$
  DECLARE
    v_caller_id         uuid;
    v_is_staff          boolean := false;
    v_cand_profile_id   uuid;
    v_cand_user_id      uuid;
    v_cand_mobile       text;
    v_app_id            uuid;
    v_app_num           text;
    v_status            text;
    v_submitted_at      timestamptz;
    v_caller_phone      text;
    v_caller_email      text;
  BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'AUTH_REQUIRED',
        'error', 'Authentication required to submit candidate application.'
      );
    END IF;

    SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

    -- Strict Candidate Profile & Ownership Verification
    -- Resolves by candidate profile ID (PK) OR auth user_id
    SELECT id, user_id, mobile INTO v_cand_profile_id, v_cand_user_id, v_cand_mobile
    FROM public.rms_candidate_profiles
    WHERE id = p_candidate_id OR user_id = p_candidate_id
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'CANDIDATE_NOT_FOUND',
        'error', 'Candidate profile does not exist.'
      );
    END IF;

    -- Ownership check: caller must own this profile, or caller phone matches candidate mobile, or caller is staff
    IF v_cand_user_id = v_caller_id THEN
      NULL;
    ELSE
      SELECT phone, email INTO v_caller_phone, v_caller_email
      FROM auth.users
      WHERE id = v_caller_id;

      IF right(regexp_replace(COALESCE(v_caller_phone, ''), '\\D', '', 'g'), 10) = right(regexp_replace(COALESCE(v_cand_mobile, ''), '\\D', '', 'g'), 10)
         OR v_caller_email = 'cand_' || right(regexp_replace(COALESCE(v_cand_mobile, ''), '\\D', '', 'g'), 10) || '@maha-agri.test' THEN
        -- Synchronize user_id to current verified session
        UPDATE public.rms_candidate_profiles
        SET user_id = v_caller_id, updated_at = now()
        WHERE id = v_cand_profile_id;
      ELSIF NOT v_is_staff THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'FORBIDDEN',
          'error', 'Forbidden: You cannot submit an application for another candidate.'
        );
      END IF;
    END IF;

    -- Verify Job exists and is published
    IF NOT EXISTS (SELECT 1 FROM public.rms_job_postings WHERE id = p_job_id AND status = 'published') THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'JOB_NOT_AVAILABLE',
        'error', 'Job posting is not open or published.'
      );
    END IF;

    -- Check existing application
    SELECT id, application_number, status, submitted_at
    INTO v_app_id, v_app_num, v_status, v_submitted_at
    FROM public.rms_applications
    WHERE candidate_id = v_cand_profile_id
      AND job_posting_id = p_job_id
    LIMIT 1;

    IF FOUND THEN
      -- If existing application is in 'draft' status, promote it to 'submitted'
      IF v_status = 'draft' THEN
        UPDATE public.rms_applications
        SET status = 'submitted',
            application_data = COALESCE(p_application_data, '{}'::jsonb),
            preferred_district = COALESCE(p_preferred_district, preferred_district),
            preferred_location = COALESCE(p_preferred_taluka, preferred_location),
            submitted_at = now(),
            last_status_change_at = now(),
            updated_at = now()
        WHERE id = v_app_id
        RETURNING id, application_number, status, submitted_at
        INTO v_app_id, v_app_num, v_status, v_submitted_at;

        RETURN jsonb_build_object(
          'success', true,
          'is_duplicate', false,
          'application_id', v_app_id,
          'application_number', v_app_num,
          'status', v_status,
          'submitted_at', v_submitted_at
        );
      ELSE
        -- Already finalized/submitted application
        RETURN jsonb_build_object(
          'success', true,
          'is_duplicate', true,
          'application_id', v_app_id,
          'application_number', v_app_num,
          'status', v_status,
          'submitted_at', v_submitted_at
        );
      END IF;
    END IF;

    -- Insert brand new application linked to candidate profile PK
    INSERT INTO public.rms_applications (
      candidate_id,
      job_posting_id,
      status,
      application_data,
      preferred_district,
      preferred_location,
      submitted_at,
      created_at,
      updated_at
    ) VALUES (
      v_cand_profile_id,
      p_job_id,
      'submitted',
      COALESCE(p_application_data, '{}'::jsonb),
      p_preferred_district,
      p_preferred_taluka,
      now(),
      now(),
      now()
    )
    RETURNING id, application_number, status, submitted_at
    INTO v_app_id, v_app_num, v_status, v_submitted_at;

    RETURN jsonb_build_object(
      'success', true,
      'is_duplicate', false,
      'application_id', v_app_id,
      'application_number', v_app_num,
      'status', v_status,
      'submitted_at', v_submitted_at
    );
  END;
  $$;
`);
console.log('✓ Updated rms_submit_candidate_application with exact defaults.');

// 3. Grant execute permissions to anon, authenticated, service_role
await client.query(`
  GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO anon, authenticated, service_role;
`);
console.log('✓ Granted EXECUTE to anon, authenticated, service_role.');

await client.end();
console.log('=== DATABASE DEPLOYMENT COMPLETE ===');
