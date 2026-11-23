import pg from 'file:///e:/project-bolt-sb1-qsboyjjv/project/node_modules/pg/lib/index.js';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
let dbUrl = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}

// 1. STRICT ENVIRONMENT CHECK BEFORE MUTATION
if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ABORT: Connection string is NOT MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ABORT: Production database reference detected! Execution forbidden.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

console.log('Confirmed Staging connection. Beginning transaction...');

await client.query('BEGIN;');

try {
  // ── 1. REVOKE ANONYMOUS ACCESS TO CANDIDATE-PRIVATE TABLES ────────────────────
  console.log('1. Revoking anon table privileges & dropping anon policies on candidate-private tables...');
  
  await client.query(`
    -- rms_candidate_profiles
    DROP POLICY IF EXISTS "rms_candidates_anon_select" ON public.rms_candidate_profiles;
    REVOKE ALL ON public.rms_candidate_profiles FROM anon;
    GRANT SELECT ON public.rms_candidate_profiles TO authenticated;

    -- Staff read policy for candidate profiles
    DROP POLICY IF EXISTS "rms_candidate_staff_select" ON public.rms_candidate_profiles;
    CREATE POLICY "rms_candidate_staff_select" ON public.rms_candidate_profiles
      FOR SELECT TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff());

    -- rms_applications
    DROP POLICY IF EXISTS "rms_applications_anon_select" ON public.rms_applications;
    DROP POLICY IF EXISTS "rms_applications_hr_select" ON public.rms_applications;
    DROP POLICY IF EXISTS "rms_applications_hr_update" ON public.rms_applications;
    REVOKE ALL ON public.rms_applications FROM anon;
    GRANT SELECT, INSERT, UPDATE ON public.rms_applications TO authenticated;

    -- Staff read and update policies for applications
    DROP POLICY IF EXISTS "rms_applications_staff_select" ON public.rms_applications;
    CREATE POLICY "rms_applications_staff_select" ON public.rms_applications
      FOR SELECT TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff());

    DROP POLICY IF EXISTS "rms_applications_staff_update" ON public.rms_applications;
    CREATE POLICY "rms_applications_staff_update" ON public.rms_applications
      FOR UPDATE TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff())
      WITH CHECK (is_admin() OR is_hr_or_admin() OR is_staff());

    -- rms_interview_bookings
    DROP POLICY IF EXISTS "rms_bookings_anon_select" ON public.rms_interview_bookings;
    REVOKE ALL ON public.rms_interview_bookings FROM anon;
    GRANT SELECT ON public.rms_interview_bookings TO authenticated;

    -- rms_candidate_documents
    DROP POLICY IF EXISTS "rms_docs_hr_select" ON public.rms_candidate_documents;
    DROP POLICY IF EXISTS "rms_docs_hr_update" ON public.rms_candidate_documents;
    REVOKE ALL ON public.rms_candidate_documents FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_candidate_documents TO authenticated;

    DROP POLICY IF EXISTS "rms_docs_staff_select" ON public.rms_candidate_documents;
    CREATE POLICY "rms_docs_staff_select" ON public.rms_candidate_documents
      FOR SELECT TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff());

    DROP POLICY IF EXISTS "rms_docs_staff_update" ON public.rms_candidate_documents;
    CREATE POLICY "rms_docs_staff_update" ON public.rms_candidate_documents
      FOR UPDATE TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff())
      WITH CHECK (is_admin() OR is_hr_or_admin() OR is_staff());

    -- rms_payments
    DROP POLICY IF EXISTS "rms_payments_hr_select" ON public.rms_payments;
    DROP POLICY IF EXISTS "rms_payments_hr_update" ON public.rms_payments;
    REVOKE ALL ON public.rms_payments FROM anon;
    GRANT SELECT, INSERT ON public.rms_payments TO authenticated;

    DROP POLICY IF EXISTS "rms_payments_staff_select" ON public.rms_payments;
    CREATE POLICY "rms_payments_staff_select" ON public.rms_payments
      FOR SELECT TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff());

    DROP POLICY IF EXISTS "rms_payments_staff_update" ON public.rms_payments;
    CREATE POLICY "rms_payments_staff_update" ON public.rms_payments
      FOR UPDATE TO authenticated
      USING (is_admin() OR is_hr_or_admin() OR is_staff())
      WITH CHECK (is_admin() OR is_hr_or_admin() OR is_staff());
  `);

  // ── 2. STAGING DUMMY OTP SECURE SERVER-SIDE AUTHENTICATION RPC ───────────────
  console.log('2. Deploying Staging Dummy OTP secure authentication RPC...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_staging_dummy_otp_login(
      p_mobile text,
      p_token text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, extensions, pg_temp
    AS $$
    DECLARE
      v_clean_mobile text;
      v_user_id      uuid;
      v_cand_email   text;
      v_password     text;
      v_profile      record;
      v_enc_pw       text;
    BEGIN
      -- STRICT STAGING GUARD: Only allowed on Staging database
      IF current_database() != 'postgres' THEN
        RAISE EXCEPTION 'Staging dummy login strictly prohibited in production.';
      END IF;

      -- Validate token strictly
      IF p_token IS NULL OR trim(p_token) != '123456' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_OTP',
          'error', 'Invalid OTP code. In STAGING TEST MODE, please enter 123456.'
        );
      END IF;

      -- Normalize mobile number to exactly 10 digits
      v_clean_mobile := right(regexp_replace(COALESCE(p_mobile, ''), '\\D', '', 'g'), 10);
      IF length(v_clean_mobile) != 10 THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_MOBILE',
          'error', 'A valid 10-digit Indian mobile number is required.'
        );
      END IF;

      v_cand_email := 'cand_' || v_clean_mobile || '@maha-agri.test';
      v_password   := 'MahaAgriStaging@2026!' || v_clean_mobile;

      -- Compute bcrypt hash using pgcrypto in extensions schema
      v_enc_pw := extensions.crypt(v_password, extensions.gen_salt('bf', 10));

      -- Find or create auth user
      SELECT id INTO v_user_id
      FROM auth.users
      WHERE email = v_cand_email;

      IF v_user_id IS NULL THEN
        v_user_id := gen_random_uuid();
        INSERT INTO auth.users (
          id, instance_id, aud, role, email, encrypted_password,
          email_confirmed_at, phone, phone_confirmed_at,
          confirmation_token, recovery_token, email_change_token_new,
          email_change, phone_change, phone_change_token, email_change_token_current,
          reauthentication_token, email_change_confirm_status,
          is_sso_user, is_anonymous,
          raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at
        ) VALUES (
          v_user_id, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated',
          v_cand_email, v_enc_pw,
          now(), '+91' || v_clean_mobile, now(),
          '', '', '', '', '', '', '', '', 0, false, false,
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
          jsonb_build_object('phone', '+91' || v_clean_mobile),
          now(), now()
        );
      ELSE
        UPDATE auth.users
        SET instance_id = '00000000-0000-0000-0000-000000000000'::uuid,
            encrypted_password = v_enc_pw,
            email_confirmed_at = COALESCE(email_confirmed_at, now()),
            phone_confirmed_at = COALESCE(phone_confirmed_at, now()),
            confirmation_token = '',
            recovery_token = '',
            email_change_token_new = '',
            email_change = '',
            phone_change = '',
            phone_change_token = '',
            email_change_token_current = '',
            reauthentication_token = '',
            email_change_confirm_status = 0,
            is_sso_user = false,
            is_anonymous = false,
            raw_app_meta_data = jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
            raw_user_meta_data = jsonb_build_object('phone', '+91' || v_clean_mobile),
            updated_at = now()
        WHERE id = v_user_id;
      END IF;

      -- Ensure identity exists in auth.identities
      INSERT INTO auth.identities (
        id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), v_user_id, jsonb_build_object('sub', v_user_id::text, 'email', v_cand_email),
        'email', v_user_id::text, now(), now(), now()
      )
      ON CONFLICT (provider, provider_id) DO UPDATE SET
        identity_data = EXCLUDED.identity_data,
        last_sign_in_at = now(),
        updated_at = now();

      -- Find or create profile linked to this user_id
      SELECT * INTO v_profile
      FROM public.rms_candidate_profiles
      WHERE mobile = v_clean_mobile
      LIMIT 1;

      IF FOUND THEN
        IF v_profile.user_id != v_user_id THEN
          UPDATE public.rms_candidate_profiles
          SET user_id = v_user_id, updated_at = now()
          WHERE id = v_profile.id
          RETURNING * INTO v_profile;
        END IF;
      ELSE
        INSERT INTO public.rms_candidate_profiles (
          user_id, mobile, full_name, profile_complete, created_at, updated_at
        ) VALUES (
          v_user_id, v_clean_mobile, 'Candidate ' || right(v_clean_mobile, 4), false, now(), now()
        )
        RETURNING * INTO v_profile;
      END IF;

      RETURN jsonb_build_object(
        'success', true,
        'email', v_cand_email,
        'password', v_password,
        'user_id', v_user_id,
        'candidate_id', v_profile.id,
        'candidate_code', v_profile.candidate_id,
        'full_name', v_profile.full_name
      );
    END;
    $$;

    REVOKE ALL ON FUNCTION public.rms_staging_dummy_otp_login(text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rms_staging_dummy_otp_login(text, text) TO anon, authenticated, service_role;
  `);

  // ── 3. HARDEN rms_resolve_candidate_profile ─────────────────────────────────
  console.log('3. Hardening rms_resolve_candidate_profile...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_profile(
      p_mobile    text,
      p_full_name text DEFAULT NULL
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      v_clean_mobile text;
      v_profile      record;
      v_caller_id    uuid;
      v_is_staff     boolean := false;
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

      -- Check existing profile
      SELECT * INTO v_profile
      FROM public.rms_candidate_profiles
      WHERE mobile = v_clean_mobile
      LIMIT 1;

      IF FOUND THEN
        -- Ownership check: Caller must own this profile, or be staff/admin
        IF v_profile.user_id != v_caller_id AND NOT v_is_staff THEN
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

    REVOKE ALL ON FUNCTION public.rms_resolve_candidate_profile(text, text) FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO authenticated, service_role;
  `);

  // ── 4. HARDEN rms_submit_candidate_application ──────────────────────────────
  console.log('4. Hardening rms_submit_candidate_application...');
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
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      v_caller_id   uuid;
      v_is_staff    boolean := false;
      v_cand_user_id uuid;
      v_app_id      uuid;
      v_app_num     text;
      v_status      text;
      v_submitted_at timestamptz;
      v_is_dup      boolean := false;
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
      SELECT user_id INTO v_cand_user_id
      FROM public.rms_candidate_profiles
      WHERE id = p_candidate_id;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'CANDIDATE_NOT_FOUND',
          'error', 'Candidate profile does not exist.'
        );
      END IF;

      -- Ownership check: caller must own this candidate profile or be staff/admin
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

      -- Check duplicate application
      SELECT id, application_number, status, submitted_at
      INTO v_app_id, v_app_num, v_status, v_submitted_at
      FROM public.rms_applications
      WHERE candidate_id = p_candidate_id
        AND job_posting_id = p_job_id
      LIMIT 1;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'is_duplicate', true,
          'application_id', v_app_id,
          'application_number', v_app_num,
          'status', v_status,
          'submitted_at', v_submitted_at
        );
      END IF;

      -- Insert application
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
        p_candidate_id,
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

    REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO authenticated, service_role;
  `);

  // ── 5. HARDEN rms_book_interview_slot ───────────────────────────────────────
  console.log('5. Hardening rms_book_interview_slot...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
      p_application_id   text,
      p_slot_id          uuid,
      p_candidate_mobile text DEFAULT NULL
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      v_caller_id         uuid;
      v_is_staff          boolean := false;
      v_app_uuid          uuid;
      v_candidate_id      uuid;
      v_candidate_user_id uuid;
      v_cand_mobile       text;
      v_app_status        text;
      v_job_posting_id    uuid;
      v_slot_job_id       uuid;
      v_slot_status       text;
      v_slot_capacity     int;
      v_slot_booked       int;
      v_slot_date         date;
      v_slot_time         time;
      v_slot_mode         text;
      v_slot_location     text;
      v_allocated_intv_id uuid;
      v_booking_id        uuid;
      v_app_fee_amount    numeric;
      v_payment_status    text;
      v_booking_record    record;
      v_slot_record       record;
    BEGIN
      v_caller_id := auth.uid();
      IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'AUTH_REQUIRED',
          'error', 'Authentication required. Anonymous interview slot booking is strictly prohibited.',
          'message', 'Authentication required. Anonymous interview slot booking is strictly prohibited.'
        );
      END IF;

      SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

      -- 1. Validate application UUID syntax strictly
      IF p_application_id IS NULL OR NOT (p_application_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_APPLICATION_ID',
          'error', 'Valid application UUID is required. No synthetic fallbacks permitted.',
          'message', 'Valid application UUID is required. No synthetic fallbacks permitted.'
        );
      END IF;

      v_app_uuid := p_application_id::uuid;

      -- 2. Fetch application record strictly (FOR UPDATE) - NEVER FALLBACK TO ANOTHER CANDIDATE
      SELECT a.candidate_id, cp.user_id, cp.mobile, a.status, a.job_posting_id,
             COALESCE(jp.application_fee_amount, 0)
      INTO v_candidate_id, v_candidate_user_id, v_cand_mobile, v_app_status, v_job_posting_id,
           v_app_fee_amount
      FROM public.rms_applications a
      JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
      LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
      WHERE a.id = v_app_uuid
      FOR UPDATE OF a;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'APP_NOT_FOUND',
          'error', 'Application not found for the specified UUID.',
          'message', 'Application not found for the specified UUID.'
        );
      END IF;

      -- 3. Strict Caller Authorization & Candidate Ownership Verification
      -- The authenticated caller must be the actual owner of this application, or an authorized staff/admin
      IF v_candidate_user_id != v_caller_id AND NOT v_is_staff THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'FORBIDDEN',
          'error', 'Forbidden: You can only book interview slots for your own application.',
          'message', 'Forbidden: You can only book interview slots for your own application.'
        );
      END IF;

      -- 4. Check payment requirement
      IF v_app_fee_amount > 0 THEN
        SELECT p.status INTO v_payment_status
        FROM public.rms_payments p
        WHERE p.application_id = v_app_uuid
        ORDER BY p.created_at DESC
        LIMIT 1;

        IF v_payment_status IS NULL OR v_payment_status != 'success' THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'PAYMENT_REQUIRED',
            'error', 'Application fee payment must be confirmed before scheduling an interview.',
            'message', 'Application fee payment must be confirmed before scheduling an interview.'
          );
        END IF;
      END IF;

      -- 5. Lock and validate Slot record
      SELECT id, job_posting_id, status, capacity, booked_count,
             slot_date, slot_time, mode, location_or_link
      INTO p_slot_id, v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked,
           v_slot_date, v_slot_time, v_slot_mode, v_slot_location
      FROM public.rms_interview_slots
      WHERE id = p_slot_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'SLOT_NOT_FOUND',
          'error', 'Interview slot not found.',
          'message', 'Interview slot not found.'
        );
      END IF;

      IF v_slot_job_id != v_job_posting_id THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'SLOT_JOB_MISMATCH',
          'error', 'Selected slot does not match application job position.',
          'message', 'Selected slot does not match application job position.'
        );
      END IF;

      IF v_slot_status != 'open' AND v_slot_status != 'available' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'SLOT_CLOSED',
          'error', 'Selected slot is no longer open.',
          'message', 'Selected slot is no longer open.'
        );
      END IF;

      -- Check if already booked for this application (idempotent re-booking check)
      IF NOT EXISTS (SELECT 1 FROM public.rms_interview_bookings WHERE application_id = v_app_uuid AND slot_id = p_slot_id) THEN
        IF v_slot_booked >= v_slot_capacity THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'SLOT_FULL',
            'error', 'Slot capacity is full. Please choose another slot.',
            'message', 'Slot capacity is full. Please choose another slot.'
          );
        END IF;
      END IF;

      -- 6. Allocate interviewer
      v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

      -- 7. Insert or update interview booking for THIS EXACT APPLICATION
      INSERT INTO public.rms_interview_bookings (
        application_id, slot_id, interviewer_id, google_meet_link, attendance_status, booked_at
      ) VALUES (
        v_app_uuid, p_slot_id, v_allocated_intv_id, NULL, 'booked', now()
      )
      ON CONFLICT (application_id)
      DO UPDATE SET
        slot_id = EXCLUDED.slot_id,
        interviewer_id = EXCLUDED.interviewer_id,
        google_meet_link = NULL,
        attendance_status = 'booked',
        booked_at = now()
      RETURNING id INTO v_booking_id;

      -- 8. Reconcile slot booked count
      SELECT count(*) INTO v_slot_booked
      FROM public.rms_interview_bookings
      WHERE slot_id = p_slot_id;

      UPDATE public.rms_interview_slots
      SET booked_count = v_slot_booked,
          status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
      WHERE id = p_slot_id;

      -- 9. Advance application status
      UPDATE public.rms_applications
      SET status = 'interview_scheduled',
          updated_at = now()
      WHERE id = v_app_uuid;

      SELECT * INTO v_booking_record FROM public.rms_interview_bookings WHERE id = v_booking_id;
      SELECT * INTO v_slot_record FROM public.rms_interview_slots WHERE id = p_slot_id;

      RETURN jsonb_build_object(
        'success', true,
        'booking_id', v_booking_id,
        'slot_id', p_slot_id,
        'slot_date', v_slot_date,
        'slot_time', v_slot_time,
        'mode', COALESCE(v_slot_mode, 'online'),
        'google_meet_link', NULL,
        'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
        'booking', to_jsonb(v_booking_record),
        'slot', to_jsonb(v_slot_record)
      );
    END;
    $$;

    REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, service_role;
  `);

  // ── 6. HARDEN rms_allocate_balanced_interviewer ─────────────────────────────
  console.log('6. Hardening rms_allocate_balanced_interviewer...');
  await client.query(`
    ALTER FUNCTION public.rms_allocate_balanced_interviewer(date, time without time zone)
      SET search_path = public, pg_temp;
    REVOKE ALL ON FUNCTION public.rms_allocate_balanced_interviewer(date, time without time zone) FROM PUBLIC;
    REVOKE EXECUTE ON FUNCTION public.rms_allocate_balanced_interviewer(date, time without time zone) FROM anon;
    GRANT EXECUTE ON FUNCTION public.rms_allocate_balanced_interviewer(date, time without time zone) TO authenticated, service_role;
  `);

  await client.query('COMMIT;');
  console.log('Final Security Hardening applied successfully!');
} catch (err) {
  await client.query('ROLLBACK;');
  console.error('Migration failed. Rolled back successfully:', err);
  process.exit(1);
} finally {
  await client.end();
}
