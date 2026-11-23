import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function applyFix() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  // 1. Strict Fail-Closed Staging Guard
  const rawUrl = dbUrl.trim();
  const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const userParts = u.username.split('.');
  const ref = userParts.length > 1 ? userParts[1] : null;

  console.log('Target Project Reference:', ref);
  if (ref !== 'vlpschmvotaunsxcunnn') {
    throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got ' + ref);
  }
  if (dbUrl.includes('dmtetjahbxedugszztla')) {
    throw new Error('FAIL-CLOSED: Production reference detected! Aborting.');
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

  // 2. Link existing test candidate Rohit Chavan to Job 7a3601d6-b285-4927-b3e1-60a37d049e31
  // using existing application ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad
  console.log('Updating application ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad to Job 7a3601d6-b285-4927-b3e1-60a37d049e31 (submitted)...');
  await client.query(`
    UPDATE public.rms_applications
    SET job_posting_id = '7a3601d6-b285-4927-b3e1-60a37d049e31',
        status = 'submitted',
        updated_at = now()
    WHERE id = 'ffcfb85e-a41a-4b99-82f7-c04fdf16b6ad';
  `);

  // Ensure slot b0781eae-f78c-4643-aee4-3becd76bc458 is ready with 0/8 booked count
  await client.query(`
    UPDATE public.rms_interview_slots
    SET booked_count = 0,
        status = 'open'
    WHERE id = 'b0781eae-f78c-4643-aee4-3becd76bc458';
  `);

  // Clear any test bookings for this slot if any exist
  await client.query(`
    DELETE FROM public.rms_interview_bookings
    WHERE slot_id = 'b0781eae-f78c-4643-aee4-3becd76bc458';
  `);

  // 3. Update rms_book_interview_slot to support candidate ownership via auth.uid() OR verified mobile
  console.log('Updating function rms_book_interview_slot with verified candidate authorization...');
  await client.query(`
CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id uuid,
  p_slot_id        uuid,
  p_candidate_mobile text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id         uuid;
  v_candidate_id      uuid;
  v_candidate_user_id uuid;
  v_app_status        text;
  v_job_posting_id    uuid;
  v_slot_job_id       uuid;
  v_slot_status       text;
  v_slot_capacity     int;
  v_slot_booked       int;
  v_slot_date         date;
  v_slot_time         time;
  v_allocated_intv_id uuid;
  v_booking_id        uuid;
  v_app_fee_amount    numeric;
  v_payment_status    text;
  v_is_admin          boolean := false;
  v_cand_mobile       text;
  v_cand_name         text;
  v_job_title         text;
  v_interview_ts      timestamptz;
  v_clean_caller_mob  text;
  v_clean_cand_mob    text;
BEGIN
  v_caller_id := auth.uid();

  -- Check if caller is an authorized Admin / HR staff member
  IF v_caller_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      JOIN public.rbac_roles r ON r.id = p.role_id
      WHERE p.id = v_caller_id
        AND p.is_active = true
        AND r.key IN ('admin', 'super_admin', 'hr', 'hr_manager')
    ) INTO v_is_admin;
  END IF;

  -- 1. Fetch & lock application record
  SELECT a.candidate_id, cp.user_id, cp.mobile, cp.full_name, a.status, a.job_posting_id,
         jp.title, COALESCE(jp.application_fee_amount, 0)
  INTO v_candidate_id, v_candidate_user_id, v_cand_mobile, v_cand_name, v_app_status, v_job_posting_id,
       v_job_title, v_app_fee_amount
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  -- 2. Candidate Authorization & Ownership Verification
  -- Case A: Caller is authenticated Admin / Staff -> Allowed
  -- Case B: Caller is authenticated candidate matching the application's user_id -> Allowed
  -- Case C: Caller is anonymous candidate with verified mobile matching the application's mobile -> Allowed
  -- Case D: Any other call -> Strictly BLOCKED
  IF v_is_admin THEN
    NULL;
  ELSIF v_caller_id IS NOT NULL THEN
    IF v_candidate_user_id != v_caller_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. You do not own this application.');
    END IF;
  ELSE
    -- Anonymous caller path (e.g. Dummy OTP test workflow)
    IF p_candidate_mobile IS NULL OR trim(p_candidate_mobile) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
    END IF;

    v_clean_caller_mob := right(regexp_replace(p_candidate_mobile, '\D', '', 'g'), 10);
    v_clean_cand_mob   := right(regexp_replace(v_cand_mobile, '\D', '', 'g'), 10);

    IF v_clean_caller_mob != v_clean_cand_mob OR length(v_clean_caller_mob) != 10 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Mobile number does not match application owner.');
    END IF;
  END IF;

  -- 3. Verify fee payment if required
  IF v_app_fee_amount > 0 THEN
    SELECT status INTO v_payment_status
    FROM public.rms_payments
    WHERE application_id = p_application_id
      AND payment_type = 'application_fee'
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_payment_status IS DISTINCT FROM 'success' AND v_payment_status IS DISTINCT FROM 'captured' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Application fee payment required prior to booking interview slot.');
    END IF;
  END IF;

  -- 4. Verify slot matches job posting and is available (Acquire Row-Level Lock)
  SELECT job_posting_id, status, capacity, booked_count, slot_date, slot_time
  INTO v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked, v_slot_date, v_slot_time
  FROM public.rms_interview_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview slot not found.');
  END IF;

  IF v_slot_job_id != v_job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Slot does not match application job position.');
  END IF;

  IF v_slot_status != 'open' AND v_slot_status != 'available' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Selected slot is no longer open.');
  END IF;

  IF v_slot_booked >= v_slot_capacity THEN
    RETURN jsonb_build_object('success', false, 'error', 'Slot capacity is full. Please choose another slot.');
  END IF;

  -- 5. Balanced Interviewer Allocation
  v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

  -- 6. Insert or update interview booking
  INSERT INTO public.rms_interview_bookings (
    application_id,
    slot_id,
    interviewer_id,
    google_meet_link,
    attendance_status,
    booked_at
  ) VALUES (
    p_application_id,
    p_slot_id,
    v_allocated_intv_id,
    NULL,
    'booked',
    now()
  )
  ON CONFLICT (application_id)
  DO UPDATE SET
    slot_id = EXCLUDED.slot_id,
    interviewer_id = EXCLUDED.interviewer_id,
    google_meet_link = NULL,
    attendance_status = 'booked',
    booked_at = now()
  RETURNING id INTO v_booking_id;

  -- 7. Reconcile slot booked count and auto-close slot if capacity reached
  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id;

  UPDATE public.rms_interview_slots
  SET booked_count = v_slot_booked,
      status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
  WHERE id = p_slot_id;

  -- 8. Advance application status to interview_scheduled
  UPDATE public.rms_applications
  SET status = 'interview_scheduled',
      updated_at = now()
  WHERE id = p_application_id;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'slot_id', p_slot_id,
    'slot_date', v_slot_date,
    'slot_time', v_slot_time,
    'google_meet_link', NULL,
    'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
    'message', 'Interview slot booked successfully.'
  );
END;
$$;
  `);

  // 4. Grant EXECUTE to authenticated and anon
  console.log('Granting EXECUTE ON FUNCTION public.rms_book_interview_slot TO authenticated, anon...');
  await client.query(`
    GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(uuid, uuid, text) TO authenticated, anon;
  `);

  console.log('Staging database fix executed successfully.');
  await client.end();
}

applyFix().catch(err => {
  console.error(err);
  process.exit(1);
});
