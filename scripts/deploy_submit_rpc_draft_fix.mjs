import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('SAFETY GUARD: Target database URL does not match staging ref: vlpschmvotaunsxcunnn');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

// 1. Take backup of current function definition
const res = await client.query(`
  SELECT pg_get_functiondef(p.oid) as def
  FROM pg_proc p
  JOIN pg_namespace n ON p.pronamespace = n.oid
  WHERE n.nspname = 'public' AND p.proname = 'rms_submit_candidate_application';
`);

const backup = {
  timestamp: new Date().toISOString(),
  target_project: 'vlpschmvotaunsxcunnn',
  function: 'rms_submit_candidate_application',
  definition: res.rows[0]?.def,
};

fs.writeFileSync('project/scripts/pre_submit_rpc_backup.json', JSON.stringify(backup, null, 2));
console.log('✓ Backup saved to project/scripts/pre_submit_rpc_backup.json');

// 2. Deploy updated rms_submit_candidate_application
const updateSql = `
CREATE OR REPLACE FUNCTION public.rms_submit_candidate_application(
  p_candidate_id       uuid,
  p_job_id             uuid,
  p_application_data   jsonb DEFAULT '{}'::jsonb,
  p_preferred_district text DEFAULT NULL::text,
  p_preferred_taluka   text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO authenticated, service_role;
`;

await client.query(updateSql);
console.log('✓ Successfully deployed draft-promoting rms_submit_candidate_application to Staging.');

await client.end();
