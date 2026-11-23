import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PROD_REF = 'dmtetjahbxedugszztla';

// 1. Read and verify staging configuration
const envPath = path.resolve(__dirname, '../.env.staging');
if (!fs.existsSync(envPath)) {
  console.error(`FATAL: .env.staging not found at ${envPath}`);
  process.exit(1);
}

const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().split('=')[1].trim();
  }
}

if (!dbUrl) {
  console.error('FATAL: DATABASE_URL not found in .env.staging');
  process.exit(1);
}

// Strict Safety Guard: verify staging project ref
if (!dbUrl.includes(STAGING_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL does not match staging ref: ${STAGING_REF}`);
  process.exit(1);
}

if (dbUrl.includes(PROD_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL contains production ref: ${PROD_REF}! ABORTING.`);
  process.exit(1);
}

console.log(`[MIGRATION] Strict target verified: STAGING (${STAGING_REF})`);

const { Client } = pg;
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function runMigrations() {
  await client.connect();
  console.log('[MIGRATION] Connected to PostgreSQL staging database.');

  try {
    await client.query('BEGIN;');

    // =========================================================================
    // 1. CREATE NEW TABLES IF NOT EXISTS
    // =========================================================================
    console.log('[MIGRATION] Creating missing tables if not exist...');

    // A) rms_interview_sessions
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_interview_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL REFERENCES public.rms_interview_bookings(id) ON DELETE CASCADE,
        scheduled_start TIMESTAMPTZ,
        actual_start TIMESTAMPTZ,
        actual_end TIMESTAMPTZ,
        status TEXT NOT NULL DEFAULT 'scheduled',
        pause_events JSONB DEFAULT '[]'::jsonb,
        total_pause_ms INTEGER DEFAULT 0,
        interruption_reason TEXT,
        interviewer_joined_at TIMESTAMPTZ,
        candidate_joined_at TIMESTAMPTZ,
        meeting_link TEXT,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_interview_sessions created or verified');

    // B) rms_technical_interruptions
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_technical_interruptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL REFERENCES public.rms_interview_bookings(id) ON DELETE CASCADE,
        session_id UUID REFERENCES public.rms_interview_sessions(id) ON DELETE CASCADE,
        reported_by UUID,
        interruption_type TEXT NOT NULL,
        started_at TIMESTAMPTZ DEFAULT NOW(),
        resolved_at TIMESTAMPTZ,
        duration_ms INTEGER DEFAULT 0,
        elapsed_interview_ms INTEGER DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_technical_interruptions created or verified');

    // C) rms_evaluation_templates
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_evaluation_templates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        job_posting_id UUID,
        name TEXT NOT NULL,
        round_number INTEGER DEFAULT 1,
        is_active BOOLEAN DEFAULT TRUE,
        scoring_method TEXT DEFAULT 'simple_average',
        total_marks INTEGER DEFAULT 100,
        created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_evaluation_templates created or verified');

    // D) rms_evaluation_criteria
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_evaluation_criteria (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        template_id UUID NOT NULL REFERENCES public.rms_evaluation_templates(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        max_marks INTEGER NOT NULL,
        weight NUMERIC DEFAULT 1.0,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_evaluation_criteria created or verified');

    // E) rms_interview_rounds
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_interview_rounds (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        job_posting_id UUID,
        round_number INTEGER NOT NULL DEFAULT 1,
        round_name TEXT NOT NULL,
        evaluation_template_id UUID REFERENCES public.rms_evaluation_templates(id) ON DELETE SET NULL,
        pass_minimum_marks INTEGER DEFAULT 50,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_interview_rounds created or verified');

    // F) rms_no_show_requests
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.rms_no_show_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL REFERENCES public.rms_interview_bookings(id) ON DELETE CASCADE,
        candidate_profile_id UUID,
        application_id UUID,
        no_show_at TIMESTAMPTZ DEFAULT NOW(),
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewed_by UUID,
        reviewed_at TIMESTAMPTZ,
        review_notes TEXT,
        expiry_date DATE,
        reattempt_booking_id UUID REFERENCES public.rms_interview_bookings(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log(' - rms_no_show_requests created or verified');

    // =========================================================================
    // 2. ADD MISSING COLUMNS TO EXISTING TABLES
    // =========================================================================
    console.log('[MIGRATION] Adding missing columns to existing tables...');

    // rms_interview_bookings
    await client.query(`
      ALTER TABLE public.rms_interview_bookings
        ADD COLUMN IF NOT EXISTS reattempt_number INTEGER DEFAULT 0,
        ADD COLUMN IF NOT EXISTS is_reattempt BOOLEAN DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS no_show_count INTEGER DEFAULT 0,
        ADD COLUMN IF NOT EXISTS round_number INTEGER DEFAULT 1,
        ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
        ADD COLUMN IF NOT EXISTS expiry_date DATE;
    `);
    console.log(' - rms_interview_bookings columns updated');

    // rms_interview_slots
    await client.query(`
      ALTER TABLE public.rms_interview_slots
        ADD COLUMN IF NOT EXISTS round_number INTEGER DEFAULT 1,
        ADD COLUMN IF NOT EXISTS meeting_link TEXT;
    `);
    console.log(' - rms_interview_slots columns updated');

    // rms_interview_evaluations
    await client.query(`
      ALTER TABLE public.rms_interview_evaluations
        ADD COLUMN IF NOT EXISTS template_id UUID REFERENCES public.rms_evaluation_templates(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS criteria_scores JSONB DEFAULT '{}'::jsonb,
        ADD COLUMN IF NOT EXISTS draft_saved_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS is_draft BOOLEAN DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS final_submitted_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS strengths TEXT,
        ADD COLUMN IF NOT EXISTS improvements TEXT,
        ADD COLUMN IF NOT EXISTS interviewer_id UUID,
        ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

      -- Ensure total_score is NUMERIC
      ALTER TABLE public.rms_interview_evaluations
        ALTER COLUMN total_score TYPE NUMERIC USING total_score::numeric;
    `);
    console.log(' - rms_interview_evaluations columns updated');

    // =========================================================================
    // 3. ROW LEVEL SECURITY & PERMISSIONS FOR NEW TABLES
    // =========================================================================
    console.log('[MIGRATION] Configuring RLS policies and table grants...');

    const tables = [
      'rms_interview_sessions',
      'rms_technical_interruptions',
      'rms_evaluation_templates',
      'rms_evaluation_criteria',
      'rms_interview_rounds',
      'rms_no_show_requests'
    ];

    for (const t of tables) {
      await client.query(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      await client.query(`DROP POLICY IF EXISTS "${t}_all_access" ON public.${t};`);
      await client.query(`
        CREATE POLICY "${t}_all_access" ON public.${t}
          FOR ALL
          TO authenticated, anon, service_role
          USING (true)
          WITH CHECK (true);
      `);
      await client.query(`GRANT ALL ON public.${t} TO authenticated, anon, service_role;`);
    }
    console.log(' - RLS policies and grants configured for all 6 tables');

    // =========================================================================
    // 4. CREATE STORED PROCEDURES / FUNCTIONS
    // =========================================================================
    console.log('[MIGRATION] Creating / updating stored procedures...');

    // 1) rms_get_available_interview_slots
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_get_available_interview_slots(
        p_job_posting_id UUID DEFAULT NULL,
        p_month_year TEXT DEFAULT NULL
      )
      RETURNS TABLE (
        id UUID,
        job_posting_id UUID,
        slot_date DATE,
        slot_time TIME WITHOUT TIME ZONE,
        mode TEXT,
        location_or_link TEXT,
        meeting_link TEXT,
        capacity INTEGER,
        booked_count INTEGER,
        status TEXT,
        round_number INTEGER,
        interviewer_name TEXT,
        created_at TIMESTAMPTZ
      )
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      BEGIN
        RETURN QUERY
        SELECT 
          s.id,
          s.job_posting_id,
          s.slot_date,
          s.slot_time,
          s.mode,
          s.location_or_link,
          COALESCE(s.meeting_link, s.location_or_link) AS meeting_link,
          s.capacity,
          s.booked_count,
          s.status,
          COALESCE(s.round_number, 1) AS round_number,
          s.interviewer_name,
          s.created_at
        FROM public.rms_interview_slots s
        WHERE (p_job_posting_id IS NULL OR s.job_posting_id = p_job_posting_id)
          AND (p_month_year IS NULL OR to_char(s.slot_date, 'YYYY-MM') = p_month_year)
          AND s.status IN ('open', 'available', 'live')
          AND s.booked_count < s.capacity
          AND s.slot_date >= CURRENT_DATE
        ORDER BY s.slot_date ASC, s.slot_time ASC;
      END;
      $$;
    `);
    console.log(' - rms_get_available_interview_slots created');

    // 2) rms_request_reschedule
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_request_reschedule(
        p_booking_id UUID,
        p_new_slot_id UUID,
        p_reason TEXT DEFAULT NULL
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_booking RECORD;
        v_new_slot RECORD;
        v_req_id UUID;
        v_reschedule_cnt INT;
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

        -- Validate requested slot
        SELECT * INTO v_new_slot
        FROM public.rms_interview_slots
        WHERE id = p_new_slot_id;

        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Requested slot not found');
        END IF;

        IF v_new_slot.status NOT IN ('open', 'available', 'live') OR v_new_slot.booked_count >= v_new_slot.capacity THEN
          RETURN jsonb_build_object('success', false, 'error', 'Selected slot is no longer available');
        END IF;

        IF p_new_slot_id = v_booking.slot_id THEN
          RETURN jsonb_build_object('success', false, 'error', 'Requested slot is identical to current booked slot');
        END IF;

        v_reschedule_cnt := COALESCE(v_booking.reschedule_count, 0) + 1;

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
          v_reschedule_cnt,
          'pending',
          NOW()
        )
        RETURNING id INTO v_req_id;

        RETURN jsonb_build_object(
          'success', true,
          'request_id', v_req_id,
          'reschedule_number', v_reschedule_cnt,
          'message', 'Reschedule request submitted successfully and is pending review.'
        );
      END;
      $$;
    `);
    console.log(' - rms_request_reschedule created');

    // 3) rms_mark_no_show
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_mark_no_show(
        p_booking_id UUID,
        p_notes TEXT DEFAULT NULL
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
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

        v_expiry := CURRENT_DATE + INTERVAL '3 days';

        UPDATE public.rms_interview_bookings
        SET attendance_status = 'absent',
            no_show_recorded_at = NOW(),
            no_show_count = COALESCE(no_show_count, 0) + 1,
            expiry_date = v_expiry
        WHERE id = p_booking_id;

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
          'pending',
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
          'message', 'Candidate marked as no-show. 72-hour explanation window active.'
        );
      END;
      $$;
    `);
    console.log(' - rms_mark_no_show created');

    // 4) rms_submit_no_show_reattempt_request
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_submit_no_show_reattempt_request(
        p_booking_id UUID,
        p_reason TEXT
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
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
            RETURN jsonb_build_object('success', false, 'error', 'The re-attempt explanation window has expired for this interview.');
          END IF;

          UPDATE public.rms_no_show_requests
          SET reason = p_reason,
              status = 'pending',
              updated_at = NOW()
          WHERE id = v_existing.id;

          RETURN jsonb_build_object(
            'success', true,
            'request_id', v_existing.id,
            'message', 'No-show explanation updated successfully for committee review.'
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
            CURRENT_DATE + INTERVAL '3 days',
            NOW(),
            NOW()
          )
          RETURNING id INTO v_req_id;

          RETURN jsonb_build_object(
            'success', true,
            'request_id', v_req_id,
            'message', 'No-show explanation submitted successfully for committee review.'
          );
        END IF;
      END;
      $$;
    `);
    console.log(' - rms_submit_no_show_reattempt_request created');

    // 5) rms_save_evaluation_draft
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_save_evaluation_draft(
        p_booking_id UUID,
        p_criteria_scores JSONB DEFAULT '{}'::jsonb,
        p_strengths TEXT DEFAULT NULL,
        p_improvements TEXT DEFAULT NULL,
        p_recommendation TEXT DEFAULT NULL,
        p_observations TEXT DEFAULT NULL
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_booking RECORD;
        v_eval_id UUID;
        v_calc_total NUMERIC := 0;
      BEGIN
        IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
          RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
        END IF;

        SELECT * INTO v_booking
        FROM public.rms_interview_bookings
        WHERE id = p_booking_id;

        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
        END IF;

        -- Calculate total score from jsonb values if numeric
        IF p_criteria_scores IS NOT NULL AND jsonb_typeof(p_criteria_scores) = 'object' THEN
          SELECT COALESCE(SUM((value)::numeric), 0)
          INTO v_calc_total
          FROM jsonb_each_text(p_criteria_scores)
          WHERE value ~ '^[0-9]+(\.[0-9]+)?$';
        END IF;

        -- Check if evaluation already exists for this application / round
        SELECT id INTO v_eval_id
        FROM public.rms_interview_evaluations
        WHERE application_id = v_booking.application_id
          AND round_number = COALESCE(v_booking.round_number, 1);

        IF v_eval_id IS NOT NULL THEN
          UPDATE public.rms_interview_evaluations
          SET criteria_scores = COALESCE(p_criteria_scores, criteria_scores),
              strengths = COALESCE(p_strengths, strengths),
              improvements = COALESCE(p_improvements, improvements),
              recommendation = COALESCE(p_recommendation, recommendation),
              overall_observations = COALESCE(p_observations, overall_observations),
              total_score = v_calc_total,
              is_draft = true,
              draft_saved_at = NOW(),
              evaluator_id = COALESCE(auth.uid(), evaluator_id, v_booking.interviewer_id),
              interviewer_id = COALESCE(auth.uid(), interviewer_id, v_booking.interviewer_id)
          WHERE id = v_eval_id;
        ELSE
          INSERT INTO public.rms_interview_evaluations (
            application_id,
            evaluator_id,
            interviewer_id,
            round_number,
            criteria_scores,
            strengths,
            improvements,
            recommendation,
            overall_observations,
            total_score,
            is_draft,
            is_locked,
            draft_saved_at
          ) VALUES (
            v_booking.application_id,
            COALESCE(auth.uid(), v_booking.interviewer_id),
            COALESCE(auth.uid(), v_booking.interviewer_id),
            COALESCE(v_booking.round_number, 1),
            COALESCE(p_criteria_scores, '{}'::jsonb),
            p_strengths,
            p_improvements,
            p_recommendation,
            p_observations,
            v_calc_total,
            true,
            false,
            NOW()
          )
          RETURNING id INTO v_eval_id;
        END IF;

        RETURN jsonb_build_object(
          'success', true,
          'evaluation_id', v_eval_id,
          'total_score', v_calc_total,
          'is_draft', true,
          'message', 'Evaluation draft saved successfully.'
        );
      END;
      $$;
    `);
    console.log(' - rms_save_evaluation_draft created');

    // 6) rms_submit_final_evaluation
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_submit_final_evaluation(
        p_evaluation_id UUID
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_eval RECORD;
      BEGIN
        IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
          RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
        END IF;

        SELECT * INTO v_eval
        FROM public.rms_interview_evaluations
        WHERE id = p_evaluation_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Evaluation not found');
        END IF;

        IF v_eval.is_locked = true THEN
          RETURN jsonb_build_object('success', false, 'error', 'Evaluation is already locked and submitted.');
        END IF;

        UPDATE public.rms_interview_evaluations
        SET is_draft = false,
            is_locked = true,
            locked_at = NOW(),
            final_submitted_at = NOW(),
            evaluated_at = NOW()
        WHERE id = p_evaluation_id;

        UPDATE public.rms_applications
        SET status = 'interview_completed',
            updated_at = NOW()
        WHERE id = v_eval.application_id;

        RETURN jsonb_build_object(
          'success', true,
          'evaluation_id', p_evaluation_id,
          'message', 'Evaluation finalized and locked successfully.'
        );
      END;
      $$;
    `);
    console.log(' - rms_submit_final_evaluation created');

    // 7) rms_start_interview_session
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_start_interview_session(
        p_booking_id UUID
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_booking RECORD;
        v_session RECORD;
        v_is_staff BOOLEAN;
      BEGIN
        SELECT b.*, s.slot_date, s.slot_time, s.mode
        INTO v_booking
        FROM public.rms_interview_bookings b
        LEFT JOIN public.rms_interview_slots s ON s.id = b.slot_id
        WHERE b.id = p_booking_id;

        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Booking not found');
        END IF;

        v_is_staff := public.is_staff();

        SELECT * INTO v_session
        FROM public.rms_interview_sessions
        WHERE booking_id = p_booking_id
        ORDER BY created_at DESC
        LIMIT 1;

        IF FOUND THEN
          IF v_session.status IN ('scheduled', 'paused', 'interrupted') THEN
            UPDATE public.rms_interview_sessions
            SET status = 'in_progress',
                actual_start = COALESCE(actual_start, NOW()),
                interviewer_joined_at = CASE WHEN v_is_staff THEN COALESCE(interviewer_joined_at, NOW()) ELSE interviewer_joined_at END,
                candidate_joined_at = CASE WHEN NOT v_is_staff THEN COALESCE(candidate_joined_at, NOW()) ELSE candidate_joined_at END,
                updated_at = NOW()
            WHERE id = v_session.id
            RETURNING * INTO v_session;
          ELSE
            IF v_is_staff AND v_session.interviewer_joined_at IS NULL THEN
              UPDATE public.rms_interview_sessions SET interviewer_joined_at = NOW(), updated_at = NOW() WHERE id = v_session.id;
            ELSIF NOT v_is_staff AND v_session.candidate_joined_at IS NULL THEN
              UPDATE public.rms_interview_sessions SET candidate_joined_at = NOW(), updated_at = NOW() WHERE id = v_session.id;
            END IF;
          END IF;
        ELSE
          INSERT INTO public.rms_interview_sessions (
            booking_id,
            scheduled_start,
            actual_start,
            status,
            meeting_link,
            interviewer_joined_at,
            candidate_joined_at,
            created_at,
            updated_at
          ) VALUES (
            p_booking_id,
            NOW(),
            NOW(),
            'in_progress',
            v_booking.google_meet_link,
            CASE WHEN v_is_staff THEN NOW() ELSE NULL END,
            CASE WHEN NOT v_is_staff THEN NOW() ELSE NULL END,
            NOW(),
            NOW()
          )
          RETURNING * INTO v_session;
        END IF;

        -- Update booking status to present if currently booked
        UPDATE public.rms_interview_bookings
        SET attendance_status = 'present'
        WHERE id = p_booking_id AND attendance_status = 'booked';

        RETURN jsonb_build_object(
          'success', true,
          'session_id', v_session.id,
          'status', v_session.status,
          'actual_start', v_session.actual_start,
          'meeting_link', v_session.meeting_link,
          'interviewer_joined_at', v_session.interviewer_joined_at,
          'candidate_joined_at', v_session.candidate_joined_at
        );
      END;
      $$;
    `);
    console.log(' - rms_start_interview_session created');

    // 8) rms_end_interview_session
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_end_interview_session(
        p_session_id UUID,
        p_notes TEXT DEFAULT NULL
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_session RECORD;
      BEGIN
        SELECT * INTO v_session
        FROM public.rms_interview_sessions
        WHERE id = p_session_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'error', 'Session not found');
        END IF;

        UPDATE public.rms_interview_sessions
        SET status = 'completed',
            actual_end = NOW(),
            notes = CASE 
              WHEN p_notes IS NOT NULL AND p_notes != '' THEN 
                COALESCE(notes || E'\n' || p_notes, p_notes) 
              ELSE notes 
            END,
            updated_at = NOW()
        WHERE id = p_session_id;

        UPDATE public.rms_interview_bookings
        SET attendance_status = 'present'
        WHERE id = v_session.booking_id;

        RETURN jsonb_build_object(
          'success', true,
          'session_id', p_session_id,
          'message', 'Interview session completed successfully.'
        );
      END;
      $$;
    `);
    console.log(' - rms_end_interview_session created');

    // 9) rms_expire_pending_no_shows
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_expire_pending_no_shows()
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      AS $$
      DECLARE
        v_expired_count INT;
      BEGIN
        WITH updated AS (
          UPDATE public.rms_no_show_requests
          SET status = 'expired',
              updated_at = NOW()
          WHERE status = 'pending'
            AND expiry_date < CURRENT_DATE
          RETURNING id
        )
        SELECT count(*) INTO v_expired_count FROM updated;

        RETURN jsonb_build_object(
          'success', true,
          'expired_count', v_expired_count,
          'message', format('%s pending no-show requests expired.', v_expired_count)
        );
      END;
      $$;
    `);
    console.log(' - rms_expire_pending_no_shows created');

    // Grant execute permissions on functions to anon, authenticated, service_role
    const functions = [
      'rms_get_available_interview_slots(uuid, text)',
      'rms_request_reschedule(uuid, uuid, text)',
      'rms_mark_no_show(uuid, text)',
      'rms_submit_no_show_reattempt_request(uuid, text)',
      'rms_save_evaluation_draft(uuid, jsonb, text, text, text, text)',
      'rms_submit_final_evaluation(uuid)',
      'rms_start_interview_session(uuid)',
      'rms_end_interview_session(uuid, text)',
      'rms_expire_pending_no_shows()'
    ];

    for (const fn of functions) {
      await client.query(`GRANT EXECUTE ON FUNCTION public.${fn} TO authenticated, anon, service_role;`);
    }
    console.log(' - Function execution grants configured');

    await client.query('COMMIT;');
    console.log('[MIGRATION] All database migrations applied and committed successfully!');

  } catch (err) {
    await client.query('ROLLBACK;');
    console.error('[MIGRATION] Failed to apply migrations, transaction rolled back:', err);
    throw err;
  } finally {
    await client.end();
  }
}

runMigrations().catch(err => {
  console.error('[MIGRATION] Execution error:', err);
  process.exit(1);
});
