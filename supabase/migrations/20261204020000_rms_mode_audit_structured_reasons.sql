-- ============================================================================
-- Migration: Structured Recruitment Mode Switch Reasons, Audit Immutability & Privacy
-- Version: 20261204020000
-- Target: STAGING (vlpschmvotaunsxcunnn) ONLY — Production (dmtetjahbxedugszztla) strictly untouched
-- ============================================================================

-- 1. Extend public.rms_job_recruitment_mode_audit with structured reason fields
ALTER TABLE public.rms_job_recruitment_mode_audit
  ADD COLUMN IF NOT EXISTS reason_code text,
  ADD COLUMN IF NOT EXISTS reason_label text,
  ADD COLUMN IF NOT EXISTS remarks text;

-- 2. Enforce strict immutability (append-only audit log)
CREATE OR REPLACE FUNCTION public.rms_prevent_mode_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Recruitment mode audit records are immutable and cannot be modified or deleted.'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_rms_job_mode_audit_immutable ON public.rms_job_recruitment_mode_audit;
CREATE TRIGGER trg_rms_job_mode_audit_immutable
  BEFORE UPDATE OR DELETE ON public.rms_job_recruitment_mode_audit
  FOR EACH ROW
  EXECUTE FUNCTION public.rms_prevent_mode_audit_mutation();

-- 3. Restrict direct table privileges & enforce strict Admin/HR-only read RLS
REVOKE ALL ON public.rms_job_recruitment_mode_audit FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.rms_job_recruitment_mode_audit FROM authenticated;
GRANT SELECT ON public.rms_job_recruitment_mode_audit TO authenticated;
GRANT ALL ON public.rms_job_recruitment_mode_audit TO service_role;

DROP POLICY IF EXISTS "rms_job_mode_audit_staff_select" ON public.rms_job_recruitment_mode_audit;
DROP POLICY IF EXISTS "rms_job_mode_audit_hr_admin_select" ON public.rms_job_recruitment_mode_audit;
CREATE POLICY "rms_job_mode_audit_hr_admin_select" ON public.rms_job_recruitment_mode_audit
  FOR SELECT TO authenticated
  USING (
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(auth.uid()), false)
  );

-- 4. Update rms_change_job_recruitment_mode to validate canonical 9 reasons + conditional remarks
DROP FUNCTION IF EXISTS public.rms_change_job_recruitment_mode(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.rms_change_job_recruitment_mode(
  p_job_posting_id uuid,
  p_new_mode text,
  p_apply_scope text,
  p_reason text DEFAULT NULL,
  p_reason_code text DEFAULT NULL,
  p_remarks text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_old_mode text;
  v_affected integer := 0;
  v_reason_code text := NULLIF(trim(COALESCE(p_reason_code, '')), '');
  v_reason_label text;
  v_remarks text := NULLIF(trim(COALESCE(p_remarks, '')), '');
  v_composed_reason text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_new_mode NOT IN ('hr_screening', 'direct_interview') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid recruitment mode.');
  END IF;
  IF p_apply_scope NOT IN ('new_only', 'new_and_eligible_unprocessed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid apply scope.');
  END IF;

  IF v_reason_code IS NOT NULL THEN
    v_reason_label := CASE v_reason_code
      WHEN 'management_decision'            THEN 'Management Decision'
      WHEN 'recruitment_strategy_change'    THEN 'Recruitment Strategy Change'
      WHEN 'high_application_volume'        THEN 'High Application Volume'
      WHEN 'low_application_volume'         THEN 'Low Application Volume'
      WHEN 'hr_screening_requirement'       THEN 'HR Screening Requirement'
      WHEN 'interview_capacity_constraints' THEN 'Interview Capacity Constraints'
      WHEN 'urgent_recruitment_requirement' THEN 'Urgent Recruitment Requirement'
      WHEN 'job_role_eligibility_change'    THEN 'Job Role / Eligibility Change'
      WHEN 'other'                          THEN 'Other'
      ELSE NULL
    END;

    IF v_reason_label IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Invalid recruitment mode switch reason code selected.');
    END IF;

    IF v_reason_code = 'other' AND v_remarks IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Additional remarks are mandatory when "Other" reason is selected.');
    END IF;

    v_composed_reason := CASE
      WHEN v_remarks IS NOT NULL THEN v_reason_label || ' — ' || v_remarks
      ELSE v_reason_label
    END;
  ELSE
    IF p_reason IS NULL OR trim(p_reason) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'A reason is mandatory when changing recruitment mode.');
    END IF;
    v_reason_code := 'other';
    v_reason_label := 'Other';
    v_remarks := COALESCE(v_remarks, trim(p_reason));
    v_composed_reason := trim(p_reason);
  END IF;

  SELECT interview_workflow_mode INTO v_old_mode
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Job posting not found.');
  END IF;

  UPDATE public.rms_job_postings
  SET interview_workflow_mode = p_new_mode,
      mode_updated_at = now(),
      mode_updated_by = v_caller_id,
      updated_at = now()
  WHERE id = p_job_posting_id;

  IF p_apply_scope = 'new_and_eligible_unprocessed' THEN
    WITH updated_apps AS (
      UPDATE public.rms_applications a
      SET effective_workflow_mode = p_new_mode,
          screening_status = CASE
            WHEN p_new_mode = 'hr_screening' AND a.screening_status = 'not_required' THEN 'pending_review'
            WHEN p_new_mode = 'direct_interview' AND a.screening_status = 'pending_review' THEN 'not_required'
            ELSE a.screening_status
          END,
          updated_at = now()
      WHERE a.job_posting_id = p_job_posting_id
        AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
        AND a.status IN ('submitted', 'payment_pending', 'payment_successful', 'interview_slot_pending')
        AND a.interview_invitation_status = 'not_sent'
        AND a.screening_status IN ('not_required', 'pending_review')
        AND NOT EXISTS (
          SELECT 1 FROM public.rms_interview_bookings b
          WHERE b.application_id = a.id
            AND b.attendance_status IN ('booked', 'present')
        )
      RETURNING a.id
    )
    SELECT count(*) INTO v_affected FROM updated_apps;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    SELECT a.id, v_caller_id, 'HR/Admin', 'mode_switch', v_composed_reason,
           jsonb_build_object(
             'old_mode', v_old_mode,
             'new_mode', p_new_mode,
             'scope', p_apply_scope,
             'reason_code', v_reason_code,
             'reason_label', v_reason_label
           )
    FROM public.rms_applications a
    WHERE a.job_posting_id = p_job_posting_id
      AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
      AND a.effective_workflow_mode = p_new_mode
      AND a.updated_at >= now() - interval '5 seconds';
  END IF;

  INSERT INTO public.rms_job_recruitment_mode_audit (
    job_posting_id,
    changed_by,
    changed_at,
    old_mode,
    new_mode,
    apply_scope,
    reason,
    reason_code,
    reason_label,
    remarks,
    affected_count
  ) VALUES (
    p_job_posting_id,
    v_caller_id,
    now(),
    v_old_mode,
    p_new_mode,
    p_apply_scope,
    v_composed_reason,
    v_reason_code,
    v_reason_label,
    v_remarks,
    v_affected
  );

  RETURN jsonb_build_object(
    'success', true,
    'job_posting_id', p_job_posting_id,
    'old_mode', v_old_mode,
    'new_mode', p_new_mode,
    'apply_scope', p_apply_scope,
    'reason_code', v_reason_code,
    'reason_label', v_reason_label,
    'remarks', v_remarks,
    'changed_by', v_caller_id,
    'affected_applications', v_affected
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text, text, text) TO authenticated, service_role;
