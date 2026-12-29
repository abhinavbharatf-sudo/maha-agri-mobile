-- ============================================================================
-- Migration: 20261211000000_rms_whatsapp_15_template_lifecycle_triggers.sql
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn) — Pending Review
--
-- Aligns all database RPC notification queue triggers with the 15 Meta-approved
-- Mode A/B WhatAPI templates (`01_mode_ab_application_receive` through
-- `15_mode_ab_final_not_selected_notification`), restores automated 24h &
-- pre-interview joining link reminders across booking and reschedule flows, and
-- propagates entity_id/booking_id in rms_process_notification_batch.
-- ============================================================================

BEGIN;

-- ── 1. Shared Helper: Queue 24h & 10-Min Pre-Interview Joining Link Reminders (IST) ──
CREATE OR REPLACE FUNCTION public.rms_enqueue_interview_reminders(
  p_booking_id         uuid,
  p_application_id     uuid,
  p_mobile             text,
  p_candidate_name     text,
  p_application_number text,
  p_job_title          text,
  p_slot_date          date,
  p_slot_time          time,
  p_meet_link          text DEFAULT NULL,
  p_slot_id            uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_interview_ts timestamptz;
  v_slot_id      uuid;
BEGIN
  IF p_booking_id IS NULL OR NULLIF(trim(COALESCE(p_mobile, '')), '') IS NULL THEN
    RETURN;
  END IF;

  v_slot_id := p_slot_id;
  IF v_slot_id IS NULL THEN
    SELECT slot_id INTO v_slot_id FROM public.rms_interview_bookings WHERE id = p_booking_id;
  END IF;

  -- Cancel superseded pending reminders for this booking/application cleanly
  UPDATE public.rms_notification_queue
  SET status = 'cancelled',
      last_error = 'Replaced by updated interview schedule',
      processed_at = now()
  WHERE (booking_id = p_booking_id OR (p_application_id IS NOT NULL AND entity_id = p_application_id::text))
    AND status = 'pending'
    AND (
      event_key LIKE 'interview_reminder%'
      OR event_key LIKE 'interview_joining_link%'
      OR template_key IN ('10_mode_ab_interview_reminder_24_hours', '11_mode_ab_interview_joining_link')
    );

  v_interview_ts := (p_slot_date::text || ' ' || p_slot_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata';

  -- 24-Hour Reminder (`10_mode_ab_interview_reminder_24_hours`)
  IF v_interview_ts - interval '24 hours' > now() THEN
    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_bookings', p_application_id::text, 'interview_reminder_24h', p_mobile, '10_mode_ab_interview_reminder_24_hours',
      jsonb_build_object(
        'slot_id', v_slot_id,
        'candidate_name', COALESCE(p_candidate_name, 'Candidate'),
        'job_title', COALESCE(p_job_title, 'Position'),
        'application_number', COALESCE(p_application_number, 'N/A'),
        'interview_date', to_char(p_slot_date, 'DD Mon YYYY'),
        'interview_time', to_char(p_slot_time, 'HH12:MI AM') || ' IST'
      ),
      p_booking_id, v_interview_ts - interval '24 hours',
      'notif_rem_24h_' || p_booking_id::text || '_' || to_char(p_slot_date, 'YYYYMMDD') || '_' || to_char(p_slot_time, 'HH24MI')
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  -- 10-Minute Pre-Interview Joining Link (`11_mode_ab_interview_joining_link`)
  -- Dispatched strictly at or after (interview_start - 10 minutes) when google_meet_link is set.
  IF v_interview_ts > now() THEN
    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_bookings', p_application_id::text, 'interview_joining_link_scheduled', p_mobile, '11_mode_ab_interview_joining_link',
      jsonb_build_object(
        'slot_id', v_slot_id,
        'candidate_name', COALESCE(p_candidate_name, 'Candidate'),
        'job_title', COALESCE(p_job_title, 'Position'),
        'application_number', COALESCE(p_application_number, 'N/A'),
        'interview_date', to_char(p_slot_date, 'DD Mon YYYY'),
        'interview_time', to_char(p_slot_time, 'HH12:MI AM') || ' IST',
        'meet_link', NULLIF(trim(COALESCE(p_meet_link, '')), '')
      ),
      p_booking_id, GREATEST(now(), v_interview_ts - interval '10 minutes'),
      'notif_join_10m_' || p_booking_id::text || '_' || to_char(p_slot_date, 'YYYYMMDD') || '_' || to_char(p_slot_time, 'HH24MI')
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rms_enqueue_interview_reminders(
  uuid, uuid, text, text, text, text, date, time, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_enqueue_interview_reminders(
  uuid, uuid, text, text, text, text, date, time, text, uuid
) TO service_role;

-- ── 2. Update rms_submit_application (Queue 01, 02 for Free Mode B, 03 for Paid) ─
CREATE OR REPLACE FUNCTION public.rms_submit_application(
  p_job_posting_id uuid,
  p_preferred_district text,
  p_preferred_taluka text,
  p_master_profile jsonb,
  p_job_specific jsonb,
  p_declaration jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_candidate record;
  v_job record;
  v_existing_app record;
  v_target_status text;
  v_fee numeric;
  v_app_type text;
  v_is_cat_exempt boolean := false;
  v_cand_category text;
  v_snapshot jsonb;
  v_app_data jsonb;
  v_new_id uuid;
  v_app_number text;
  v_final_status text;
  v_final_submitted_at timestamptz;
  v_is_dist_level boolean;
  v_dist_alloc jsonb;
  v_taluka_alloc jsonb;
  v_workflow_mode text;
  v_screening_status text;
  v_cand_name text;
  v_cand_mobile text;
  v_payment_deadline_label text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required: You must be authenticated to submit an application.'
      USING ERRCODE = '28000';
  END IF;

  SELECT id, full_name, mobile, district, taluka, date_of_birth, gender, caste_category
  INTO v_candidate
  FROM public.rms_candidate_profiles
  WHERE user_id = v_user_id;

  IF v_candidate.id IS NULL THEN
    RAISE EXCEPTION 'Candidate profile not found for authenticated account.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM id FROM public.rms_candidate_profiles WHERE id = v_candidate.id FOR UPDATE;

  SELECT id, title, department, status, is_trashed, publish_date, closing_date,
         application_close_date, never_close_applications, application_fee_amount,
         application_type, fee_exemption_enabled, fee_exemption_categories,
         location_districts, vacancy_allocations,
         COALESCE(interview_workflow_mode, 'hr_screening') AS interview_workflow_mode
  INTO v_job
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id;

  IF v_job.id IS NULL OR COALESCE(v_job.is_trashed, false) = true THEN
    RAISE EXCEPTION 'Selected position does not exist or has been archived.' USING ERRCODE = 'P0003';
  END IF;

  IF v_job.status <> 'published' THEN
    RAISE EXCEPTION 'Applications are closed for this position (Current status: %)', v_job.status USING ERRCODE = 'P0003';
  END IF;

  IF v_job.publish_date IS NOT NULL AND clock_timestamp() < v_job.publish_date THEN
    RAISE EXCEPTION 'Applications have not opened yet for this position.' USING ERRCODE = 'P0003';
  END IF;

  IF COALESCE(v_job.never_close_applications, false) = false THEN
    IF v_job.closing_date IS NOT NULL AND clock_timestamp() > v_job.closing_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.closing_date USING ERRCODE = 'P0004';
    END IF;
    IF v_job.application_close_date IS NOT NULL AND clock_timestamp() > v_job.application_close_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.application_close_date USING ERRCODE = 'P0004';
    END IF;
  END IF;

  IF v_job.location_districts IS NOT NULL
     AND jsonb_typeof(v_job.location_districts) = 'array'
     AND jsonb_array_length(v_job.location_districts) > 0 THEN
    IF NOT (v_job.location_districts ? p_preferred_district) THEN
      RAISE EXCEPTION 'The selected district (%) is not eligible for this position.', p_preferred_district USING ERRCODE = '22023';
    END IF;
  END IF;

  v_is_dist_level := COALESCE(v_job.vacancy_allocations->>'vacancy_level', '') = 'district';
  IF NOT v_is_dist_level AND p_preferred_taluka IS NOT NULL AND p_preferred_taluka <> '' THEN
    IF v_job.vacancy_allocations IS NOT NULL
       AND (v_job.vacancy_allocations ? 'district_allocations')
       AND (v_job.vacancy_allocations->'district_allocations') ? p_preferred_district THEN
      v_dist_alloc := v_job.vacancy_allocations->'district_allocations'->p_preferred_district;
      IF v_dist_alloc IS NOT NULL AND (v_dist_alloc ? 'taluka_allocations') THEN
        v_taluka_alloc := v_dist_alloc->'taluka_allocations';
        IF v_taluka_alloc IS NOT NULL AND v_taluka_alloc <> '{}'::jsonb THEN
          IF NOT (v_taluka_alloc ? p_preferred_taluka) OR (v_taluka_alloc->p_preferred_taluka->>'included')::boolean = false THEN
            RAISE EXCEPTION 'The selected taluka (%) has no allocated vacancies in % district.', p_preferred_taluka, p_preferred_district USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  SELECT id, application_number, status, submitted_at, created_at, application_data
  INTO v_existing_app
  FROM public.rms_applications
  WHERE candidate_id = v_candidate.id
    AND job_posting_id = p_job_posting_id
    AND COALESCE((to_jsonb(rms_applications)->>'is_trashed')::boolean, false) = false
  FOR UPDATE;

  IF v_existing_app.id IS NOT NULL AND v_existing_app.status <> 'draft' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_submitted', true,
      'application_id', v_existing_app.id,
      'application_number', v_existing_app.application_number,
      'status', v_existing_app.status,
      'submitted_at', COALESCE(v_existing_app.submitted_at, v_existing_app.created_at)
    );
  END IF;

  v_workflow_mode := COALESCE(v_job.interview_workflow_mode, 'hr_screening');
  v_screening_status := CASE WHEN v_workflow_mode = 'hr_screening' THEN 'pending_review' ELSE 'not_required' END;
  v_fee := COALESCE(v_job.application_fee_amount, 0);
  v_app_type := COALESCE(v_job.application_type, CASE WHEN v_fee > 0 THEN 'paid' ELSE 'free' END);

  v_cand_category := COALESCE(NULLIF(trim(p_master_profile->>'casteCategory'), ''), v_candidate.caste_category, '');
  IF v_fee > 0 AND COALESCE(v_job.fee_exemption_enabled, false) = true
     AND v_job.fee_exemption_categories IS NOT NULL
     AND jsonb_typeof(v_job.fee_exemption_categories) = 'array'
     AND jsonb_array_length(v_job.fee_exemption_categories) > 0
     AND v_cand_category <> '' THEN
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_job.fee_exemption_categories) AS elem
      WHERE lower(trim(elem)) = lower(trim(v_cand_category))
    ) INTO v_is_cat_exempt;
  END IF;

  IF v_fee > 0 AND NOT v_is_cat_exempt THEN
    v_target_status := 'payment_pending';
  ELSE
    v_target_status := 'submitted';
  END IF;

  v_snapshot := jsonb_build_object(
    'snapshot_version', 1,
    'snapshot_at', clock_timestamp(),
    'user_id', v_user_id,
    'candidate_id', v_candidate.id,
    'master_profile', COALESCE(p_master_profile, '{}'::jsonb),
    'job_specific', COALESCE(p_job_specific, '{}'::jsonb),
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'job_meta', jsonb_build_object(
      'title', v_job.title,
      'department', v_job.department,
      'application_type', v_app_type,
      'fee_amount', v_fee,
      'category_exempted', v_is_cat_exempt,
      'workflow_mode', v_workflow_mode
    )
  );

  v_app_data := COALESCE(p_job_specific, '{}'::jsonb) || jsonb_build_object(
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'submission_snapshot', v_snapshot
  );

  IF v_existing_app.id IS NOT NULL THEN
    UPDATE public.rms_applications
    SET status = v_target_status,
        preferred_district = COALESCE(p_preferred_district, preferred_district),
        preferred_location = COALESCE(NULLIF(p_preferred_taluka, ''), preferred_location),
        application_data = v_app_data,
        application_type_snapshot = v_app_type,
        fee_exempted = v_is_cat_exempt,
        fee_exemption_reason = CASE WHEN v_is_cat_exempt THEN 'Authorized category fee exemption (' || v_cand_category || ')' ELSE fee_exempted_reason END,
        fee_exempted_at = CASE WHEN v_is_cat_exempt THEN now() ELSE fee_exempted_at END,
        workflow_mode_at_submission = v_workflow_mode,
        effective_workflow_mode = v_workflow_mode,
        screening_status = v_screening_status,
        submitted_at = now(),
        last_status_change_at = now(),
        updated_at = now()
    WHERE id = v_existing_app.id
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  ELSE
    INSERT INTO public.rms_applications (
      candidate_id, job_posting_id, status, application_data,
      preferred_district, preferred_location,
      application_type_snapshot, fee_exempted, fee_exemption_reason, fee_exempted_at,
      workflow_mode_at_submission, effective_workflow_mode, screening_status,
      submitted_at, last_status_change_at, created_at, updated_at
    ) VALUES (
      v_candidate.id, p_job_posting_id, v_target_status, v_app_data,
      p_preferred_district, NULLIF(p_preferred_taluka, ''),
      v_app_type, v_is_cat_exempt,
      CASE WHEN v_is_cat_exempt THEN 'Authorized category fee exemption (' || v_cand_category || ')' ELSE NULL END,
      CASE WHEN v_is_cat_exempt THEN now() ELSE NULL END,
      v_workflow_mode, v_workflow_mode, v_screening_status,
      now(), now(), now(), now()
    )
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  END IF;

  IF v_is_cat_exempt THEN
    INSERT INTO public.rms_payments (
      application_id, payment_type, amount, currency, fee_label, gateway,
      status, waived_reason, waived_at, completed_at
    ) VALUES (
      v_new_id, 'application_fee', v_fee, 'INR', 'Application Fee (Category Exempted)', 'manual',
      'waived', 'Authorized category fee exemption (' || v_cand_category || ')', now(), now()
    );
    INSERT INTO public.rms_fee_waiver_audit (
      application_id, candidate_id, job_posting_id, payment_type, original_amount, old_status, new_status, reason
    ) VALUES (
      v_new_id, v_candidate.id, p_job_posting_id, 'application_fee', v_fee, 'not_charged', 'waived',
      'Authorized category fee exemption (' || v_cand_category || ')'
    );
  END IF;

  INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, changed_by, notes)
  VALUES (v_new_id, COALESCE(v_existing_app.status, 'draft'), v_final_status, v_user_id, 'Submitted via atomic portal RPC (' || v_workflow_mode || ', ' || v_app_type || ')');

  -- Enqueue WhatsApp Notifications (`01`, and `02` or `03`)
  v_cand_name := COALESCE(NULLIF(trim(p_master_profile->>'fullName'), ''), v_candidate.full_name, 'Candidate');
  v_cand_mobile := COALESCE(NULLIF(trim(p_master_profile->>'mobile'), ''), v_candidate.mobile);

  IF NULLIF(trim(COALESCE(v_cand_mobile, '')), '') IS NOT NULL THEN
    -- 01: Application Receive (ALL submissions: Free & Paid)
    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
    ) VALUES (
      'rms_applications', v_new_id::text, 'application_received', v_cand_mobile, '01_mode_ab_application_receive',
      jsonb_build_object(
        'candidate_name', v_cand_name,
        'application_number', v_app_number,
        'job_title', COALESCE(v_job.title, 'Recruitment Position'),
        'department', COALESCE(v_job.department, 'MAHA-AGRI'),
        'submission_date', to_char((v_final_submitted_at AT TIME ZONE 'Asia/Kolkata'), 'DD Mon YYYY')
      ),
      now(), 'app_receive_' || v_new_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    -- 02: Mode B Under Review (for free/exempted applications entering HR screening right away)
    IF v_final_status = 'submitted' AND v_workflow_mode = 'hr_screening' THEN
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_applications', v_new_id::text, 'application_under_review', v_cand_mobile, '02_mode_b_application_under_review',
        jsonb_build_object(
          'candidate_name', v_cand_name,
          'job_title', COALESCE(v_job.title, 'Recruitment Position'),
          'application_number', v_app_number
        ),
        now() + interval '2 seconds', 'app_under_review_' || v_new_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    -- 03: Payment Pending Reminder scheduled +24h if fee payment remains unpaid
    IF v_final_status = 'payment_pending' AND v_fee > 0 THEN
      v_payment_deadline_label := CASE
        WHEN COALESCE(v_job.closing_date, v_job.application_close_date) IS NOT NULL
          THEN to_char((COALESCE(v_job.closing_date, v_job.application_close_date) AT TIME ZONE 'Asia/Kolkata'), 'DD Mon YYYY, HH12:MI AM') || ' IST'
        ELSE 'Before Application Closing Date'
      END;

      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_applications', v_new_id::text, 'payment_pending_reminder', v_cand_mobile, '03_mode_ab_payment_pending_reminder',
        jsonb_build_object(
          'candidate_name', v_cand_name,
          'job_title', COALESCE(v_job.title, 'Recruitment Position'),
          'application_number', v_app_number,
          'amount', v_fee,
          'payment_deadline', v_payment_deadline_label
        ),
        now() + interval '24 hours', 'pay_pending_rem_' || v_new_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_submitted', false,
    'application_id', v_new_id,
    'application_number', v_app_number,
    'status', v_final_status,
    'submitted_at', v_final_submitted_at,
    'workflow_mode', v_workflow_mode,
    'fee_exempted', v_is_cat_exempt
  );
