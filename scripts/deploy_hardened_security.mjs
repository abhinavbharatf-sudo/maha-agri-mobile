import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Target is not Staging (vlpschmvotaunsxcunnn)!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== DEPLOYING FINAL SECURITY HARDENING ON STAGING (vlpschmvotaunsxcunnn) ===');

// 1. Hardened rms_resolve_candidate_profile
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
  BEGIN
    -- Strict Requirement 1: auth.uid() must be present; fail closed if unauthenticated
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

    -- Staff/Admin path: can resolve any candidate profile by mobile
    IF v_is_staff THEN
      SELECT * INTO v_profile
      FROM public.rms_candidate_profiles
      WHERE mobile = v_clean_mobile
      LIMIT 1;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'is_new', false,
          'profile', row_to_json(v_profile)
        );
      END IF;
    END IF;

    -- Candidate path: Strictly bound to v_caller_id
    -- First, check if candidate already has a profile bound to their authenticated user_id
    SELECT * INTO v_profile
    FROM public.rms_candidate_profiles
    WHERE user_id = v_caller_id
    LIMIT 1;

    IF FOUND THEN
      -- Profile belongs to this authenticated user.
      -- If caller passed a different mobile than their profile's registered mobile, forbid!
      IF v_profile.mobile IS NOT NULL AND v_profile.mobile != '' AND v_profile.mobile != v_clean_mobile THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'FORBIDDEN',
          'error', 'Forbidden: You cannot access or query another candidate mobile profile.'
        );
      END IF;

      -- If mobile was previously blank, set it; never overwrite another existing mobile
      IF v_profile.mobile IS NULL OR v_profile.mobile = '' THEN
        UPDATE public.rms_candidate_profiles
        SET mobile = v_clean_mobile, updated_at = now()
        WHERE id = v_profile.id
        RETURNING * INTO v_profile;
      END IF;

      -- If name was blank or default placeholder, update with full name if provided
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

    -- If no profile exists for this user_id, check if a profile already exists with this mobile
    SELECT * INTO v_profile
    FROM public.rms_candidate_profiles
    WHERE mobile = v_clean_mobile
    LIMIT 1;

    IF FOUND THEN
      -- Profile exists with this mobile.
      -- STRICT RULE: Never allow a different caller to take over another candidate's profile!
      IF v_profile.user_id != v_caller_id AND NOT v_is_staff THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'FORBIDDEN',
          'error', 'Forbidden: You cannot access or modify another candidate profile.'
        );
      END IF;

      RETURN jsonb_build_object(
        'success', true,
        'is_new', false,
        'profile', row_to_json(v_profile)
      );
    END IF;

    -- No profile exists for user_id or mobile: create new profile securely bound to auth.uid()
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
console.log('✓ Updated rms_resolve_candidate_profile with strict caller-bound isolation & mobile verification.');

// 2. Hardened rms_submit_candidate_application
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
    v_app_id            uuid;
    v_app_num           text;
    v_status            text;
    v_submitted_at      timestamptz;
  BEGIN
    -- Strict Requirement: caller MUST be authenticated; fail closed if unauthenticated
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'AUTH_REQUIRED',
        'error', 'Authentication required to submit candidate application.'
      );
    END IF;

    SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

    -- Resolve profile by profile ID (PK) OR by caller user_id
    SELECT id, user_id INTO v_cand_profile_id, v_cand_user_id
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

    -- STRICT SECURITY RULE: Caller MUST own this profile, or be staff/admin
    -- Never allow caller to submit or modify another candidate's application!
    IF v_cand_user_id != v_caller_id AND NOT v_is_staff THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Forbidden: You cannot submit an application for another candidate.'
      );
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
        -- Already finalized/submitted application: return existing application info with duplicate flag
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
console.log('✓ Updated rms_submit_candidate_application with strict caller-bound isolation.');

// 3. REVOKE EXECUTE from anon and public; GRANT only to authenticated and service_role
await client.query(`
  REVOKE ALL ON FUNCTION public.rms_resolve_candidate_profile(text, text) FROM anon, public;
  REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM anon, public;

  GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO authenticated, service_role;
`);
console.log('✓ REVOKED EXECUTE from anon & public. GRANTED only to authenticated & service_role.');

await client.end();
console.log('=== SECURITY HARDENING DEPLOYMENT COMPLETE ===');
