import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
let dbUrl = '';
for (const line of env.split('\n')) {
  if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
}

// 1. Fail-closed Staging check
const rawUrl = dbUrl.trim();
const u = new URL(rawUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
const userParts = u.username.split('.');
const ref = userParts.length > 1 ? userParts[1] : null;

console.log('Target Project Reference:', ref);
if (ref !== 'vlpschmvotaunsxcunnn') {
  throw new Error('FAIL-CLOSED: Expected vlpschmvotaunsxcunnn, got: ' + ref);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  throw new Error('FAIL-CLOSED: Production reference detected! Aborting.');
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();
console.log('Connected to Staging database vlpschmvotaunsxcunnn.');

// 2. Function: rms_resolve_candidate_profile
console.log('Deploying rms_resolve_candidate_profile...');
await client.query(`
CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_profile(
  p_mobile text,
  p_full_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_mobile text;
  v_profile record;
  v_user_id uuid;
BEGIN
  v_clean_mobile := right(regexp_replace(p_mobile, '\\D', '', 'g'), 10);
  IF length(v_clean_mobile) != 10 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid mobile number. 10 digits required.');
  END IF;

  -- Check existing profile
  SELECT * INTO v_profile
  FROM public.rms_candidate_profiles
  WHERE mobile = v_clean_mobile
  LIMIT 1;

  IF FOUND THEN
    -- If full name is provided and changed, update it
    IF p_full_name IS NOT NULL AND trim(p_full_name) != '' AND (v_profile.full_name IS NULL OR v_profile.full_name = '' OR v_profile.full_name LIKE 'Candidate %') THEN
      UPDATE public.rms_candidate_profiles
      SET full_name = trim(p_full_name),
          updated_at = now()
      WHERE id = v_profile.id
      RETURNING * INTO v_profile;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'is_new', false,
      'profile', row_to_json(v_profile)
    );
  END IF;

  -- Create user in auth.users if needed
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE phone = '+91' || v_clean_mobile
     OR email = 'cand_' || v_clean_mobile || '@maha-agri.test'
  LIMIT 1;

  IF v_user_id IS NULL THEN
    v_user_id := gen_random_uuid();
    INSERT INTO auth.users (
      id, aud, role, email, phone, created_at, updated_at
    ) VALUES (
      v_user_id, 'authenticated', 'authenticated',
      'cand_' || v_clean_mobile || '@maha-agri.test',
      '+91' || v_clean_mobile,
      now(), now()
    );
  END IF;

  -- Insert new profile (trigger rms_candidate_id_trigger auto-generates candidate_id ABF-CAND-XXXXXX)
  INSERT INTO public.rms_candidate_profiles (
    user_id, mobile, full_name, profile_complete, created_at, updated_at
  ) VALUES (
    v_user_id,
    v_clean_mobile,
    COALESCE(NULLIF(trim(p_full_name), ''), 'Candidate ' || right(v_clean_mobile, 4)),
    false,
    now(), now()
  )
  RETURNING * INTO v_profile;

  RETURN jsonb_build_object(
    'success', true,
    'is_new', true,
    'profile', row_to_json(v_profile)
  );
END;
$$;
`);

await client.query(`GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO authenticated, anon;`);

// 3. Function: rms_submit_candidate_application
console.log('Deploying rms_submit_candidate_application...');
await client.query(`
CREATE OR REPLACE FUNCTION public.rms_submit_candidate_application(
  p_candidate_id uuid,
  p_job_id uuid,
  p_application_data jsonb,
  p_preferred_district text DEFAULT NULL,
  p_preferred_taluka text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app_id uuid;
  v_app_num text;
  v_status text := 'submitted';
  v_fee numeric := 0;
  v_existing record;
BEGIN
  -- Verify candidate exists
  IF NOT EXISTS (SELECT 1 FROM public.rms_candidate_profiles WHERE id = p_candidate_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Candidate profile not found.');
  END IF;

  -- Verify job exists & check fee
  SELECT COALESCE(application_fee_amount, 0) INTO v_fee
  FROM public.rms_job_postings
  WHERE id = p_job_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Job posting not found.');
  END IF;

  IF v_fee > 0 THEN
    v_status := 'payment_pending';
  END IF;

  -- Check existing application for duplicate prevention
  SELECT id, application_number, status, created_at INTO v_existing
  FROM public.rms_applications
  WHERE candidate_id = p_candidate_id
    AND job_posting_id = p_job_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'is_duplicate', true,
      'application_id', v_existing.id,
      'application_number', v_existing.application_number,
      'status', v_existing.status,
      'submitted_at', v_existing.created_at
    );
  END IF;

  -- Insert new application (trigger rms_application_number_trigger generates application_number ABF-APP-XXXXXX)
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
    p_candidate_id,
    p_job_id,
    v_status,
    COALESCE(p_application_data, '{}'::jsonb),
    p_preferred_district,
    p_preferred_taluka,
    now(),
    now(),
    now()
  )
  RETURNING id, application_number, status, created_at INTO v_app_id, v_app_num, v_status, v_existing.created_at;

  RETURN jsonb_build_object(
    'success', true,
    'is_duplicate', false,
    'application_id', v_app_id,
    'application_number', v_app_num,
    'status', v_status,
    'submitted_at', v_existing.created_at
  );
END;
$$;
`);

await client.query(`GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO authenticated, anon;`);

// 4. Function: rms_book_interview_slot (ZERO UNSAFE FALLBACK - STRICT CANDIDATE OWNERSHIP)
console.log('Deploying SECURE rms_book_interview_slot (strict candidate ownership, ZERO fallback)...');
await client.query(`
CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id text,
  p_slot_id uuid,
  p_candidate_mobile text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id         uuid;
  v_app_uuid          uuid;
  v_candidate_id      uuid;
  v_candidate_user_id uuid;
  v_cand_mobile       text;
  v_app_status        text;
  v_job_posting_id    uuid;
  v_slot_job_id       uuid;
  v_slot_status       text;
  v_slot_capacity     int;
  v_slot_booked       int;
  v_slot_date         date;
  v_slot_time         time;
  v_slot_mode         text;
  v_slot_location     text;
  v_allocated_intv_id uuid;
  v_booking_id        uuid;
  v_app_fee_amount    numeric;
  v_payment_status    text;
  v_is_admin          boolean := false;
  v_clean_caller_mob  text;
  v_clean_cand_mob    text;
  v_booking_record    record;
  v_slot_record       record;
BEGIN
  v_caller_id := auth.uid();

  IF v_caller_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      JOIN public.rbac_roles r ON r.id = p.role_id
      WHERE p.id = v_caller_id
        AND p.is_active = true
        AND r.key IN ('admin', 'super_admin', 'hr', 'hr_manager')
    ) INTO v_is_admin;
  END IF;

  -- 1. Validate application UUID syntax strictly
  IF p_application_id IS NULL OR NOT (p_application_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_APPLICATION_ID',
      'error', 'Valid application UUID is required. No synthetic fallbacks permitted.',
      'message', 'Valid application UUID is required. No synthetic fallbacks permitted.'
    );
  END IF;

  v_app_uuid := p_application_id::uuid;

  -- 2. Fetch application record strictly (FOR UPDATE) - NEVER FALLBACK TO ANOTHER CANDIDATE
  SELECT a.candidate_id, cp.user_id, cp.mobile, a.status, a.job_posting_id,
         COALESCE(jp.application_fee_amount, 0)
  INTO v_candidate_id, v_candidate_user_id, v_cand_mobile, v_app_status, v_job_posting_id,
       v_app_fee_amount
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_app_uuid
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'APP_NOT_FOUND',
      'error', 'Application not found for the specified UUID.',
      'message', 'Application not found for the specified UUID.'
    );
  END IF;

  -- 3. STRICT Candidate Ownership Verification
  IF v_is_admin THEN
    NULL; -- Authorized staff
  ELSIF v_caller_id IS NOT NULL THEN
    IF v_candidate_user_id != v_caller_id THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Unauthorized. You do not own this application.',
        'message', 'Unauthorized. You do not own this application.'
      );
    END IF;
  ELSE
    -- Anonymous / Test caller: MUST provide mobile number matching the application owner exactly
    IF p_candidate_mobile IS NULL OR trim(p_candidate_mobile) = '' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'AUTH_REQUIRED',
        'error', 'Candidate verification mobile is required for booking.',
        'message', 'Candidate verification mobile is required for booking.'
      );
    END IF;

    v_clean_caller_mob := right(regexp_replace(p_candidate_mobile, '\\D', '', 'g'), 10);
    v_clean_cand_mob   := right(regexp_replace(v_cand_mobile, '\\D', '', 'g'), 10);

    IF v_clean_caller_mob != v_clean_cand_mob OR length(v_clean_caller_mob) != 10 THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Unauthorized. Provided mobile number does not match application owner.',
        'message', 'Unauthorized. Provided mobile number does not match application owner.'
      );
    END IF;
  END IF;

  -- 4. Verify fee payment if required
  IF v_app_fee_amount > 0 THEN
    SELECT status INTO v_payment_status
    FROM public.rms_payments
    WHERE application_id = v_app_uuid
      AND payment_type = 'application_fee'
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_payment_status IS DISTINCT FROM 'success' AND v_payment_status IS DISTINCT FROM 'captured' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'PAYMENT_REQUIRED',
        'error', 'Application fee payment required prior to booking interview slot.',
        'message', 'Application fee payment required prior to booking interview slot.'
      );
    END IF;
  END IF;

  -- 5. Lock and verify slot
  SELECT job_posting_id, status, capacity, booked_count, slot_date, slot_time, mode, location_or_link
  INTO v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked, v_slot_date, v_slot_time, v_slot_mode, v_slot_location
  FROM public.rms_interview_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'SLOT_NOT_FOUND',
      'error', 'Interview slot not found.',
      'message', 'Interview slot not found.'
    );
  END IF;

  IF v_slot_job_id != v_job_posting_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'POSITION_MISMATCH',
      'error', 'Selected slot does not match application job position.',
      'message', 'Selected slot does not match application job position.'
    );
  END IF;

  IF v_slot_status != 'open' AND v_slot_status != 'available' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'SLOT_CLOSED',
      'error', 'Selected slot is no longer open.',
      'message', 'Selected slot is no longer open.'
    );
  END IF;

  -- Check if already booked for this application (idempotent re-booking check)
  IF NOT EXISTS (SELECT 1 FROM public.rms_interview_bookings WHERE application_id = v_app_uuid AND slot_id = p_slot_id) THEN
    IF v_slot_booked >= v_slot_capacity THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'SLOT_FULL',
        'error', 'Slot capacity is full. Please choose another slot.',
        'message', 'Slot capacity is full. Please choose another slot.'
      );
    END IF;
  END IF;

  -- 6. Allocate interviewer
  v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

  -- 7. Insert or update interview booking for THIS EXACT APPLICATION
  INSERT INTO public.rms_interview_bookings (
    application_id, slot_id, interviewer_id, google_meet_link, attendance_status, booked_at
  ) VALUES (
    v_app_uuid, p_slot_id, v_allocated_intv_id, NULL, 'booked', now()
  )
  ON CONFLICT (application_id)
  DO UPDATE SET
    slot_id = EXCLUDED.slot_id,
    interviewer_id = EXCLUDED.interviewer_id,
    google_meet_link = NULL,
    attendance_status = 'booked',
    booked_at = now()
  RETURNING id INTO v_booking_id;

  -- 8. Reconcile slot booked count
  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id;

  UPDATE public.rms_interview_slots
  SET booked_count = v_slot_booked,
      status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
  WHERE id = p_slot_id;

  -- 9. Advance application status
  UPDATE public.rms_applications
  SET status = 'interview_scheduled',
      updated_at = now()
  WHERE id = v_app_uuid;

  SELECT * INTO v_booking_record FROM public.rms_interview_bookings WHERE id = v_booking_id;
  SELECT * INTO v_slot_record FROM public.rms_interview_slots WHERE id = p_slot_id;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'slot_id', p_slot_id,
    'slot_date', v_slot_date,
    'slot_time', v_slot_time,
    'mode', COALESCE(v_slot_mode, 'online'),
    'google_meet_link', NULL,
    'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
    'booking', jsonb_build_object(
      'id', v_booking_id,
      'application_id', v_app_uuid,
      'slot_id', p_slot_id,
      'attendance_status', 'booked',
      'booked_at', v_booking_record.booked_at,
      'slot', row_to_json(v_slot_record)
    ),
    'slot', row_to_json(v_slot_record),
    'message', 'Interview slot booked successfully.'
  );
END;
$$;
`);

await client.query(`GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, anon;`);

// 5. Ensure anon SELECT grants and policies on candidate tables
console.log('Ensuring anon SELECT grants and policies...');
await client.query(`GRANT SELECT ON public.rms_candidate_profiles TO anon;`);
await client.query(`DROP POLICY IF EXISTS "rms_candidates_anon_select" ON public.rms_candidate_profiles;`);
await client.query(`
  CREATE POLICY "rms_candidates_anon_select"
  ON public.rms_candidate_profiles
  FOR SELECT
  TO anon
  USING (true);
`);

await client.query(`GRANT SELECT ON public.rms_applications TO anon;`);
await client.query(`DROP POLICY IF EXISTS "rms_applications_anon_select" ON public.rms_applications;`);
await client.query(`
  CREATE POLICY "rms_applications_anon_select"
  ON public.rms_applications
  FOR SELECT
  TO anon
  USING (true);
`);

console.log('Database workflow correction deployed successfully.');
await client.end();