END;
$$;

-- ── 3. Update rms_screen_application (Queue 06 Shortlisted & 07 Not Shortlisted) ─
CREATE OR REPLACE FUNCTION public.rms_screen_application(
  p_application_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_new_screening text;
  v_new_status text;
  v_payment_settled boolean := false;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_action NOT IN ('shortlist', 'on_hold', 'reject', 'request_more_info', 'internal_remark') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid screening action.');
  END IF;

  SELECT a.*, cp.user_id AS candidate_user_id, cp.full_name AS candidate_name, cp.mobile AS candidate_mobile,
         jp.title AS job_title,
         COALESCE(a.effective_workflow_mode, jp.interview_workflow_mode, 'hr_screening') AS resolved_mode,
         COALESCE(jp.application_fee_amount, 0) AS job_fee,
         COALESCE(jp.invitation_validity_days, 5) AS validity_days
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF p_action = 'internal_remark' THEN
    IF p_remarks IS NULL OR trim(p_remarks) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Remark text is required.');
    END IF;
    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
    VALUES (p_application_id, v_caller_id, 'HR', 'internal_remark', trim(p_remarks));
    INSERT INTO public.rms_application_notes (application_id, content, created_by)
    VALUES (p_application_id, trim(p_remarks), v_caller_id);
    RETURN jsonb_build_object('success', true, 'action', p_action);
  END IF;

  IF v_app.job_fee > 0 AND NOT COALESCE(v_app.fee_exempted, false) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.rms_payments p
      WHERE p.application_id = p_application_id
        AND p.payment_type = 'application_fee'
        AND p.status IN ('success', 'waived')
    ) INTO v_payment_settled;

    IF NOT v_payment_settled OR v_app.status IN ('payment_pending', 'payment_failed') THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'PAYMENT_REQUIRED',
        'error', 'Payment Gate Blocked: Application processing fee must be verified or officially waived before screening decisions.'
      );
    END IF;
  END IF;

  IF p_action IN ('reject', 'request_more_info', 'on_hold') AND (p_remarks IS NULL OR trim(p_remarks) = '') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Remarks/instructions are required for this screening decision.');
  END IF;

  IF p_action = 'shortlist' THEN
    v_new_screening := 'shortlisted';
    v_new_status := CASE WHEN v_app.status IN ('submitted', 'payment_successful', 'under_review') THEN 'under_review' ELSE v_app.status END;
  ELSIF p_action = 'on_hold' THEN
    v_new_screening := 'on_hold';
    v_new_status := 'under_review';
  ELSIF p_action = 'reject' THEN
    v_new_screening := 'rejected';
    v_new_status := 'rejected';
  ELSE
    v_new_screening := 'more_info_requested';
    v_new_status := 'under_review';
  END IF;

  UPDATE public.rms_applications
  SET screening_status = v_new_screening,
      screened_by = v_caller_id,
      screened_at = now(),
      screening_remarks = COALESCE(NULLIF(trim(p_remarks), ''), screening_remarks),
      more_info_request_note = CASE WHEN p_action = 'request_more_info' THEN trim(p_remarks) ELSE more_info_request_note END,
      status = v_new_status,
      final_selection_status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE final_selection_status END,
      interview_invitation_status = CASE
        WHEN p_action IN ('reject', 'on_hold') AND interview_invitation_status IN ('queued', 'sent') THEN 'revoked'
        ELSE interview_invitation_status
      END,
      last_status_change_at = now(),
      updated_at = now()
  WHERE id = p_application_id;

  IF p_action IN ('reject', 'on_hold') THEN
    UPDATE public.rms_interview_invitations
    SET status = 'revoked',
        revoked_at = now(),
        revoke_reason = CASE WHEN p_action = 'reject' THEN 'Application not shortlisted' ELSE 'Application placed on hold during screening' END,
        updated_at = now()
    WHERE application_id = p_application_id
      AND status IN ('queued', 'delivered', 'sent', 'retry_scheduled');
  END IF;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
  VALUES (p_application_id, v_caller_id, 'HR', p_action, trim(COALESCE(p_remarks, '')));

  IF v_app.candidate_user_id IS NOT NULL THEN
    IF p_action = 'shortlist' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Shortlisted — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Your application (' || COALESCE(v_app.application_number, '') || ') has been shortlisted. Interview slot booking will unlock once your official booking invitation is issued.',
        'success',
        '/candidate/dashboard'
      );
    ELSIF p_action = 'on_hold' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Update (On Hold) — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Your application (' || COALESCE(v_app.application_number, '') || ') is currently on hold pending further evaluation.',
        'info',
        '/candidate/dashboard'
      );
    ELSIF p_action = 'request_more_info' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Additional Information Requested — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Please review and submit requested details for ' || COALESCE(v_app.application_number, '') || ': ' || trim(p_remarks),
        'warning',
        '/candidate/dashboard#more-info'
      );
    ELSIF p_action = 'reject' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Status Update — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Thank you for applying for ' || COALESCE(v_app.job_title, 'this position') || '. Application ' || COALESCE(v_app.application_number, '') || ' was not shortlisted for the interview stage.',
        'error',
        '/candidate/dashboard'
      );
    END IF;
  END IF;

  -- Enqueue WhatsApp Notifications (`06_mode_b_hr_shortlisted` / `07_mode_b_hr_not_shortlisted`)
  -- Strictly restricted to Mode B (`hr_screening`); Mode A never receives HR Screening messages.
  IF v_app.resolved_mode = 'hr_screening' AND NULLIF(trim(COALESCE(v_app.candidate_mobile, '')), '') IS NOT NULL THEN
    IF p_action = 'shortlist' THEN
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_applications', p_application_id::text, 'hr_shortlisted', v_app.candidate_mobile, '06_mode_b_hr_shortlisted',
        jsonb_build_object(
          'candidate_name', COALESCE(v_app.candidate_name, 'Candidate'),
          'job_title', COALESCE(v_app.job_title, 'Recruitment Position'),
          'application_number', COALESCE(v_app.application_number, 'N/A'),
          'booking_deadline', 'Within ' || GREATEST(1, LEAST(30, COALESCE(v_app.validity_days, 5)))::text || ' days of invitation'
        ),
        now(), 'hr_shortlist_' || p_application_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    ELSIF p_action = 'reject' THEN
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_applications', p_application_id::text, 'hr_not_shortlisted', v_app.candidate_mobile, '07_mode_b_hr_not_shortlisted',
        jsonb_build_object(
          'candidate_name', COALESCE(v_app.candidate_name, 'Candidate'),
          'job_title', COALESCE(v_app.job_title, 'Recruitment Position'),
          'application_number', COALESCE(v_app.application_number, 'N/A')
        ),
        now(), 'hr_not_shortlist_' || p_application_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'screening_status', v_new_screening,
    'status', v_new_status
  );
