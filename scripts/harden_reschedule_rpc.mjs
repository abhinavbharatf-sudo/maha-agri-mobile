import pg from 'pg';
import fs from 'fs';

const stagingEnv = fs.readFileSync('project/.env.staging', 'utf8');
const dbUrl = stagingEnv.match(/DATABASE_URL=(.*)/)?.[1]?.trim();
if (!dbUrl.includes('vlpschmvotaunsxcunnn') || dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('FATAL: Aborting. Target must be Staging vlpschmvotaunsxcunnn ONLY.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

console.log('CONNECTED TO STAGING: Hardening rms_request_reschedule...');

await client.query(`
CREATE OR REPLACE FUNCTION public.rms_request_reschedule(p_booking_id uuid, p_new_slot_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id         uuid;
  v_is_staff          boolean := false;
  v_cand_user_id      uuid;
  v_booking           RECORD;
  v_cur_slot          RECORD;
  v_new_slot          RECORD;
  v_reschedule_cnt    INT;
  v_is_reattempt      BOOLEAN;
  v_slot_timestamp    TIMESTAMPTZ;
  v_hours_until_slot  NUMERIC;
  v_req_id            UUID;
BEGIN
  -- 1. Caller Authentication
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required to reschedule interview');
  END IF;

  SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

  -- 2. Fetch booking record
  SELECT * INTO v_booking
  FROM public.rms_interview_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
  END IF;

  -- 3. Verify Candidate Ownership
  SELECT cp.user_id INTO v_cand_user_id
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE a.id = v_booking.application_id;

  IF v_cand_user_id != v_caller_id AND NOT v_is_staff THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: You can only reschedule your own interview');
  END IF;

  -- 4. Status Check: Only active booked interviews can be rescheduled (protects completed historical records)
  IF v_booking.attendance_status = 'rescheduled' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Booking has already been rescheduled');
  END IF;

  IF v_booking.attendance_status != 'booked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active scheduled interviews can be rescheduled. Completed or attended interviews cannot be modified.');
  END IF;

  -- 5. Fetch current slot details
  SELECT * INTO v_cur_slot
  FROM public.rms_interview_slots
  WHERE id = v_booking.slot_id;

  -- 6. Lock and validate new slot
  SELECT * INTO v_new_slot
  FROM public.rms_interview_slots
  WHERE id = p_new_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot not found');
  END IF;

  IF v_new_slot.status NOT IN ('open', 'available', 'live') OR v_new_slot.booked_count >= v_new_slot.capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Selected slot is no longer available');
  END IF;

  IF p_new_slot_id = v_booking.slot_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Requested slot is identical to current booked slot');
  END IF;

  -- 7. Validate Job and Round Compatibility
  IF v_new_slot.job_posting_id != v_cur_slot.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot reschedule interview to a slot of a different job position');
  END IF;

  IF COALESCE(v_new_slot.round_number, 1) != COALESCE(v_cur_slot.round_number, 1) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot reschedule interview to a slot of a different interview round');
  END IF;

  v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0);
  v_is_reattempt := COALESCE(v_booking.is_reattempt, false);

  -- Check 24-hour window restriction
  IF v_cur_slot.slot_date IS NOT NULL AND v_cur_slot.slot_time IS NOT NULL THEN
    v_slot_timestamp := (v_cur_slot.slot_date::text || ' ' || v_cur_slot.slot_time::text)::timestamptz;
    v_hours_until_slot := EXTRACT(EPOCH FROM (v_slot_timestamp - NOW())) / 3600;
  ELSE
    v_hours_until_slot := 48;
  END IF;

  -- Reschedule Rules:
  -- Normal booking allows 2 self-reschedules if > 24 hours away.
  -- 3rd reschedule (v_reschedule_cnt >= 2) OR within 24 hours requires HR/Admin approval.
  -- Reattempt booking permits only 1 self-reschedule (if v_reschedule_cnt >= 1 requires approval).
  IF (v_is_reattempt AND v_reschedule_cnt >= 1)
     OR (NOT v_is_reattempt AND v_reschedule_cnt >= 2)
     OR (v_hours_until_slot < 24) THEN

    -- Create request for HR/Admin approval
    INSERT INTO public.rms_reschedule_requests (
      application_id,
      current_booking_id,
      requested_slot_id,
      reason,
      reschedule_number,
      status,
      created_at
    ) VALUES (
      v_booking.application_id,
      p_booking_id,
      p_new_slot_id,
      p_reason,
      v_reschedule_cnt + 1,
      'pending',
      NOW()
    )
    RETURNING id INTO v_req_id;

    RETURN jsonb_build_object(
      'success', true,
      'requires_approval', true,
      'request_id', v_req_id,
      'reschedule_number', v_reschedule_cnt + 1,
      'message', 'Reschedule limit reached or within 24 hours of scheduled time. Request submitted for Committee Approval.'
    );
  ELSE
    -- Atomic direct self-reschedule:
    -- 1. Decrement old slot booked_count
    UPDATE public.rms_interview_slots
    SET booked_count = GREATEST(0, booked_count - 1),
        status = CASE WHEN status = 'full' THEN 'open' ELSE status END
    WHERE id = v_booking.slot_id;

    -- 2. Increment new slot booked_count
    UPDATE public.rms_interview_slots
    SET booked_count = booked_count + 1,
        status = CASE WHEN booked_count + 1 >= capacity THEN 'full' ELSE status END
    WHERE id = p_new_slot_id;

    -- 3. Update booking record
    UPDATE public.rms_interview_bookings
    SET slot_id = p_new_slot_id,
        reschedule_count = v_reschedule_cnt + 1,
        booked_at = NOW(),
        updated_at = NOW()
    WHERE id = p_booking_id;

    RETURN jsonb_build_object(
      'success', true,
      'requires_approval', false,
      'self_rescheduled', true,
      'new_booking_id', p_booking_id,
      'reschedule_count', v_reschedule_cnt + 1,
      'message', 'Interview successfully rescheduled to selected slot.'
    );
  END IF;
END;
$function$;
`);

console.log('✓ Successfully applied multi-round compatibility and ownership enforcement to rms_request_reschedule');
await client.end();
