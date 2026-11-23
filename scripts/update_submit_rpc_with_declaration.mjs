import pg from 'pg';
import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ERROR: Production project reference detected!');
  process.exit(1);
}

const localEnv = fs.readFileSync('project/.env.local', 'utf8');
const url = localEnv.match(/VITE_SUPABASE_URL=(.*)/)?.[1]?.trim();
const anonKey = localEnv.match(/VITE_SUPABASE_ANON_KEY=(.*)/)?.[1]?.trim();

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('CONNECTED TO STAGING: vlpschmvotaunsxcunnn');

// 1. Drop existing 5-argument version to avoid ambiguity
await client.query(`
  DROP FUNCTION IF EXISTS public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text);
`);

// 2. Create function supporting p_declaration with DEFAULT NULL
await client.query(`
  CREATE OR REPLACE FUNCTION public.rms_submit_candidate_application(
    p_candidate_id uuid,
    p_job_id uuid,
    p_application_data jsonb DEFAULT '{}'::jsonb,
    p_preferred_district text DEFAULT NULL::text,
    p_preferred_taluka text DEFAULT NULL::text,
    p_declaration jsonb DEFAULT NULL::jsonb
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
    v_final_app_data    jsonb;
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

    -- Merge p_declaration into application_data if provided and not present
    v_final_app_data := COALESCE(p_application_data, '{}'::jsonb);
    IF p_declaration IS NOT NULL AND NOT (v_final_app_data ? 'declaration') THEN
      v_final_app_data := v_final_app_data || jsonb_build_object('declaration', p_declaration);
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
            application_data = v_final_app_data,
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
        -- Already finalized/submitted application: return existing info with duplicate flag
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
      v_final_app_data,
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

// 3. Set ownership and grants
await client.query(`
  ALTER FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text, jsonb) OWNER TO postgres;
  REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text, jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text, jsonb) TO authenticated, service_role;
`);

// 4. Force PostgREST schema cache reload
await client.query(`NOTIFY pgrst, 'reload schema';`);
console.log('PostgreSQL function updated and PostgREST schema cache reload signal dispatched.');

// 5. Test invoking the function via PostgREST with all 6 parameters!
console.log('\n--- TESTING POSTGREST CALL WITH p_declaration PARAMETER ---');
const testMobile = '9911223390';
const anonSb = createClient(url, anonKey, { auth: { persistSession: false } });

const { data: candLogin } = await anonSb.rpc('rms_staging_dummy_otp_login', {
  p_mobile: testMobile,
  p_token: '123456',
});

const candSb = createClient(url, anonKey, { auth: { persistSession: false } });
await candSb.auth.signInWithPassword({
  email: candLogin.email,
  password: candLogin.password,
});

const { data: profRes } = await candSb.rpc('rms_resolve_candidate_profile', {
  p_mobile: testMobile,
});

const jobId = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'; // Area Sales Manager

const { data: testSubmitRes, error: testSubmitErr } = await candSb.rpc('rms_submit_candidate_application', {
  p_candidate_id: profRes.profile.id,
  p_job_id: jobId,
  p_preferred_district: 'Wardha',
  p_preferred_taluka: 'Wardha',
  p_declaration: { statutory_declaration_accepted: true, final_acknowledgement_accepted: true },
  p_application_data: {
    master_profile: { fullName: 'Test Verification Candidate 90', mobile: testMobile },
    job_specific: { preferredDistrict: 'Wardha', preferredTaluka: 'Wardha' },
    declaration: { statutory_declaration_accepted: true, final_acknowledgement_accepted: true }
  }
});

console.log('PostgREST RPC invocation result:');
console.log('Error:', testSubmitErr);
console.log('Data:', testSubmitRes);

await client.end();