END;
$$;

-- ── 4. Update rms_book_interview_slot (Queue 09 + Restore 24h & 30m Reminders) ─
CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id text,
  p_slot_id uuid,
  p_candidate_mobile text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id          uuid;
  v_is_staff           boolean := false;
  v_is_hr_or_admin     boolean := false;
  v_app_uuid           uuid;
  v_app                record;
  v_existing_booking   record;
  v_slot_job_id        uuid;
  v_slot_status        text;
  v_slot_capacity      integer;
  v_slot_booked        integer;
  v_slot_date          date;
  v_slot_time          time;
  v_slot_mode          text;
  v_slot_location      text;
  v_slot_round         integer;
  v_allocated_intv_id  uuid;
  v_booking_id         uuid;
  v_payment_status     text;
  v_booking_record     record;
  v_slot_record        record;
  v_submitted_ist      date;
  v_job_interview_stat text;
  v_effective_mode     text;
  v_is_reattempt_book  boolean := false;
  v_reattempt_num      integer := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED', 'error', 'Authentication required for interview slot booking.', 'message', 'Authentication required for interview slot booking.');
  END IF;

  v_is_hr_or_admin :=
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_staff := v_is_hr_or_admin OR public.is_staff();

  IF p_application_id IS NULL OR NOT (p_application_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APPLICATION_ID', 'error', 'Valid application UUID is required.', 'message', 'Valid application UUID is required.');
  END IF;
  v_app_uuid := p_application_id::uuid;

  SELECT a.*, cp.user_id AS candidate_user_id, cp.mobile AS candidate_mobile,
         cp.full_name AS candidate_name, cp.candidate_id AS candidate_code,
         COALESCE(jp.title, 'Position') AS job_title,
         COALESCE(jp.application_fee_amount, 0) AS app_fee_amount,
         jp.vacancy_allocations,
         jp.interview_workflow_mode AS job_workflow_mode,
         jp.interview_booking_start_date,
         jp.interview_booking_end_date
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_app_uuid
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'APP_NOT_FOUND', 'error', 'Application not found.', 'message', 'Application not found.');
  END IF;

  IF NOT v_is_staff AND v_app.candidate_user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Forbidden: You can only book interview slots for your own application.', 'message', 'Forbidden: You can only book interview slots for your own application.');
  END IF;

  IF COALESCE((to_jsonb(v_app)->>'is_trashed')::boolean, false) = true OR v_app.status IN ('draft', 'rejected', 'withdrawn', 'expired', 'no_show') OR v_app.screening_status IN ('rejected', 'on_hold') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APP_STATE', 'error', 'Application is not eligible for interview booking.', 'message', 'Application is not eligible for interview booking.');
  END IF;

  v_job_interview_stat := COALESCE(v_app.vacancy_allocations->>'interview_status', 'active');
  IF NOT v_is_hr_or_admin AND v_job_interview_stat IN ('paused', 'on_hold', 'booking_closed', 'cancelled', 'completed') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INTERVIEWS_PAUSED', 'error', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.', 'message', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.');
  END IF;

  IF v_app.app_fee_amount > 0 AND NOT COALESCE(v_app.fee_exempted, false) THEN
    SELECT p.status INTO v_payment_status
    FROM public.rms_payments p
    WHERE p.application_id = v_app_uuid
      AND p.payment_type = 'application_fee'
      AND p.status IN ('success', 'waived')
    ORDER BY p.created_at DESC
    LIMIT 1;

    IF v_payment_status IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_REQUIRED', 'error', 'Application fee payment must be confirmed before scheduling an interview.', 'message', 'Application fee payment must be confirmed before scheduling an interview.');
    END IF;
  END IF;

  SELECT id, attendance_status, no_show_reattempt_approved, COALESCE(reattempt_number, 0) AS reattempt_number, round_number
  INTO v_existing_booking
  FROM public.rms_interview_bookings
  WHERE application_id = v_app_uuid
  ORDER BY booked_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_booking.attendance_status = 'booked' THEN
      RETURN jsonb_build_object('success', false, 'code', 'ALREADY_BOOKED', 'error', 'An active interview slot is already booked for this application. Use Reschedule to change.', 'message', 'An active interview slot is already booked for this application. Use Reschedule to change.');
    ELSIF v_existing_booking.attendance_status = 'absent' AND NOT COALESCE(v_existing_booking.no_show_reattempt_approved, false) THEN
      RETURN jsonb_build_object('success', false, 'code', 'REATTEMPT_APPROVAL_REQUIRED', 'error', 'An approved No-Show reattempt is required before booking a new slot.', 'message', 'An approved No-Show reattempt is required before booking a new slot.');
    ELSIF COALESCE(v_existing_booking.no_show_reattempt_approved, false) THEN
      v_is_reattempt_book := true;
      v_reattempt_num := v_existing_booking.reattempt_number + 1;
    END IF;
  END IF;

  v_effective_mode := COALESCE(v_app.effective_workflow_mode, v_app.job_workflow_mode, 'direct_interview');
  IF v_effective_mode = 'hr_screening' AND NOT v_is_hr_or_admin AND NOT v_is_reattempt_book THEN
    IF v_app.screening_status <> 'shortlisted' THEN
      RETURN jsonb_build_object('success', false, 'code', 'SCREENING_REQUIRED', 'error', 'Your application is awaiting HR screening shortlisting before interview booking.', 'message', 'Your application is awaiting HR screening shortlisting before interview booking.');
    END IF;
    IF v_app.interview_invitation_status NOT IN ('sent', 'accepted_booked') THEN
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_REQUIRED', 'error', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.', 'message', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.');
    END IF;
    IF v_app.interview_invitation_status = 'sent'
       AND v_app.interview_invitation_expires_at IS NOT NULL
       AND now() > v_app.interview_invitation_expires_at THEN
      UPDATE public.rms_applications SET interview_invitation_status = 'expired', updated_at = now() WHERE id = v_app_uuid;
      UPDATE public.rms_interview_invitations SET status = 'expired', updated_at = now() WHERE application_id = v_app_uuid AND status IN ('delivered', 'sent', 'read');
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_EXPIRED', 'error', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.', 'message', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.');
    END IF;
  END IF;

  SELECT id, job_posting_id, status, capacity, booked_count,
         slot_date, slot_time, mode, location_or_link, COALESCE(round_number, 1)
  INTO p_slot_id, v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked,
       v_slot_date, v_slot_time, v_slot_mode, v_slot_location, v_slot_round
  FROM public.rms_interview_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_NOT_FOUND', 'error', 'Interview slot not found.', 'message', 'Interview slot not found.');
  END IF;

  IF v_slot_job_id IS NOT NULL AND v_slot_job_id IS DISTINCT FROM v_app.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_JOB_MISMATCH', 'error', 'Selected slot does not match application job position.', 'message', 'Selected slot does not match application job position.');
  END IF;

  IF v_slot_status NOT IN ('open', 'available') THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_CLOSED', 'error', 'Selected slot is no longer open.', 'message', 'Selected slot is no longer open.');
  END IF;

  IF NOT v_is_hr_or_admin THEN
    IF v_app.interview_booking_start_date IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date < v_app.interview_booking_start_date THEN
      RETURN jsonb_build_object('success', false, 'code', 'BOOKING_NOT_OPEN_YET', 'error', 'Interview slot booking opens on ' || v_app.interview_booking_start_date::text || '.', 'message', 'Interview slot booking opens on ' || v_app.interview_booking_start_date::text || '.');
    END IF;
    IF v_app.interview_booking_end_date IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date > v_app.interview_booking_end_date THEN
      RETURN jsonb_build_object('success', false, 'code', 'BOOKING_WINDOW_CLOSED', 'error', 'Interview slot booking window closed on ' || v_app.interview_booking_end_date::text || '.', 'message', 'Interview slot booking window closed on ' || v_app.interview_booking_end_date::text || '.');
    END IF;

    IF v_app.submitted_at IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'APPLICATION_NOT_SUBMITTED', 'error', 'Application submission timestamp could not be verified.', 'message', 'Application submission timestamp could not be verified.');
    END IF;
    v_submitted_ist := (v_app.submitted_at AT TIME ZONE 'Asia/Kolkata')::date;
    IF v_slot_date <= v_submitted_ist THEN
      RETURN jsonb_build_object('success', false, 'code', 'SAME_DAY_BOOKING_RESTRICTED', 'error', 'Interviews can be booked starting from the next calendar day after application submission (IST).', 'message', 'Interviews can be booked starting from the next calendar day after application submission (IST).');
    END IF;
  END IF;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status = 'booked';

  IF v_slot_booked >= v_slot_capacity THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_FULL', 'error', 'Slot capacity is full. Please choose another slot.', 'message', 'Slot capacity is full. Please choose another slot.');
  END IF;

  v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

  INSERT INTO public.rms_interview_bookings (
    application_id, slot_id, round_number, interviewer_id, google_meet_link,
    attendance_status, is_reattempt, reattempt_number, reattempt_reschedule_count, booked_at
  ) VALUES (
    v_app_uuid, p_slot_id, v_slot_round, v_allocated_intv_id, NULL,
    'booked', v_is_reattempt_book, v_reattempt_num, 0, now()
  )
  ON CONFLICT (application_id, round_number)
  DO UPDATE SET
    slot_id = EXCLUDED.slot_id,
    interviewer_id = EXCLUDED.interviewer_id,
    google_meet_link = NULL,
    attendance_status = 'booked',
    is_reattempt = CASE WHEN v_is_reattempt_book THEN true ELSE public.rms_interview_bookings.is_reattempt END,
    reattempt_number = CASE WHEN v_is_reattempt_book THEN v_reattempt_num ELSE public.rms_interview_bookings.reattempt_number END,
    reattempt_reschedule_count = CASE WHEN v_is_reattempt_book THEN 0 ELSE public.rms_interview_bookings.reattempt_reschedule_count END,
    booked_at = now(),
    updated_at = now()
  RETURNING id INTO v_booking_id;

  IF v_is_reattempt_book THEN
    UPDATE public.rms_no_show_requests
    SET reattempt_booking_id = v_booking_id, updated_at = now()
    WHERE application_id = v_app_uuid AND status = 'approved' AND reattempt_booking_id IS NULL;
  END IF;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status IN ('booked', 'present');

  UPDATE public.rms_interview_slots
  SET booked_count = v_slot_booked,
      status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
  WHERE id = p_slot_id;

  UPDATE public.rms_applications
  SET status = 'interview_scheduled',
      interview_invitation_status = CASE
        WHEN interview_invitation_status IN ('sent', 'queued') THEN 'accepted_booked'
        ELSE interview_invitation_status
      END,
      updated_at = now()
  WHERE id = v_app_uuid;

  UPDATE public.rms_interview_invitations
  SET status = 'accepted_booked', accepted_at = now(), updated_at = now()
  WHERE application_id = v_app_uuid AND status IN ('delivered', 'sent', 'read');

  -- Queue 09: Booking Confirmation (Immediate)
  INSERT INTO public.rms_notification_queue (
    entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
  ) VALUES (
    'rms_interview_bookings', v_app_uuid::text, 'interview_confirmed', v_app.candidate_mobile, '09_mode_ab_interview_slot_booking_confirmation',
    jsonb_build_object(
      'candidate_name', v_app.candidate_name,
      'application_number', v_app.application_number,
      'job_title', v_app.job_title,
      'interview_date', to_char(v_slot_date, 'DD Mon YYYY'),
      'interview_time', to_char(v_slot_time, 'HH12:MI AM') || ' IST'
    ),
    v_booking_id, now(), 'notif_confirm_' || v_booking_id::text || '_' || extract(epoch FROM now())::bigint::text
  ) ON CONFLICT (idempotency_key) DO NOTHING;

  -- Restore 10 (24h reminder) and 11 (30m joining link)
  PERFORM public.rms_enqueue_interview_reminders(
    v_booking_id, v_app_uuid, v_app.candidate_mobile,
    v_app.candidate_name, v_app.application_number, v_app.job_title,
    v_slot_date, v_slot_time, NULL
  );

  SELECT * INTO v_booking_record FROM public.rms_interview_bookings WHERE id = v_booking_id;
  SELECT * INTO v_slot_record FROM public.rms_interview_slots WHERE id = p_slot_id;

  RETURN jsonb_build_object(
    'success', true,
    'application_id', v_app_uuid,
    'booking_id', v_booking_id,
    'slot_id', p_slot_id,
    'round_number', v_slot_round,
    'slot_date', v_slot_date,
    'slot_time', v_slot_time,
    'mode', COALESCE(v_slot_mode, 'online'),
    'is_reattempt', v_is_reattempt_book,
    'google_meet_link', NULL,
    'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
    'booking', CASE WHEN v_is_staff THEN to_jsonb(v_booking_record) ELSE to_jsonb(v_booking_record) - 'interviewer_id' END,
    'slot', CASE WHEN v_is_staff THEN to_jsonb(v_slot_record) ELSE to_jsonb(v_slot_record) - 'interviewer_name' - 'panel_ids' END
  );
