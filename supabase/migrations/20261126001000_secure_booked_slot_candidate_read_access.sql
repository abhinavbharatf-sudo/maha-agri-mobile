-- Migration: 20261126001000_secure_booked_slot_candidate_read_access.sql
-- Description: Permit authenticated candidates to read their own booked interview slots even when status = 'full'
-- Security: Explicit non-recursive ownership chain: slots -> bookings -> applications -> candidate_profiles -> auth.uid()
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn) ONLY
-- Timestamp: 2026-11-26T00:22:00+05:30

BEGIN;

DROP POLICY IF EXISTS "rms_slots_select" ON public.rms_interview_slots;

CREATE POLICY "rms_slots_select"
ON public.rms_interview_slots
FOR SELECT
TO authenticated
USING (
  (status = ANY (ARRAY['available'::text, 'open'::text]))
  OR is_staff()
  OR EXISTS (
    SELECT 1
    FROM public.rms_interview_bookings b
    JOIN public.rms_applications a ON a.id = b.application_id
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE b.slot_id = rms_interview_slots.id
      AND cp.user_id = auth.uid()
  )
);

COMMIT;
