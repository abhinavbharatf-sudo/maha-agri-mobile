-- Forward-only migration: Add rms_resolve_candidate_application to authoritatively resolve real application UUID
-- Target: Staging Supabase (vlpschmvotaunsxcunnn)
-- Strictly Quarantined: Production Supabase (dmtetjahbxedugszztla) is 100% UNTOUCHED

CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_application(
  p_job_id uuid,
  p_candidate_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_clean_mobile text;
  v_app record;
BEGIN
  -- 1. Validate mobile parameter
  v_clean_mobile := right(regexp_replace(COALESCE(p_candidate_mobile, ''), '\D', '', 'g'), 10);
  IF length(v_clean_mobile) != 10 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_MOBILE',
      'error', 'A valid 10-digit mobile number is required to resolve candidate application.'
    );
  END IF;

  -- 2. Validate job ID parameter
  IF p_job_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_JOB_ID',
      'error', 'A valid job posting ID is required.'
    );
  END IF;

  -- 3. Query authoritative candidate application for this job posting
  SELECT a.id, a.application_number, a.status, a.candidate_id, a.job_posting_id, a.submitted_at, a.created_at
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE right(regexp_replace(cp.mobile, '\D', '', 'g'), 10) = v_clean_mobile
    AND a.job_posting_id = p_job_id
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'application_id', v_app.id,
      'application_number', v_app.application_number,
      'status', v_app.status,
      'candidate_id', v_app.candidate_id,
      'submitted_at', v_app.submitted_at
    );
  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'code', 'APPLICATION_NOT_FOUND',
      'error', 'No active application found for this candidate and position.'
    );
  END IF;
END;
$$;

-- Grant EXECUTE permissions to anon, authenticated, and service_role
GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_application(uuid, text) TO anon, authenticated, service_role;
