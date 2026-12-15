-- Migration: 20261121213000_grant_rms_book_interview_slot_authenticated.sql
-- Description: Configure execute permissions and candidate ownership verification for rms_book_interview_slot.
--              Grants EXECUTE to anon, authenticated, service_role so Custom WhatsApp OTP candidate callers
--              can invoke the RPC, while internal function logic strictly enforces candidate identity and ownership.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'rms_book_interview_slot'
      AND pg_get_function_identity_arguments(p.oid) = 'p_application_id text, p_slot_id uuid, p_candidate_mobile text'
  ) THEN
    -- Revoke from generic public
    REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC;

    -- Grant EXECUTE to anon (for custom WhatsApp OTP candidate callers), authenticated, and service_role
    GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO anon, authenticated, service_role;
  END IF;
END $$;