END;
$$;

-- ── 5. Update rms_update_booking_meet_link (Strict 10m Pre-Interview Joining Link Window & Zero Duplicates) ─
CREATE OR REPLACE FUNCTION public.rms_update_booking_meet_link(
  p_booking_id uuid,
  p_meet_link  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_link   text;
  v_info         record;
  v_interview_ts timestamptz;
  v_dispatch_at  timestamptz;
  v_join_key     text;
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Admin or HR role required.');
  END IF;

  v_clean_link := NULLIF(trim(COALESCE(p_meet_link, '')), '');
  IF v_clean_link IS NOT NULL AND v_clean_link !~* '^https?://' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid URL format. Meeting link must begin with https:// or http://');
  END IF;

  UPDATE public.rms_interview_bookings
  SET google_meet_link = v_clean_link,
      updated_at = now()
  WHERE id = p_booking_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview booking not found.');
  END IF;

  SELECT b.id AS booking_id, b.slot_id, b.application_id, a.application_number, cp.mobile, cp.full_name,
         jp.title AS job_title, s.slot_date, s.slot_time
  INTO v_info
  FROM public.rms_interview_bookings b
  JOIN public.rms_applications a ON a.id = b.application_id
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  JOIN public.rms_interview_slots s ON s.id = b.slot_id
  WHERE b.id = p_booking_id;

  IF v_clean_link IS NOT NULL AND v_info.mobile IS NOT NULL THEN
    v_interview_ts := (v_info.slot_date::text || ' ' || v_info.slot_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata';
    v_dispatch_at := GREATEST(now(), v_interview_ts - interval '10 minutes');
    v_join_key := 'notif_join_10m_' || p_booking_id::text || '_' || to_char(v_info.slot_date, 'YYYYMMDD') || '_' || to_char(v_info.slot_time, 'HH24MI');

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_info.application_id::text, 'interview_joining_link_scheduled', v_info.mobile, '11_mode_ab_interview_joining_link',
      jsonb_build_object(
        'slot_id', v_info.slot_id,
        'candidate_name', COALESCE(v_info.full_name, 'Candidate'),
        'job_title', COALESCE(v_info.job_title, 'Position'),
        'application_number', COALESCE(v_info.application_number, 'N/A'),
        'interview_date', to_char(v_info.slot_date, 'DD Mon YYYY'),
        'interview_time', to_char(v_info.slot_time, 'HH12:MI AM') || ' IST',
        'meet_link', v_clean_link
      ),
      p_booking_id, v_dispatch_at, v_join_key
    )
    ON CONFLICT (idempotency_key) DO UPDATE
    SET payload = EXCLUDED.payload,
        scheduled_for = EXCLUDED.scheduled_for
    WHERE public.rms_notification_queue.status = 'pending';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'application_id', v_info.application_id,
    'meet_link', v_clean_link,
    'message', 'Google Meet link updated successfully.'
  );
