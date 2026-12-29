-- ============================================================================
-- Migration: 20261211010000_fix_postgrest_service_role_and_wml_grants.sql
-- Purpose:
--   1. Restore missing service_role table privileges on public.whatsapp_message_logs
--      so the WhatsApp Edge Function can record cooldown locks & delivery logs.
--   2. Fix PostgREST service_role guard in rms_confirm_interview_invitation_delivery
--      and rms_process_invitation_automation by checking current_user in addition
--      to session_user (PostgREST connects as session_user='authenticator' and
--      switches role via SET LOCAL ROLE service_role).
--   No existing behavior, business rules, or non-WhatsApp tables modified.
-- ============================================================================

BEGIN;

-- ── 1. Ensure service_role has required DML privileges on whatsapp_message_logs ─
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_message_logs TO service_role;

-- ── 2. Fix PostgREST guard on rms_confirm_interview_invitation_delivery ───────
CREATE OR REPLACE FUNCTION public.rms_confirm_interview_invitation_delivery(
  p_invitation_id uuid,
  p_whatsapp_message_id text DEFAULT NULL::text,
  p_delivered boolean DEFAULT true,
  p_error text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv record;
  v_validity_days integer := 5;
  v_expires timestamptz;
  v_app_info record;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_user NOT IN ('postgres', 'service_role')
     AND COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role')
     ) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Trusted server delivery context required.');
  END IF;

  SELECT * INTO v_inv FROM public.rms_interview_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation not found.');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked and cannot be confirmed.');
  END IF;

  IF p_delivered AND v_inv.status IN ('delivered', 'read', 'accepted_booked') THEN
    RETURN jsonb_build_object('success', true, 'status', v_inv.status, 'expires_at', v_inv.expires_at, 'idempotent', true);
  END IF;

  SELECT a.application_number, cp.user_id AS candidate_user_id, jp.title AS job_title,
         COALESCE(jp.invitation_validity_days, 5) AS validity_days
  INTO v_app_info
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_inv.application_id;

  v_validity_days := GREATEST(1, LEAST(30, COALESCE(v_app_info.validity_days, 5)));

  IF p_delivered THEN
    v_expires := now() + (v_validity_days * interval '1 day');
    UPDATE public.rms_interview_invitations
    SET status = 'delivered',
        whatsapp_message_id = COALESCE(NULLIF(trim(p_whatsapp_message_id), ''), whatsapp_message_id),
        delivered_at = now(),
        expires_at = v_expires,
        updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'sent',
        interview_invitation_delivered_at = now(),
        interview_invitation_expires_at = v_expires,
        status = CASE WHEN status IN ('submitted', 'payment_successful', 'under_review') THEN 'interview_slot_pending' ELSE status END,
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_delivered',
      'WhatsApp interview slot booking invitation sent; ' || v_validity_days || '-day window active.',
      jsonb_build_object('invitation_id', p_invitation_id, 'expires_at', v_expires, 'validity_days', v_validity_days, 'whatsapp_message_id', p_whatsapp_message_id)
    );

    IF v_app_info.candidate_user_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app_info.candidate_user_id,
        'Interview Slot Booking Invitation — ' || COALESCE(v_app_info.job_title, 'MAHA-AGRI Position'),
        'You are invited to book your interview slot for application ' || COALESCE(v_app_info.application_number, '') || '. Window valid for ' || v_validity_days || ' days.',
        'success',
        '/candidate/interviews'
      );
    END IF;

    RETURN jsonb_build_object('success', true, 'status', 'delivered', 'expires_at', v_expires, 'validity_days', v_validity_days);
  ELSE
    UPDATE public.rms_interview_invitations
    SET status = CASE WHEN retry_count < 3 THEN 'retry_scheduled' ELSE 'failed' END,
        retry_count = retry_count + 1,
        next_retry_at = CASE WHEN retry_count < 3 THEN now() + ((retry_count + 1) * interval '15 minutes') ELSE NULL END,
        delivery_error = p_error,
        updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'not_sent',
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_failed',
      COALESCE(p_error, 'WhatsApp delivery failed.'),
      jsonb_build_object('invitation_id', p_invitation_id)
    );

    RETURN jsonb_build_object('success', false, 'status', 'failed', 'error', COALESCE(p_error, 'Delivery failed'));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) TO service_role;

