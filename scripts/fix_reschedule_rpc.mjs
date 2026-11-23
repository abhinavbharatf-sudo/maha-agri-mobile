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

  await client.query(`
    ALTER TABLE public.rms_interview_bookings 
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
  `);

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

  console.log('Added updated_at to rms_interview_bookings and refreshed rms_request_reschedule!');
  await client.end();
}

run().catch(console.error);