END;
$$;

-- ── 6. Update rms_request_reschedule (Queue 12 + Refresh 24h & 30m Reminders) ─
CREATE OR REPLACE FUNCTION public.rms_request_reschedule(
  p_booking_id uuid,
  p_new_slot_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id          uuid;
  v_is_admin           boolean := false;
  v_booking            record;
  v_application        record;
  v_old_slot           record;
  v_target_slot        record;
  v_current_ts         timestamp without time zone;
  v_old_slot_ts        timestamp without time zone;
  v_target_slot_ts     timestamp without time zone;
  v_remaining_hours    numeric;
  v_is_eligible_swap   boolean := false;
  v_reschedule_cnt     integer;
  v_reattempt_res_cnt  integer;
  v_request_id         uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  v_is_admin := (public.is_admin() OR public.is_hr_or_admin()) AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);

  SELECT id, application_id, slot_id, attendance_status, reschedule_count,
         reattempt_reschedule_count, is_reattempt, no_show_recorded_at
  INTO v_booking
  FROM public.rms_interview_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview booking not found.');
  END IF;

  IF v_booking.attendance_status <> 'booked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active booked interviews can be rescheduled.');
  END IF;

  SELECT a.id, a.application_number, a.candidate_id, a.job_posting_id, cp.user_id, cp.mobile, cp.full_name, jp.title AS job_title
  INTO v_application
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_booking.application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application record not found.');
  END IF;

  IF NOT v_is_admin AND v_application.user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this interview booking.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.rms_reschedule_requests
    WHERE application_id = v_booking.application_id
      AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A reschedule request is already pending Admin review.');
  END IF;

  SELECT id, slot_date, slot_time INTO v_old_slot
  FROM public.rms_interview_slots WHERE id = v_booking.slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Current confirmed interview slot not found.');
  END IF;

  v_current_ts := (now() AT TIME ZONE 'Asia/Kolkata');
  v_old_slot_ts := (v_old_slot.slot_date + v_old_slot.slot_time);
  v_remaining_hours := EXTRACT(EPOCH FROM (v_old_slot_ts - v_current_ts)) / 3600.0;

  v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0);
  v_reattempt_res_cnt := COALESCE(v_booking.reattempt_reschedule_count, 0);

  IF COALESCE(v_booking.is_reattempt, false) THEN
    v_is_eligible_swap := (v_reattempt_res_cnt < 1) AND (v_remaining_hours >= 24.0);
  ELSE
    v_is_eligible_swap := (v_reschedule_cnt < 2) AND (v_remaining_hours >= 24.0);
  END IF;

  SELECT id, job_posting_id, capacity, booked_count, status, slot_date, slot_time
  INTO v_target_slot
  FROM public.rms_interview_slots
  WHERE id = p_new_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested interview slot not found.');
  END IF;

  IF p_new_slot_id = v_booking.slot_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is already your current interview slot.');
  END IF;

  v_target_slot_ts := (v_target_slot.slot_date + v_target_slot.slot_time);
  IF v_target_slot_ts <= v_current_ts THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot reschedule to a past interview slot.');
  END IF;

  IF v_target_slot.job_posting_id IS NOT NULL AND v_target_slot.job_posting_id != v_application.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Selected slot does not match your applied position.');
  END IF;

  IF v_target_slot.status NOT IN ('open', 'available') OR v_target_slot.booked_count >= v_target_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is full or unavailable.');
  END IF;

  IF v_is_eligible_swap THEN
    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_booking.slot_id;

    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = p_new_slot_id;

    UPDATE public.rms_interview_bookings
    SET slot_id = p_new_slot_id,
        reschedule_count = CASE WHEN COALESCE(is_reattempt, false) THEN reschedule_count ELSE v_reschedule_cnt + 1 END,
        reattempt_reschedule_count = CASE WHEN COALESCE(is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE reattempt_reschedule_count END,
        google_meet_link = NULL,
        attendance_status = 'booked',
        booked_at = now(),
        updated_at = now()
    WHERE id = v_booking.id;

    INSERT INTO public.rms_reschedule_requests (
      application_id, current_booking_id, requested_slot_id, reason, reschedule_number,
      status, admin_remarks, reviewed_by, reviewed_at
    ) VALUES (
      v_booking.application_id, v_booking.id, p_new_slot_id,
      COALESCE(NULLIF(trim(p_reason), ''), 'Candidate Self-Service Reschedule'),
      CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'approved', 'Candidate Self-Service Reschedule', v_caller_id, now()
    )
    RETURNING id INTO v_request_id;

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_booking.application_id::text, 'interview_rescheduled_confirmed', v_application.mobile, '12_mode_ab_interview_rescheduled_confirmation',
      jsonb_build_object(
        'candidate_name', v_application.full_name,
        'job_title', v_application.job_title,
        'application_number', v_application.application_number,
        'new_date', to_char(v_target_slot.slot_date, 'DD Mon YYYY'),
        'new_time', to_char(v_target_slot.slot_time, 'HH12:MI AM') || ' IST'
      ),
      v_booking.id, now(), 'resched_self_' || v_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    PERFORM public.rms_enqueue_interview_reminders(
      v_booking.id, v_booking.application_id, v_application.mobile,
      v_application.full_name, v_application.application_number, v_application.job_title,
      v_target_slot.slot_date, v_target_slot.slot_time, NULL
    );

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', true,
      'requires_approval', false,
      'status', 'approved',
      'application_id', v_booking.application_id,
      'reschedule_count', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reschedule_cnt ELSE v_reschedule_cnt + 1 END,
      'reattempt_reschedule_count', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reattempt_res_cnt END,
      'booking_id', v_booking.id,
      'new_slot_id', p_new_slot_id,
      'request_id', v_request_id,
      'message', 'Interview slot successfully rescheduled.'
    );
  ELSE
    IF p_reason IS NULL OR trim(p_reason) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'A mandatory reason is required when Admin approval is needed (within 24 hours or 3rd+ reschedule).');
    END IF;

    INSERT INTO public.rms_reschedule_requests (
      application_id, current_booking_id, requested_slot_id, reason, reschedule_number, status
    ) VALUES (
      v_booking.application_id, v_booking.id, p_new_slot_id, trim(p_reason),
      CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'pending'
    )
    RETURNING id INTO v_request_id;

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', false,
      'requires_approval', true,
      'status', 'pending',
      'is_exceptional', (NOT COALESCE(v_booking.is_reattempt, false) AND v_reschedule_cnt >= 2),
      'reschedule_number', CASE WHEN COALESCE(v_booking.is_reattempt, false) THEN v_reattempt_res_cnt + 1 ELSE v_reschedule_cnt + 1 END,
      'request_id', v_request_id,
      'message', CASE
        WHEN COALESCE(v_booking.is_reattempt, false) THEN 'Reattempt reschedule allowance used. Request submitted for Admin approval while existing booking remains active.'
        WHEN v_reschedule_cnt >= 2 THEN '3rd+ reschedule attempt requires Admin approval. Original booking remains active.'
        ELSE 'Reschedule within 24 hours requires Admin approval. Original booking remains active.'
      END
    );
  END IF;
