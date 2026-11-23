import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envPath = path.resolve(__dirname, '../.env.staging');
const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().slice('DATABASE_URL='.length).trim();
  }
}

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('FATAL: Not staging!');
  process.exit(1);
}

const { Client } = pg;
const client = new Client({ connectionString: dbUrl });

async function run() {
  await client.connect();

  console.log('1. Updating rms_mark_no_show (15-Day Policy)...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_mark_no_show(p_booking_id uuid, p_notes text DEFAULT NULL::text)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_booking RECORD;
      v_no_show_req_id UUID;
      v_expiry DATE;
    BEGIN
      IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
      END IF;

      SELECT * INTO v_booking
      FROM public.rms_interview_bookings
      WHERE id = p_booking_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
      END IF;

      -- Approved 15 calendar days expiry window
      v_expiry := CURRENT_DATE + INTERVAL '15 days';

      UPDATE public.rms_interview_bookings
      SET attendance_status = 'absent',
          no_show_recorded_at = NOW(),
          no_show_count = COALESCE(no_show_count, 0) + 1,
          expiry_date = v_expiry
      WHERE id = p_booking_id;

      -- Release slot capacity so slot is not blocked
      UPDATE public.rms_interview_slots
      SET booked_count = GREATEST(0, booked_count - 1),
          status = CASE WHEN status = 'full' THEN 'open' ELSE status END
      WHERE id = v_booking.slot_id;

      -- Create or update no show request entry
      INSERT INTO public.rms_no_show_requests (
        booking_id,
        application_id,
        no_show_at,
        reason,
        status,
        expiry_date,
        created_at,
        updated_at
      ) VALUES (
        p_booking_id,
        v_booking.application_id,
        NOW(),
        p_notes,
        'awaiting_appeal',
        v_expiry,
        NOW(),
        NOW()
      )
      RETURNING id INTO v_no_show_req_id;

      -- Update application status
      UPDATE public.rms_applications
      SET status = 'under_review',
          updated_at = NOW()
      WHERE id = v_booking.application_id;

      RETURN jsonb_build_object(
        'success', true,
        'no_show_request_id', v_no_show_req_id,
        'expiry_date', v_expiry,
        'message', 'Candidate marked as no-show. 15-day reattempt window active.'
      );
    END;
    $$;
  `);

  console.log('2. Updating rms_submit_no_show_reattempt_request...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_submit_no_show_reattempt_request(p_booking_id uuid, p_reason text)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_booking RECORD;
      v_existing RECORD;
      v_req_id UUID;
    BEGIN
      SELECT * INTO v_booking
      FROM public.rms_interview_bookings
      WHERE id = p_booking_id;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
      END IF;

      SELECT * INTO v_existing
      FROM public.rms_no_show_requests
      WHERE booking_id = p_booking_id
      ORDER BY created_at DESC
      LIMIT 1;

      IF FOUND THEN
        IF v_existing.expiry_date IS NOT NULL AND v_existing.expiry_date < CURRENT_DATE THEN
          RETURN jsonb_build_object('success', false, 'error', 'The 15-day re-attempt appeal window has expired for this interview.');
        END IF;

        UPDATE public.rms_no_show_requests
        SET reason = p_reason,
            status = 'pending',
            updated_at = NOW()
        WHERE id = v_existing.id;

        RETURN jsonb_build_object(
          'success', true,
          'request_id', v_existing.id,
          'message', 'No-show reattempt appeal submitted successfully for Committee review.'
        );
      ELSE
        INSERT INTO public.rms_no_show_requests (
          booking_id,
          application_id,
          no_show_at,
          reason,
          status,
          expiry_date,
          created_at,
          updated_at
        ) VALUES (
          p_booking_id,
          v_booking.application_id,
          NOW(),
          p_reason,
          'pending',
          CURRENT_DATE + INTERVAL '15 days',
          NOW(),
          NOW()
        )
        RETURNING id INTO v_req_id;

        RETURN jsonb_build_object(
          'success', true,
          'request_id', v_req_id,
          'message', 'No-show reattempt appeal submitted successfully for Committee review.'
        );
      END IF;
    END;
    $$;
  `);

  console.log('3. Updating rms_expire_pending_no_shows (Protecting pending requests awaiting HR decision)...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_expire_pending_no_shows()
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_expired_count INT := 0;
    BEGIN
      -- Rule 12 & 13: Expire ONLY where no appeal was submitted (status = 'awaiting_appeal') and 15 days elapsed.
      -- DO NOT expire valid requests awaiting HR/Admin decision (status = 'pending')!
      WITH expired_reqs AS (
        UPDATE public.rms_no_show_requests
        SET status = 'expired',
            updated_at = NOW()
        WHERE status = 'awaiting_appeal'
          AND expiry_date < CURRENT_DATE
        RETURNING id, application_id, booking_id
      ),
      updated_apps AS (
        UPDATE public.rms_applications a
        SET status = 'expired',
            updated_at = NOW()
        FROM expired_reqs er
        WHERE a.id = er.application_id
        RETURNING a.id
      ),
      updated_bookings AS (
        UPDATE public.rms_interview_bookings b
        SET attendance_status = 'abandoned'
        FROM expired_reqs er
        WHERE b.id = er.booking_id
        RETURNING b.id
      )
      SELECT count(*) INTO v_expired_count FROM expired_reqs;

      RETURN jsonb_build_object(
        'success', true,
        'expired_count', v_expired_count,
        'message', format('%s unappealed no-show applications expired after 15 days.', v_expired_count)
      );
    END;
    $$;
  `);

  console.log('4. Updating rms_request_reschedule (2 Normal Self-Reschedules, 3rd to HR, Reattempt 1-Reschedule)...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_request_reschedule(p_booking_id uuid, p_new_slot_id uuid, p_reason text DEFAULT NULL::text)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_booking RECORD;
      v_cur_slot RECORD;
      v_new_slot RECORD;
      v_reschedule_cnt INT;
      v_is_reattempt BOOLEAN;
      v_slot_timestamp TIMESTAMPTZ;
      v_hours_until_slot NUMERIC;
      v_req_id UUID;
    BEGIN
      SELECT * INTO v_booking
      FROM public.rms_interview_bookings
      WHERE id = p_booking_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
      END IF;

      IF v_booking.attendance_status = 'rescheduled' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Booking has already been rescheduled');
      END IF;

      -- Get current slot details for time comparison
      SELECT * INTO v_cur_slot
      FROM public.rms_interview_slots
      WHERE id = v_booking.slot_id;

      -- Validate new slot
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

      v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0);
      v_is_reattempt := COALESCE(v_booking.is_reattempt, false);

      -- Check 24-hour window restriction
      IF v_cur_slot.slot_date IS NOT NULL AND v_cur_slot.slot_time IS NOT NULL THEN
        v_slot_timestamp := (v_cur_slot.slot_date::text || ' ' || v_cur_slot.slot_time::text)::timestamptz;
        v_hours_until_slot := EXTRACT(EPOCH FROM (v_slot_timestamp - NOW())) / 3600;
      ELSE
        v_hours_until_slot := 48;
      END IF;

      -- Rule 6, 7 & 10:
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
    $$;
  `);

  console.log('5. Deploying rms_review_no_show_request (HR/Admin approval & rejection)...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_review_no_show_request(
      p_request_id uuid,
      p_action text, -- 'approve' or 'reject'
      p_remarks text DEFAULT NULL::text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_req RECORD;
      v_reviewer_id UUID;
    BEGIN
      IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
      END IF;

      v_reviewer_id := auth.uid();

      SELECT * INTO v_req
      FROM public.rms_no_show_requests
      WHERE id = p_request_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Request not found');
      END IF;

      IF p_action = 'approve' THEN
        UPDATE public.rms_no_show_requests
        SET status = 'approved',
            reviewed_by = v_reviewer_id,
            reviewed_at = NOW(),
            review_notes = p_remarks,
            updated_at = NOW()
        WHERE id = p_request_id;

        -- Update booking flag so candidate can select replacement slot
        UPDATE public.rms_interview_bookings
        SET no_show_reattempt_approved = true,
            no_show_approved_by = v_reviewer_id,
            no_show_approved_at = NOW()
        WHERE id = v_req.booking_id;

        -- Reset application status to allow rebooking
        UPDATE public.rms_applications
        SET status = 'interview_scheduled',
            updated_at = NOW()
        WHERE id = v_req.application_id;

        RETURN jsonb_build_object(
          'success', true,
          'status', 'approved',
          'message', 'Candidate reattempt approved. Candidate may now select an available slot.'
        );
      ELSIF p_action = 'reject' THEN
        UPDATE public.rms_no_show_requests
        SET status = 'rejected',
            reviewed_by = v_reviewer_id,
            reviewed_at = NOW(),
            review_notes = p_remarks,
            updated_at = NOW()
        WHERE id = p_request_id;

        -- Mark application as rejected / interview closed
        UPDATE public.rms_applications
        SET status = 'rejected',
            updated_at = NOW()
        WHERE id = v_req.application_id;

        RETURN jsonb_build_object(
          'success', true,
          'status', 'rejected',
          'message', 'Candidate reattempt appeal rejected.'
        );
      ELSE
        RETURN jsonb_build_object('success', false, 'error', 'Invalid action. Must be approve or reject.');
      END IF;
    END;
    $$;
  `);

  console.log('6. Deploying rms_bulk_create_interview_slots...');
  await client.query(`
    CREATE OR REPLACE FUNCTION public.rms_bulk_create_interview_slots(
      p_job_posting_id uuid,
      p_dates text[], -- array of YYYY-MM-DD
      p_start_time text, -- e.g. '10:00'
      p_end_time text,   -- e.g. '17:00'
      p_duration_minutes int DEFAULT 20,
      p_buffer_minutes int DEFAULT 5,
      p_capacity int DEFAULT 1,
      p_mode text DEFAULT 'online',
      p_status text DEFAULT 'live',
      p_meeting_link text DEFAULT NULL
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_date_str text;
      v_curr_time time;
      v_slot_end time;
      v_end_time time;
      v_created_count int := 0;
      v_step_interval interval;
    BEGIN
      IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
      END IF;

      v_step_interval := (p_duration_minutes + p_buffer_minutes || ' minutes')::interval;
      v_end_time := p_end_time::time;

      FOREACH v_date_str IN ARRAY p_dates LOOP
        v_curr_time := p_start_time::time;

        WHILE (v_curr_time + (p_duration_minutes || ' minutes')::interval) <= v_end_time LOOP
          v_slot_end := (v_curr_time + (p_duration_minutes || ' minutes')::interval)::time;

          -- Avoid creating duplicate slots on same date/time
          IF NOT EXISTS (
            SELECT 1 FROM public.rms_interview_slots
            WHERE job_posting_id = p_job_posting_id
              AND slot_date = v_date_str::date
              AND slot_time = v_curr_time
          ) THEN
            INSERT INTO public.rms_interview_slots (
              job_posting_id,
              slot_date,
              slot_time,
              mode,
              capacity,
              booked_count,
              status,
              location_or_link,
              meeting_link,
              created_at
            ) VALUES (
              p_job_posting_id,
              v_date_str::date,
              v_curr_time,
              p_mode,
              p_capacity,
              0,
              p_status,
              p_meeting_link,
              p_meeting_link,
              NOW()
            );
            v_created_count := v_created_count + 1;
          END IF;

          v_curr_time := (v_curr_time + v_step_interval)::time;
        END LOOP;
      END LOOP;

      RETURN jsonb_build_object(
        'success', true,
        'created_count', v_created_count,
        'message', format('Successfully generated %s interview slots.', v_created_count)
      );
    END;
    $$;
  `);

  console.log('All Staging Database RPCs Updated Successfully!');
  await client.end();
}

run().catch(console.error);
