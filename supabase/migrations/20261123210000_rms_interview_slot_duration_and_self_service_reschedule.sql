-- ============================================================================
-- Migration: 20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql
-- Description:
-- 1. Adds duration_minutes to rms_interview_slots (default 20, safe for existing records).
-- 2. Implements public.rms_request_reschedule with genuine self-service auto-swap for
--    reschedule_count < 2 and >= 24 hours remaining in Asia/Kolkata timezone.
--    Routes 3rd+ requests and < 24-hour requests to pending Admin review.
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)
-- ============================================================================

-- ── 1. Interview Duration Column ─────────────────────────────────────────────
ALTER TABLE public.rms_interview_slots
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 20;

COMMENT ON COLUMN public.rms_interview_slots.duration_minutes IS
  'Configured duration of interview slot in minutes. Defaults to 20 for legacy slots.';

-- ── 2. Genuine Self-Service Reschedule RPC ──────────────────────────────────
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
  v_request_id         uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  v_is_admin := public.is_admin() OR public.is_hr_or_admin();

  -- 1. Fetch & lock current booking
  SELECT id, application_id, slot_id, attendance_status, reschedule_count,
         is_reattempt, no_show_recorded_at
  INTO v_booking
  FROM public.rms_interview_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview booking not found.');
  END IF;

  IF v_booking.attendance_status = 'rescheduled' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This booking has already been rescheduled and is no longer active.');
  END IF;

  -- 2. Fetch application & verify ownership
  SELECT a.id, a.candidate_id, a.job_posting_id, cp.user_id
  INTO v_application
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE a.id = v_booking.application_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application record not found.');
  END IF;

  IF NOT v_is_admin AND v_application.user_id != v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this interview booking.');
  END IF;

  -- 3. Check No-Show restrictions
  IF (v_booking.attendance_status = 'absent' OR v_booking.no_show_recorded_at IS NOT NULL) AND NOT COALESCE(v_booking.is_reattempt, false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'This interview was recorded as absent. Please submit a reattempt appeal.');
  END IF;

  -- 4. Check if a reschedule request is already pending review
  IF EXISTS (
    SELECT 1 FROM public.rms_reschedule_requests
    WHERE application_id = v_booking.application_id
      AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A reschedule request is already pending Admin Committee review.');
  END IF;

  -- 5. Fetch old slot and evaluate remaining hours in Asia/Kolkata
  SELECT id, slot_date, slot_time
  INTO v_old_slot
  FROM public.rms_interview_slots
  WHERE id = v_booking.slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Current confirmed interview slot not found.');
  END IF;

  -- Current timestamp and slot timestamp in Asia/Kolkata
  v_current_ts := (now() AT TIME ZONE 'Asia/Kolkata');
  v_old_slot_ts := (v_old_slot.slot_date + v_old_slot.slot_time);
  v_remaining_hours := EXTRACT(EPOCH FROM (v_old_slot_ts - v_current_ts)) / 3600.0;

  v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0);

  -- Self-service eligibility rule:
  -- Allowed when: reschedule_count < 2 AND remaining_hours >= 24.0 AND NOT (is_reattempt AND count >= 1)
  -- Exactly 24.0 hours is eligible for self-service.
  -- Less than 24.0 hours requires Admin approval.
  IF COALESCE(v_booking.is_reattempt, false) THEN
    -- After an approved No-Show reattempt, only 1 self-service reschedule is permitted
    v_is_eligible_swap := (v_reschedule_cnt < 1) AND (v_remaining_hours >= 24.0);
  ELSE
    v_is_eligible_swap := (v_reschedule_cnt < 2) AND (v_remaining_hours >= 24.0);
  END IF;

  -- 6. Lock and validate target replacement slot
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

  -- Target slot cannot be in the past in Asia/Kolkata
  v_target_slot_ts := (v_target_slot.slot_date + v_target_slot.slot_time);
  IF v_target_slot_ts <= v_current_ts THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot book an expired interview slot. Please select a future time slot.');
  END IF;

  -- Position matching: Slot must be pooled (job_posting_id IS NULL) or match candidate job
  IF v_target_slot.job_posting_id IS NOT NULL AND v_target_slot.job_posting_id != v_application.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Selected slot does not match your applied position.');
  END IF;

  -- Capacity check
  IF v_target_slot.status NOT IN ('open', 'available') OR v_target_slot.booked_count >= v_target_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is full or unavailable. Please choose another slot.');
  END IF;

  -- 7. EXECUTION BRANCHES
  IF v_is_eligible_swap THEN
    -- ── BRANCH A: GENUINE ATOMIC SELF-SERVICE SWAP ──
    -- 7a. Decrement old slot booked_count
    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_booking.slot_id;

    -- 7b. Increment target slot booked_count
    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = p_new_slot_id;

    -- 7c. Update booking with replacement slot and increment reschedule_count
    UPDATE public.rms_interview_bookings
    SET slot_id = p_new_slot_id,
        reschedule_count = v_reschedule_cnt + 1,
        google_meet_link = NULL, -- Reset so distinct link can be assigned
        attendance_status = 'booked',
        booked_at = now()
    WHERE id = v_booking.id;

    -- 7d. Insert audit record in rms_reschedule_requests (status = approved)
    INSERT INTO public.rms_reschedule_requests (
      application_id,
      current_booking_id,
      requested_slot_id,
      reason,
      reschedule_number,
      status,
      admin_remarks,
      reviewed_by,
      reviewed_at
    ) VALUES (
      v_booking.application_id,
      v_booking.id,
      p_new_slot_id,
      COALESCE(NULLIF(trim(p_reason), ''), 'Candidate Self-Service Reschedule'),
      v_reschedule_cnt + 1,
      'approved',
      'Candidate Self-Service Reschedule (System Auto-Approved)',
      v_caller_id,
      now()
    )
    RETURNING id INTO v_request_id;

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', true,
      'requires_approval', false,
      'status', 'approved',
      'reschedule_count', v_reschedule_cnt + 1,
      'booking_id', v_booking.id,
      'new_slot_id', p_new_slot_id,
      'request_id', v_request_id,
      'message', 'Interview slot successfully rescheduled.'
    );
  ELSE
    -- ── BRANCH B: ROUTE TO PENDING ADMIN APPROVAL ──
    -- Requires mandatory non-empty reason
    IF p_reason IS NULL OR trim(p_reason) = '' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'A mandatory reason is required for requests submitted within 24 hours of the interview or requiring Committee approval.'
      );
    END IF;

    -- Insert reschedule request in PENDING status
    -- Original confirmed booking remains intact and active
    INSERT INTO public.rms_reschedule_requests (
      application_id,
      current_booking_id,
      requested_slot_id,
      reason,
      reschedule_number,
      status
    ) VALUES (
      v_booking.application_id,
      v_booking.id,
      p_new_slot_id,
      trim(p_reason),
      v_reschedule_cnt + 1,
      'pending'
    )
    RETURNING id INTO v_request_id;

    RETURN jsonb_build_object(
      'success', true,
      'auto_approved', false,
      'requires_approval', true,
      'status', 'pending',
      'is_exceptional', (v_reschedule_cnt >= 3),
      'reschedule_number', v_reschedule_cnt + 1,
      'request_id', v_request_id,
      'message', CASE
        WHEN v_reschedule_cnt >= 3 THEN 'Reschedule request submitted for Exceptional Admin Review. Original booking remains active.'
        WHEN v_remaining_hours < 24.0 THEN 'Reschedule request submitted for Urgent Admin Review (< 24h). Original booking remains active.'
        ELSE 'Reschedule request submitted successfully. It is pending Admin review and approval.'
      END
    );
  END IF;
END;
$$;

-- ── 3. Permissions ──────────────────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO postgres;
GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO service_role;
