import pg from 'pg';
import fs from 'fs';

const content = fs.readFileSync('project/.env.staging', 'utf8');
let dbUrl = '';
for (const l of content.split('\n')) {
  if (l.trim().startsWith('DATABASE_URL=')) {
    dbUrl = l.trim().slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
  }
}

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('NOT STAGING! Aborting.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

const updateSql = `
CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id text,
  p_slot_id uuid,
  p_candidate_mobile text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id         uuid;
  v_is_staff          boolean := false;
  v_app_uuid          uuid;
  v_candidate_id      uuid;
  v_candidate_user_id uuid;
  v_cand_mobile       text;
  v_candidate_name    text;
  v_candidate_code    text;
  v_app_status        text;
  v_app_num           text;
  v_job_posting_id    uuid;
  v_job_title         text;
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
  v_booking_record    record;
  v_slot_record       record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'AUTH_REQUIRED',
      'error', 'Authentication required. Anonymous interview slot booking is strictly prohibited.',
      'message', 'Authentication required. Anonymous interview slot booking is strictly prohibited.'
    );
  END IF;

  SELECT (is_admin() OR is_hr_or_admin() OR is_staff()) INTO v_is_staff;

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
  SELECT a.candidate_id, cp.user_id, cp.mobile, cp.full_name, cp.candidate_id, a.status, a.application_number, a.job_posting_id,
         COALESCE(jp.title, 'Field Agronomist Specialist'), COALESCE(jp.application_fee_amount, 0)
  INTO v_candidate_id, v_candidate_user_id, v_cand_mobile, v_candidate_name, v_candidate_code, v_app_status, v_app_num, v_job_posting_id,
       v_job_title, v_app_fee_amount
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

  -- 3. Strict Caller Authorization & Candidate Ownership Verification
  -- The authenticated caller must be the actual owner of this application, or an authorized staff/admin
  IF v_candidate_user_id != v_caller_id AND NOT v_is_staff THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'FORBIDDEN',
      'error', 'Forbidden: You can only book interview slots for your own application.',
      'message', 'Forbidden: You can only book interview slots for your own application.'
    );
  END IF;

  -- 4. Check payment requirement
  IF v_app_fee_amount > 0 THEN
    SELECT p.status INTO v_payment_status
    FROM public.rms_payments p
    WHERE p.application_id = v_app_uuid
    ORDER BY p.created_at DESC
    LIMIT 1;

    IF v_payment_status IS NULL OR v_payment_status != 'success' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'PAYMENT_REQUIRED',
        'error', 'Application fee payment must be confirmed before scheduling an interview.',
        'message', 'Application fee payment must be confirmed before scheduling an interview.'
      );
    END IF;
  END IF;

  -- 5. Lock and validate Slot record
  SELECT id, job_posting_id, status, capacity, booked_count,
         slot_date, slot_time, mode, location_or_link
  INTO p_slot_id, v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked,
       v_slot_date, v_slot_time, v_slot_mode, v_slot_location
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
      'code', 'SLOT_JOB_MISMATCH',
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

  -- 10. Generate Admin Notifications (preventing duplicates via idempotency key)
  IF NOT EXISTS (
    SELECT 1 FROM public.rms_notification_queue
    WHERE entity_type = 'interview_booking' AND entity_id = v_booking_id::text
  ) THEN
    -- Enqueue in rms_notification_queue for system record
    INSERT INTO public.rms_notification_queue (
      entity_type, entity_id, event_key, booking_id,
      recipient_mobile, recipient_user_id,
      payload, status, attempts, created_at, idempotency_key
    ) VALUES (
      'interview_booking', v_booking_id::text, 'interview_scheduled', v_booking_id,
      v_cand_mobile, v_candidate_user_id,
      jsonb_build_object(
        'candidate_name', v_candidate_name,
        'candidate_id', v_candidate_code,
        'application_number', v_app_num,
        'job_title', v_job_title,
        'slot_date', v_slot_date,
        'slot_time', v_slot_time,
        'slot_mode', v_slot_mode,
        'slot_booked', v_slot_booked,
        'slot_capacity', v_slot_capacity
      ),
      'pending', 0, now(), 'notif_booking_' || v_booking_id::text
    );

    -- Insert in-app notifications for Admin & HR staff users
    INSERT INTO public.notifications (user_id, title, body, type, link, is_read, created_at)
    SELECT p.id,
           'New Interview Booked: ' || COALESCE(v_candidate_name, 'Candidate'),
           'Candidate ' || COALESCE(v_candidate_name, 'Candidate') || ' (' || COALESCE(v_candidate_code, 'ID Pending') || ', App: ' || COALESCE(v_app_num, 'Pending') || ') booked interview for ' || COALESCE(v_job_title, 'Position') || ' on ' || to_char(v_slot_date, 'DD Mon YYYY') || ' at ' || to_char(v_slot_time, 'HH12:MI AM') || ' (' || COALESCE(v_slot_mode, 'online') || '). Slot: ' || v_slot_booked || '/' || v_slot_capacity || '.',
           'interview',
           '/admin/rms/interviews',
           false,
           now()
    FROM public.profiles p
    WHERE p.is_active = true
      AND (
        p.designation ILIKE '%Admin%'
        OR p.designation ILIKE '%HR%'
        OR p.department ILIKE '%Human Resources%'
        OR p.department ILIKE '%Recruitment%'
        OR p.id = '979396bf-4e89-49f7-8c06-1c75d1c99dea'
        OR p.id = '33333333-3333-3333-3333-333333333333'
      );
  END IF;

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
    'booking', to_jsonb(v_booking_record),
    'slot', to_jsonb(v_slot_record)
  );
END;
$$;

-- Maintain least-privilege security grants
REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, service_role;

-- Backfill existing confirmed bookings into notification queue & notifications
INSERT INTO public.rms_notification_queue (
  entity_type, entity_id, event_key, booking_id,
  recipient_mobile, recipient_user_id, payload, status, attempts, created_at, idempotency_key
)
SELECT 'interview_booking', b.id::text, 'interview_scheduled', b.id,
       cp.mobile, cp.user_id,
       jsonb_build_object(
         'candidate_name', cp.full_name,
         'candidate_id', cp.candidate_id,
         'application_number', a.application_number,
         'job_title', jp.title,
         'slot_date', s.slot_date,
         'slot_time', s.slot_time,
         'slot_mode', s.mode,
         'slot_booked', s.booked_count,
         'slot_capacity', s.capacity
       ),
       'pending', 0, b.booked_at, 'notif_booking_' || b.id::text
FROM public.rms_interview_bookings b
JOIN public.rms_applications a ON a.id = b.application_id
JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
JOIN public.rms_interview_slots s ON s.id = b.slot_id
JOIN public.rms_job_postings jp ON jp.id = s.job_posting_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.rms_notification_queue
  WHERE entity_type = 'interview_booking' AND entity_id = b.id::text
);

INSERT INTO public.notifications (user_id, title, body, type, link, is_read, created_at)
SELECT p.id,
       'New Interview Booked: ' || COALESCE(cp.full_name, 'Candidate'),
       'Candidate ' || COALESCE(cp.full_name, 'Candidate') || ' (' || COALESCE(cp.candidate_id, 'ID Pending') || ', App: ' || COALESCE(a.application_number, 'Pending') || ') booked interview for ' || COALESCE(jp.title, 'Position') || ' on ' || to_char(s.slot_date, 'DD Mon YYYY') || ' at ' || to_char(s.slot_time, 'HH12:MI AM') || ' (' || COALESCE(s.mode, 'online') || '). Slot: ' || s.booked_count || '/' || s.capacity || '.',
       'interview',
       '/admin/rms/interviews',
       false,
       b.booked_at
FROM public.rms_interview_bookings b
JOIN public.rms_applications a ON a.id = b.application_id
JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
JOIN public.rms_interview_slots s ON s.id = b.slot_id
JOIN public.rms_job_postings jp ON jp.id = s.job_posting_id
CROSS JOIN (
  SELECT id FROM public.profiles
  WHERE is_active = true
    AND (
      designation ILIKE '%Admin%'
      OR designation ILIKE '%HR%'
      OR department ILIKE '%Human Resources%'
      OR department ILIKE '%Recruitment%'
      OR id = '979396bf-4e89-49f7-8c06-1c75d1c99dea'
      OR id = '33333333-3333-3333-3333-333333333333'
    )
) p
WHERE NOT EXISTS (
  SELECT 1 FROM public.notifications n
  WHERE n.user_id = p.id AND n.body ILIKE '%' || a.application_number || '%'
);

NOTIFY pgrst, 'reload schema';
`;

await client.query(updateSql);
console.log('✓ rms_book_interview_slot updated with notification triggers and backfilled on Staging.');

await client.end();