END;
$$;

-- ── 7. Update rms_review_reschedule_request (Queue 12 + Refresh Reminders + Return application_id) ─
CREATE OR REPLACE FUNCTION public.rms_review_reschedule_request(
  p_request_id uuid,
  p_action text,
  p_admin_remarks text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id           uuid;
  v_req_status          text;
  v_current_booking_id  uuid;
  v_requested_slot_id   uuid;
  v_old_slot_id         uuid;
  v_app_id              uuid;
  v_app_number          text;
  v_reschedule_cnt      int;
  v_reattempt_res_cnt   int;
  v_is_reattempt        boolean := false;
  v_cand_mobile         text;
  v_cand_name           text;
  v_job_title           text;
  v_new_date            date;
  v_new_time            time;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated Super Admin, Admin, or HR role required.');
  END IF;

  SELECT status, application_id, current_booking_id, requested_slot_id
  INTO v_req_status, v_app_id, v_current_booking_id, v_requested_slot_id
  FROM public.rms_reschedule_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reschedule request not found.');
  END IF;

  IF v_req_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request has already been reviewed.');
  END IF;

  IF p_action = 'approved' THEN
    SELECT slot_id, reschedule_count, COALESCE(reattempt_reschedule_count, 0), COALESCE(is_reattempt, false)
    INTO v_old_slot_id, v_reschedule_cnt, v_reattempt_res_cnt, v_is_reattempt
    FROM public.rms_interview_bookings
    WHERE id = v_current_booking_id
    FOR UPDATE;

    IF v_reschedule_cnt >= 2 AND NOT v_is_reattempt THEN
      IF p_admin_remarks IS NULL OR trim(p_admin_remarks) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', '3rd+ reschedule approval requires non-empty Admin justification remarks.');
      END IF;
    END IF;

    PERFORM 1 FROM public.rms_interview_slots WHERE id = v_old_slot_id FOR UPDATE;
    PERFORM 1 FROM public.rms_interview_slots WHERE id = v_requested_slot_id FOR UPDATE;

    IF NOT EXISTS (
      SELECT 1 FROM public.rms_interview_slots
      WHERE id = v_requested_slot_id
        AND status IN ('open', 'available')
        AND booked_count < capacity
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Requested slot is no longer available. Candidate must request another slot.');
    END IF;

    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_old_slot_id;

    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = v_requested_slot_id;

    UPDATE public.rms_interview_bookings
    SET slot_id = v_requested_slot_id,
        reschedule_count = CASE WHEN v_is_reattempt THEN reschedule_count ELSE v_reschedule_cnt + 1 END,
        reattempt_reschedule_count = CASE WHEN v_is_reattempt THEN v_reattempt_res_cnt + 1 ELSE reattempt_reschedule_count END,
        google_meet_link = NULL,
        attendance_status = 'booked',
        booked_at = now(),
        updated_at = now()
    WHERE id = v_current_booking_id;

    UPDATE public.rms_reschedule_requests
    SET status = 'approved',
        admin_remarks = COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Approved by Admin'),
        reviewed_by = v_caller_id,
        reviewed_at = now()
    WHERE id = p_request_id;

    SELECT a.application_number, cp.mobile, cp.full_name, jp.title, s.slot_date, s.slot_time
    INTO v_app_number, v_cand_mobile, v_cand_name, v_job_title, v_new_date, v_new_time
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
    JOIN public.rms_interview_slots s ON s.id = v_requested_slot_id
    WHERE a.id = v_app_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (v_app_id, v_caller_id, 'Admin', 'reschedule_approved', COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Approved'), jsonb_build_object('request_id', p_request_id, 'new_slot_id', v_requested_slot_id));

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, idempotency_key
    ) VALUES (
      'rms_interview_bookings', v_app_id::text, 'interview_rescheduled_approved', v_cand_mobile, '12_mode_ab_interview_rescheduled_confirmation',
      jsonb_build_object(
        'candidate_name', v_cand_name,
        'job_title', v_job_title,
        'application_number', COALESCE(v_app_number, 'N/A'),
        'new_date', to_char(v_new_date, 'DD Mon YYYY'),
        'new_time', to_char(v_new_time, 'HH12:MI AM') || ' IST'
      ),
      v_current_booking_id, 'reschedule_decision_' || p_request_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    PERFORM public.rms_enqueue_interview_reminders(
      v_current_booking_id, v_app_id, v_cand_mobile,
      v_cand_name, COALESCE(v_app_number, 'N/A'), v_job_title,
      v_new_date, v_new_time, NULL
    );

    RETURN jsonb_build_object('success', true, 'application_id', v_app_id, 'message', 'Reschedule request approved. Slot atomically reassigned.');
  ELSE
    UPDATE public.rms_reschedule_requests
    SET status = 'rejected',
        admin_remarks = COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Rejected by Admin'),
        reviewed_by = v_caller_id,
        reviewed_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (v_app_id, v_caller_id, 'Admin', 'reschedule_rejected', COALESCE(NULLIF(trim(p_admin_remarks), ''), 'Rejected'), jsonb_build_object('request_id', p_request_id));

    RETURN jsonb_build_object('success', true, 'application_id', v_app_id, 'message', 'Reschedule request rejected. Original booking remains active.');
  END IF;
END;
$$;

-- ── 8. Update rms_admin_reassign_slot (Queue 12 + Refresh Reminders + Return application_id) ─
CREATE OR REPLACE FUNCTION public.rms_admin_reassign_slot(
  p_booking_id uuid,
  p_new_slot_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_booking record;
  v_new_slot record;
  v_app record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reason is required when reassigning a booking.');
  END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Booking not found.'); END IF;

  SELECT * INTO v_new_slot FROM public.rms_interview_slots WHERE id = p_new_slot_id FOR UPDATE;
  IF NOT FOUND OR v_new_slot.status NOT IN ('open', 'available') OR v_new_slot.booked_count >= v_new_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target slot is not available.');
  END IF;

  UPDATE public.rms_interview_slots
  SET booked_count = GREATEST(0, booked_count - 1),
      status = CASE WHEN status = 'full' THEN 'open' ELSE status END
  WHERE id = v_booking.slot_id;

  UPDATE public.rms_interview_slots
  SET booked_count = booked_count + 1,
      status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
  WHERE id = p_new_slot_id;

  UPDATE public.rms_interview_bookings
  SET slot_id = p_new_slot_id,
      google_meet_link = NULL,
      attendance_status = 'booked',
      booked_at = now(),
      updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.rms_reschedule_requests (
    application_id, current_booking_id, requested_slot_id, reason, reschedule_number, status, admin_remarks, reviewed_by, reviewed_at
  ) VALUES (
    v_booking.application_id, p_booking_id, p_new_slot_id, trim(p_reason), COALESCE(v_booking.reschedule_count, 0), 'approved', 'Admin Direct Slot Reassignment: ' || trim(p_reason), v_caller_id, now()
  );

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (v_booking.application_id, v_caller_id, 'Admin', 'reschedule_admin_reassigned', trim(p_reason), jsonb_build_object('old_slot_id', v_booking.slot_id, 'new_slot_id', p_new_slot_id));

  SELECT a.application_number, cp.mobile, cp.full_name, jp.title AS job_title
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_booking.application_id;

  INSERT INTO public.rms_notification_queue (
    entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, idempotency_key
  ) VALUES (
    'rms_interview_bookings', v_booking.application_id::text, 'interview_rescheduled_approved', v_app.mobile, '12_mode_ab_interview_rescheduled_confirmation',
    jsonb_build_object(
      'candidate_name', v_app.full_name,
      'job_title', v_app.job_title,
      'application_number', COALESCE(v_app.application_number, 'N/A'),
      'new_date', to_char(v_new_slot.slot_date, 'DD Mon YYYY'),
      'new_time', to_char(v_new_slot.slot_time, 'HH12:MI AM') || ' IST'
    ),
    p_booking_id, 'admin_reassign_' || p_booking_id::text || '_' || extract(epoch FROM now())::bigint::text
  ) ON CONFLICT (idempotency_key) DO NOTHING;

  PERFORM public.rms_enqueue_interview_reminders(
    p_booking_id, v_booking.application_id, v_app.mobile,
    v_app.full_name, COALESCE(v_app.application_number, 'N/A'), v_app.job_title,
    v_new_slot.slot_date, v_new_slot.slot_time, NULL
  );

  RETURN jsonb_build_object('success', true, 'application_id', v_booking.application_id, 'message', 'Booking reassigned cleanly without charging candidate reschedule count.');
END;
$$;

-- ── 9. Update rms_review_no_show_request (Queue 13 Reattempt Approved + Return application_id) ─
CREATE OR REPLACE FUNCTION public.rms_review_no_show_request(
  p_request_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text,
  p_emergency_exception boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_req record;
  v_booking record;
  v_app record;
  v_is_super boolean := false;
  v_is_hr_admin boolean := false;
  v_ns_num integer := 1;
BEGIN
  v_caller_id := auth.uid();
  v_is_super := public.is_super_admin() AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_hr_admin := (public.is_admin() OR public.is_hr_or_admin()) AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);

  IF NOT v_is_hr_admin AND current_user <> 'postgres' AND session_user <> 'postgres' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  SELECT * INTO v_req FROM public.rms_no_show_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'No-show request not found.'); END IF;

  SELECT * INTO v_booking FROM public.rms_interview_bookings WHERE id = v_req.booking_id FOR UPDATE;
  v_ns_num := GREATEST(COALESCE(v_req.no_show_number, 1), COALESCE(v_booking.no_show_count, 1));

  IF p_action = 'approve' AND (v_ns_num >= 2 OR COALESCE(p_emergency_exception, false) = true) THEN
    IF NOT v_is_super THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'SUPER_ADMIN_REQUIRED',
        'error', '2nd No-Show or Emergency Exception approval is restricted exclusively to Super Admin.'
      );
    END IF;
    IF p_remarks IS NULL OR trim(p_remarks) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Detailed Super Admin emergency justification remarks are mandatory.');
    END IF;
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.rms_no_show_requests
    SET status = 'approved',
        emergency_exception = COALESCE(p_emergency_exception, v_ns_num >= 2),
        emergency_reason = CASE WHEN v_ns_num >= 2 OR p_emergency_exception THEN trim(p_remarks) ELSE emergency_reason END,
        reviewed_by = v_caller_id,
        reviewed_at = now(),
        review_notes = COALESCE(NULLIF(trim(p_remarks), ''), 'Reattempt approved'),
        updated_at = now()
    WHERE id = p_request_id;

    UPDATE public.rms_interview_bookings
    SET no_show_reattempt_approved = true,
        no_show_approved_by = v_caller_id,
        no_show_approved_at = now(),
        attendance_status = 'rescheduled',
        updated_at = now()
    WHERE id = v_req.booking_id;

    UPDATE public.rms_applications
    SET status = 'interview_slot_pending',
        updated_at = now()
    WHERE id = v_req.application_id;

    UPDATE public.rms_notification_queue
    SET status = 'cancelled',
        last_error = 'No-show reattempt approved; prior slot reminders cancelled',
        processed_at = now()
    WHERE (booking_id = v_req.booking_id OR entity_id = v_req.application_id::text)
      AND status = 'pending'
      AND (
        event_key LIKE 'interview_reminder%'
        OR event_key LIKE 'interview_joining_link%'
        OR template_key IN ('10_mode_ab_interview_reminder_24_hours', '11_mode_ab_interview_joining_link')
      );

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_req.application_id, v_caller_id, CASE WHEN v_is_super THEN 'Super Admin' ELSE 'HR/Admin' END,
      CASE WHEN v_ns_num >= 2 OR p_emergency_exception THEN 'emergency_exception' ELSE 'reattempt_approved' END,
      COALESCE(NULLIF(trim(p_remarks), ''), 'Reattempt approved'),
      jsonb_build_object('request_id', p_request_id, 'no_show_number', v_ns_num)
    );

    SELECT a.application_number, cp.mobile, cp.full_name, jp.title AS job_title
    INTO v_app
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
    WHERE a.id = v_req.application_id;

    IF NULLIF(trim(COALESCE(v_app.mobile, '')), '') IS NOT NULL THEN
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, booking_id, scheduled_for, idempotency_key
      ) VALUES (
        'rms_no_show_requests', v_req.application_id::text, 'interview_reattempt_approved', v_app.mobile, '13_mode_ab_interview_reattempt_approved',
        jsonb_build_object(
          'candidate_name', COALESCE(v_app.full_name, 'Candidate'),
          'job_title', COALESCE(v_app.job_title, 'Recruitment Position'),
          'application_number', COALESCE(v_app.application_number, 'N/A'),
          'booking_deadline', COALESCE(to_char(v_req.expiry_date, 'DD Mon YYYY'), 'Within 7 days')
        ),
        v_req.booking_id, now(), 'reattempt_approved_' || p_request_id::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'approved',
      'application_id', v_req.application_id,
      'no_show_number', v_ns_num,
      'emergency_exception', (v_ns_num >= 2 OR COALESCE(p_emergency_exception, false)),
      'message', 'Reattempt approved. Candidate can now select one available LIVE interview slot.'
    );
  ELSIF p_action = 'reject' THEN
    UPDATE public.rms_no_show_requests
    SET status = 'rejected',
        reviewed_by = v_caller_id,
        reviewed_at = now(),
        review_notes = COALESCE(NULLIF(trim(p_remarks), ''), 'Appeal rejected by Committee'),
        updated_at = now()
    WHERE id = p_request_id;

    UPDATE public.rms_applications
    SET status = 'rejected',
        updated_at = now()
    WHERE id = v_req.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_req.application_id, v_caller_id, 'HR/Admin', 'reattempt_rejected',
      COALESCE(NULLIF(trim(p_remarks), ''), 'Appeal rejected'),
      jsonb_build_object('request_id', p_request_id, 'no_show_number', v_ns_num)
    );

    RETURN jsonb_build_object(
      'success', true,
      'status', 'rejected',
      'application_id', v_req.application_id,
      'message', 'Candidate reattempt appeal rejected.'
    );
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Invalid action. Must be approve or reject.');
  END IF;
