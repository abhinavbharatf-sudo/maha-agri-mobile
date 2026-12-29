-- =============================================================================
-- Migration: 20261126002000_rms_record_final_selection_waitlist.sql
-- Description: Security-preserving update to rms_record_final_selection RPC:
--              1. Preserves deployed RBAC: (public.is_admin() OR public.is_hr_or_admin())
--              2. Independently persists all 4 HR decisions:
--                 - Selected   => status = 'selected',     final_selection_status = 'selected'
--                 - Rejected   => status = 'rejected',     final_selection_status = 'rejected'
--                 - Waitlisted => status = 'wait_list',    final_selection_status = 'wait_list'
--                 - On Hold    => status = 'under_review', final_selection_status = 'on_hold'
--              3. Preserves audit fields: final_selection_by, final_selection_at, remarks, updated_at
--              4. Preserves SECURITY DEFINER, search_path = public, pg_temp
--              5. Preserves existing WhatsApp notification queueing & idempotency
--              6. Uses only verified existing template_key values from rms_notification_templates
-- Target Schema: public
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rms_record_final_selection(
  p_application_id  uuid,
  p_decision        text, -- 'selected' | 'rejected' | 'wait_list' | 'waitlisted' | 'on_hold'
  p_remarks         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_normalized_decision text;
  v_app_status          text;
  v_template_key        text;
  v_cand_mobile         text;
  v_cand_name           text;
  v_job_title           text;
BEGIN
  -- 1. Preserved Strict Server-Side RBAC: Super Admin, Admin, or HR
  -- Interviewers (general staff) CANNOT make final selection decisions
  IF NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Unauthorized. Super Admin, Admin, or HR role required for final selection.'
    );
  END IF;

  -- 2. Four Independent Decision Mappings with verified template keys
  IF p_decision = 'wait_list' OR p_decision = 'waitlisted' THEN
    v_normalized_decision := 'wait_list';
    v_app_status          := 'wait_list';
    v_template_key        := 'result_wait_list';
  ELSIF p_decision = 'selected' THEN
    v_normalized_decision := 'selected';
    v_app_status          := 'selected';
    v_template_key        := 'result_selected';
  ELSIF p_decision = 'rejected' THEN
    v_normalized_decision := 'rejected';
    v_app_status          := 'rejected';
    v_template_key        := 'result_rejected';
  ELSIF p_decision = 'on_hold' THEN
    v_normalized_decision := 'on_hold';
    v_app_status          := 'under_review';
    v_template_key        := NULL; -- On Hold skips notification entirely (no premature or inaccurate notification sent)
  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid selection decision. Must be selected, rejected, wait_list (or waitlisted), or on_hold.'
    );
  END IF;

  -- 3. Authoritative Audit Envelope & Application Status Update
  UPDATE public.rms_applications
  SET final_selection_status  = v_normalized_decision,
      final_selection_by      = auth.uid(),
      final_selection_at      = now(),
      final_selection_remarks = p_remarks,
      status                  = v_app_status,
      updated_at              = now()
  WHERE id = p_application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  -- 4. Candidate WhatsApp Notification Queue Integration
  -- Notification is enqueued ONLY when a valid template_key exists.
  -- On Hold sets v_template_key = NULL and skips notification queueing entirely.
  IF v_template_key IS NOT NULL THEN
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
      'final_selection_' || v_normalized_decision,
      v_cand_mobile,
      v_template_key,
      jsonb_build_object(
        'candidate_name', v_cand_name,
        'job_title', v_job_title,
        'decision', v_normalized_decision,
        'remarks', p_remarks
      ),
      'selection_decision_' || p_application_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'decision', v_normalized_decision,
    'status', v_app_status,
    'message', 'Final selection decision recorded successfully.'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rms_record_final_selection(uuid, text, text) TO authenticated;
