-- Rollback Migration for: 20261126001000_secure_booked_slot_candidate_read_access.sql
-- Description: Restores the original rms_slots_select policy on public.rms_interview_slots
-- Timestamp: 2026-11-26T00:22:00+05:30

BEGIN;

DROP POLICY IF EXISTS "rms_slots_select" ON public.rms_interview_slots;

CREATE POLICY "rms_slots_select"
ON public.rms_interview_slots
FOR SELECT
TO authenticated
USING (((status = ANY (ARRAY['available'::text, 'open'::text])) OR is_staff()));

COMMIT;