END;
$$;

-- ── 10. Update rms_record_final_selection (Queue 14 Selected & 15 Not Selected) ─
CREATE OR REPLACE FUNCTION public.rms_record_final_selection(
  p_application_id uuid,
  p_decision text,
  p_remarks text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_normalized_decision text;
  v_app_status          text;
  v_template_key        text;
  v_cand_mobile         text;
  v_cand_name           text;
  v_job_title           text;
  v_department          text;
  v_app_number          text;
BEGIN
  IF NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Unauthorized. Super Admin, Admin, or HR role required for final selection.'
    );
  END IF;

  IF p_decision = 'wait_list' OR p_decision = 'waitlisted' THEN
    v_normalized_decision := 'wait_list';
    v_app_status          := 'wait_list';
    v_template_key        := 'result_wait_list';
  ELSIF p_decision = 'selected' THEN
    v_normalized_decision := 'selected';
    v_app_status          := 'selected';
    v_template_key        := '14_mode_ab_final_selection_confirmation';
  ELSIF p_decision = 'rejected' THEN
    v_normalized_decision := 'rejected';
    v_app_status          := 'rejected';
    v_template_key        := '15_mode_ab_final_not_selected_notification';
  ELSIF p_decision = 'on_hold' THEN
    v_normalized_decision := 'on_hold';
    v_app_status          := 'under_review';
    v_template_key        := NULL;
  ELSIF p_decision = 'further_evaluation' THEN
    v_normalized_decision := 'further_evaluation';
    v_app_status          := 'interview_completed';
    v_template_key        := NULL;
  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid selection decision. Must be selected, rejected, wait_list (or waitlisted), on_hold, or further_evaluation.'
    );
  END IF;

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

  IF v_template_key IS NOT NULL THEN
    SELECT cp.mobile, cp.full_name, jp.title, COALESCE(jp.department, 'MAHA-AGRI'), a.application_number
    INTO v_cand_mobile, v_cand_name, v_job_title, v_department, v_app_number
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
        'candidate_name', COALESCE(v_cand_name, 'Candidate'),
        'job_title', COALESCE(v_job_title, 'Recruitment Position'),
        'department', COALESCE(v_department, 'MAHA-AGRI'),
        'application_number', COALESCE(v_app_number, 'N/A'),
        'decision', v_normalized_decision,
        'remarks', p_remarks
      ),
      'selection_decision_' || p_application_id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'decision', v_normalized_decision,
    'status', v_app_status,
    'message', 'Final selection decision recorded successfully.'
  );
