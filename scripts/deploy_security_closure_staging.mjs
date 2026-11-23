import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function deploySecurityClosure() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // 1. Strict Fail-Closed Staging Guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  console.log('Target Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got: ' + ref);
  }
  if (dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production reference detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

  // 2. Server-side system config table
  console.log('Creating public.rms_system_config with strict staging project reference...');
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.rms_system_config (
      key text PRIMARY KEY,
      value text NOT NULL,
      updated_at timestamptz DEFAULT now()
    );

    REVOKE ALL ON public.rms_system_config FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE ON public.rms_system_config TO postgres, service_role;

    INSERT INTO public.rms_system_config (key, value)
    VALUES ('active_project_ref', 'vlpschmvotaunsxcunnn')
    ON CONFLICT (key) DO UPDATE SET value = 'vlpschmvotaunsxcunnn', updated_at = now();
  `);

  // 3. Update rms_staging_dummy_otp_login with server-side fail-closed check
  console.log('Updating rms_staging_dummy_otp_login with server-side fail-closed check...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_staging_dummy_otp_login(
      p_mobile text,
      p_token  text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, extensions, pg_temp
    AS $$
    DECLARE
      v_clean_mobile text;
      v_cand_email   text;
      v_password     text;
      v_user_id      uuid;
      v_profile      record;
      v_enc_pw       text;
    BEGIN
      -- STRICT STAGING GUARD: Server-side fail-closed check against public.rms_system_config
      IF NOT EXISTS (
        SELECT 1 FROM public.rms_system_config 
        WHERE key = 'active_project_ref' AND value = 'vlpschmvotaunsxcunnn'
      ) THEN
        RAISE EXCEPTION 'CRITICAL SECURITY VIOLATION: Staging dummy login is strictly prohibited outside Staging (vlpschmvotaunsxcunnn).';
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
            phone = COALESCE(phone, '+91' || v_clean_mobile),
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

  // 4. Storage Policy: Staff/Admin can select candidate-docs
  console.log('Ensuring staff/admin storage policy on candidate-docs...');
  await client.query(`
    DROP POLICY IF EXISTS "candidate_docs_staff_select" ON storage.objects;
    CREATE POLICY "candidate_docs_staff_select" ON storage.objects
    FOR SELECT TO authenticated
    USING (
      bucket_id = 'candidate-docs' AND
      (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff())
    );
  `);

  // 5. Force Row Level Security on all private tables
  console.log('Enforcing Row Level Security on private candidate tables...');
  await client.query(`
    ALTER TABLE public.rms_candidate_profiles FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.rms_applications FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.rms_interview_bookings FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.rms_candidate_documents FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.rms_payments FORCE ROW LEVEL SECURITY;

    REVOKE ALL ON public.rms_candidate_profiles, public.rms_applications, public.rms_interview_bookings, public.rms_candidate_documents, public.rms_payments FROM anon, PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_candidate_profiles, public.rms_applications, public.rms_interview_bookings, public.rms_candidate_documents, public.rms_payments TO authenticated, service_role;

    REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, service_role;

    REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO authenticated, service_role;

    REVOKE ALL ON FUNCTION public.rms_resolve_candidate_profile(text, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO authenticated, service_role;
  `);

  console.log('Security closure deployment completed successfully on Staging.');
  await client.end();
}

deploySecurityClosure().catch(console.error);
