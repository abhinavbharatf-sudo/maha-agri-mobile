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
    CREATE OR REPLACE FUNCTION public.rms_bulk_create_interview_slots(
      p_job_posting_id uuid,
      p_dates text[], -- array of YYYY-MM-DD
      p_start_time text, -- e.g. '10:00'
      p_end_time text,   -- e.g. '17:00'
      p_duration_minutes int DEFAULT 20,
      p_buffer_minutes int DEFAULT 5,
      p_capacity int DEFAULT 1,
      p_mode text DEFAULT 'online',
      p_status text DEFAULT 'open',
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
      v_actual_status text;
    BEGIN
      IF NOT public.is_staff() AND current_user != 'postgres' AND session_user != 'postgres' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Staff role required.');
      END IF;

      -- Map status to allowed enum values: 'open', 'full', 'cancelled', 'completed'
      IF lower(p_status) IN ('live', 'open', 'active') THEN
        v_actual_status := 'open';
      ELSIF lower(p_status) IN ('draft', 'cancelled', 'unpublished') THEN
        v_actual_status := 'cancelled';
      ELSE
        v_actual_status := 'open';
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
              v_actual_status,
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
        'status', v_actual_status,
        'message', format('Successfully generated %s interview slots.', v_created_count)
      );
    END;
    $$;
  `);

  console.log('rms_bulk_create_interview_slots status mapping updated successfully!');
  await client.end();
}

run().catch(console.error);