END;
$function$;

-- ── 11. Update rms_process_notification_batch to emit entity_id & booking_id ───
CREATE OR REPLACE FUNCTION public.rms_process_notification_batch(
  p_batch_size int DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item record;
  v_processed_cnt int := 0;
  v_skipped_cnt   int := 0;
  v_booking_status text;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_user NOT IN ('postgres', 'service_role')
     AND current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'
     AND NOT public.is_staff() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized.');
  END IF;

  FOR v_item IN
    SELECT q.*
    FROM public.rms_notification_queue q
    WHERE q.status = 'pending'
      AND q.scheduled_for <= now()
    ORDER BY q.scheduled_for ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_item.booking_id IS NOT NULL THEN
      SELECT attendance_status INTO v_booking_status
      FROM public.rms_interview_bookings WHERE id = v_item.booking_id;

      IF v_booking_status IS NULL OR v_booking_status <> 'booked' THEN
        UPDATE public.rms_notification_queue
        SET status = 'cancelled',
            last_error = 'Booking changed or no longer confirmed (' || COALESCE(v_booking_status, 'deleted') || ')',
            processed_at = now()
        WHERE id = v_item.id;

        v_skipped_cnt := v_skipped_cnt + 1;
        CONTINUE;
      END IF;
    END IF;

    UPDATE public.rms_notification_queue
    SET status = 'processing',
        attempts = attempts + 1
    WHERE id = v_item.id;

    v_results := v_results || jsonb_build_object(
      'queue_id', v_item.id,
      'entity_id', v_item.entity_id,
      'booking_id', v_item.booking_id,
      'event_key', v_item.event_key,
      'recipient_mobile', v_item.recipient_mobile,
      'template_key', v_item.template_key,
      'payload', v_item.payload
    );

    v_processed_cnt := v_processed_cnt + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'claimed_count', v_processed_cnt,
    'skipped_count', v_skipped_cnt,
    'items', v_results
  );
END;
$$;

-- ── 12. Least-Privilege Function Execution Hardening (Revoke PUBLIC / anon) ─
REVOKE ALL ON FUNCTION public.rms_submit_application(uuid, text, text, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_application(uuid, text, text, jsonb, jsonb, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_screen_application(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_screen_application(uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_update_booking_meet_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_update_booking_meet_link(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_review_reschedule_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_review_reschedule_request(uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_admin_reassign_slot(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_admin_reassign_slot(uuid, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_review_no_show_request(uuid, text, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_record_final_selection(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_record_final_selection(uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rms_process_notification_batch(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_process_notification_batch(int) TO authenticated, service_role;

COMMIT;
