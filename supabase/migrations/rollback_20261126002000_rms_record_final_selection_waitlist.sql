-- =============================================================================
-- Rollback Migration: rollback_20261126002000_rms_record_final_selection_waitlist.sql
-- Description: Accurately restores the active deployed definition of
--              public.rms_record_final_selection from migration
--              20261107150000_rms_critical_corrections.sql:
--              1. Restores RBAC: (public.is_admin() OR public.is_hr_or_admin())
--              2. Restores 3 decisions: ('selected', 'rejected', 'on_hold')
--              3. Restores notification queue insert with 'result_wait_list' for on_hold
--              4. Restores idempotency key: 'selection_decision_' || p_application_id
--              5. Preserves SECURITY DEFINER, search_path, and EXECUTE grant
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rms_record_final_selection(
  p_application_id  uuid,
  p_decision        text, -- 'selected' | 'rejected' | 'on_hold'
  p_remarks         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cand_mobile text;
  v_cand_name   text;
  v_job_title   text;
BEGIN
  -- Strict Server-Side RBAC Enforcement: Super Admin, Admin, or HR only
  -- Interviewers (general staff) CANNOT make final selection decisions
  IF NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Super Admin, Admin, or HR role required for final selection.');
  END IF;

  IF p_decision NOT IN ('selected', 'rejected', 'on_hold') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid selection decision. Must be selected, rejected, or on_hold.');
  END IF;

  UPDATE public.rms_applications
  SET final_selection_status = p_decision,
      final_selection_by = auth.uid(),
      final_selection_at = now(),
      final_selection_remarks = p_remarks,
      status = CASE 
        WHEN p_decision = 'selected' THEN 'selected'
        WHEN p_decision = 'rejected' THEN 'rejected'
        WHEN p_decision = 'on_hold'  THEN 'under_review'
        ELSE status
      END,
      updated_at = now()
  WHERE id = p_application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  -- Queue candidate WhatsApp notification upon final decision
  SELECT cp.mobile, cp.full_name, jp.title
  INTO v_cand_mobile, v_cand_name, v_job_title
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id;

  INSERT INTO public.rms_notification_queue (
    entity_type, entity_id, event_key, recipient_mobile, template_key, payload, idempotency_key
  ) VALUES (
    'rms_applications',
    p_application_id::text,
    'final_selection_' || p_decision,
    v_cand_mobile,
    'result_' || CASE WHEN p_decision = 'on_hold' THEN 'wait_list' ELSE p_decision END,
    jsonb_build_object(
      'candidate_name', v_cand_name,
      'job_title', v_job_title,
      'decision', p_decision,
      'remarks', p_remarks
    ),
    'selection_decision_' || p_application_id::text
  ) ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN jsonb_build_object('success', true, 'decision', p_decision, 'message', 'Final selection decision recorded successfully.');
END;
$$;

GRANT EXECUTE ON FUNCTION public.rms_record_final_selection(uuid, text, text) TO authenticated;