-- ── 3. Fix PostgREST guard on rms_process_invitation_automation ────────────────
CREATE OR REPLACE FUNCTION public.rms_process_invitation_automation(
  p_reminder_hours_before integer DEFAULT 24,
  p_batch_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expired_count integer := 0;
  v_reminded_count integer := 0;
  v_resent_count integer := 0;
  v_escalated_count integer := 0;
  v_inv record;
  v_has_booking boolean;
  v_q record;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_user NOT IN ('postgres', 'service_role')
     AND COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role')
     ) IS DISTINCT FROM 'service_role'
     AND NOT (public.is_admin() OR public.is_hr_or_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized.');
  END IF;

  -- 1. Approaching-expiry reminders (still valid & unbooked, within p_reminder_hours_before of expiry)
  FOR v_inv IN
    SELECT i.*, a.application_number, a.status AS app_status, a.screening_status,
           a.effective_workflow_mode, cp.mobile, cp.full_name, jp.title AS job_title
    FROM public.rms_interview_invitations i
    JOIN public.rms_applications a ON a.id = i.application_id
    JOIN public.rms_candidate_profiles cp ON cp.id = i.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = i.job_posting_id
    WHERE i.status IN ('delivered', 'sent', 'read')
      AND i.expires_at IS NOT NULL
      AND i.expires_at > now()
      AND i.expires_at <= now() + (p_reminder_hours_before * interval '1 hour')
      AND i.reminder_sent_at IS NULL
      AND COALESCE((to_jsonb(jp)->>'is_trashed')::boolean, false) = false
      AND jp.status = 'published'
    LIMIT p_batch_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.rms_interview_bookings b
      WHERE b.application_id = v_inv.application_id
        AND b.attendance_status IN ('booked', 'present', 'completed')
    ) INTO v_has_booking;

    -- Revalidate candidate eligibility before queuing reminder
    IF v_has_booking OR v_inv.app_status IN ('rejected', 'withdrawn', 'expired', 'interview_scheduled', 'interview_completed', 'selected', 'completed')
       OR v_inv.screening_status IN ('rejected', 'on_hold') THEN
      UPDATE public.rms_interview_invitations
      SET status = CASE WHEN v_has_booking THEN 'accepted_booked' ELSE 'revoked' END,
          updated_at = now()
      WHERE id = v_inv.id;
      CONTINUE;
    END IF;

    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
    ) VALUES (
      'rms_interview_invitations', v_inv.id::text, 'interview_invitation_expiring_reminder', v_inv.mobile, 'interview_invitation',
      jsonb_build_object(
        'candidate_name', v_inv.full_name,
        'job_title', v_inv.job_title,
        'application_number', v_inv.application_number,
        'expires_at', v_inv.expires_at,
        'reminder', true
      ),
      now(),
      'inv_reminder_' || v_inv.id::text
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    UPDATE public.rms_interview_invitations
    SET reminder_sent_at = now(), updated_at = now()
    WHERE id = v_inv.id;

    v_reminded_count := v_reminded_count + 1;
  END LOOP;

  -- 2. Reached expiry: mark expired; auto-queue controlled re-send if resend_count < max_resends & candidate still eligible
  FOR v_inv IN
    SELECT i.*, a.application_number, a.status AS app_status, a.screening_status,
           cp.mobile, cp.full_name, jp.title AS job_title, COALESCE(jp.invitation_validity_days, 5) AS validity_days
    FROM public.rms_interview_invitations i
    JOIN public.rms_applications a ON a.id = i.application_id
    JOIN public.rms_candidate_profiles cp ON cp.id = i.candidate_id
    JOIN public.rms_job_postings jp ON jp.id = i.job_posting_id
    WHERE i.status IN ('delivered', 'sent', 'read')
      AND i.expires_at IS NOT NULL
      AND i.expires_at <= now()
    LIMIT p_batch_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.rms_interview_bookings b
      WHERE b.application_id = v_inv.application_id
        AND b.attendance_status IN ('booked', 'present', 'completed')
    ) INTO v_has_booking;

    IF v_has_booking THEN
      UPDATE public.rms_interview_invitations SET status = 'accepted_booked', accepted_at = now(), updated_at = now() WHERE id = v_inv.id;
      CONTINUE;
    END IF;

    IF v_inv.resend_count < v_inv.max_resends
       AND v_inv.app_status NOT IN ('rejected', 'withdrawn', 'expired', 'draft', 'interview_scheduled', 'interview_completed', 'selected', 'completed')
       AND v_inv.screening_status = 'shortlisted' THEN
      -- Automatic controlled re-send
      INSERT INTO public.rms_notification_queue (
        entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
      ) VALUES (
        'rms_interview_invitations', v_inv.id::text, 'interview_invitation_auto_resend', v_inv.mobile, 'interview_invitation',
        jsonb_build_object(
          'candidate_name', v_inv.full_name,
          'job_title', v_inv.job_title,
          'application_number', v_inv.application_number,
          'resend_number', v_inv.resend_count + 1,
          'expires_at', now() + (v_inv.validity_days * interval '1 day')
        ),
        now(),
        'inv_resend_' || v_inv.id::text || '_' || (v_inv.resend_count + 1)::text
      ) ON CONFLICT (idempotency_key) DO NOTHING;

      UPDATE public.rms_interview_invitations
      SET resend_count = resend_count + 1,
          last_resend_at = now(),
          reminder_sent_at = NULL,
          expires_at = now() + (v_inv.validity_days * interval '1 day'),
          updated_at = now()
      WHERE id = v_inv.id;

      UPDATE public.rms_applications
      SET interview_invitation_expires_at = now() + (v_inv.validity_days * interval '1 day'),
          updated_at = now()
      WHERE id = v_inv.application_id;

      v_resent_count := v_resent_count + 1;
    ELSE
      UPDATE public.rms_interview_invitations SET status = 'expired', updated_at = now() WHERE id = v_inv.id;
      UPDATE public.rms_applications
      SET interview_invitation_status = 'expired', updated_at = now()
      WHERE id = v_inv.application_id AND interview_invitation_status = 'sent';
      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;

  -- 3. Escalate exhausted notification queue retries to Admin
  FOR v_q IN
    SELECT q.*
    FROM public.rms_notification_queue q
    WHERE q.status = 'failed'
      AND q.attempts >= q.max_attempts
      AND q.escalated_at IS NULL
    LIMIT p_batch_limit
    FOR UPDATE OF q SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (user_id, title, body, type, link)
    SELECT p.id,
           'WhatsApp Delivery Retries Exhausted (' || v_q.event_key || ')',
           'Automated delivery to ' || COALESCE(v_q.recipient_mobile, 'candidate') || ' exhausted ' || v_q.max_attempts || ' attempts. Last error: ' || COALESCE(v_q.last_error, 'Unknown'),
           'warning',
           '/admin/rms/applications'
    FROM public.profiles p
    JOIN public.rbac_roles r ON r.id = p.role_id
    WHERE p.is_active = true AND r.key IN ('admin', 'super_admin', 'hr', 'hr_manager');

    UPDATE public.rms_notification_queue SET escalated_at = now() WHERE id = v_q.id;
    v_escalated_count := v_escalated_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'reminded_count', v_reminded_count,
    'auto_resent_count', v_resent_count,
    'expired_count', v_expired_count,
    'escalated_count', v_escalated_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_process_invitation_automation(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_process_invitation_automation(integer, integer) TO authenticated, service_role;

COMMIT;
