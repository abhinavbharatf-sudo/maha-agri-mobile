-- Rollback Script: Candidate Registration, Application Persistence & Interview Booking
-- Target Project: vlpschmvotaunsxcunnn (MAHA-AGRI STAGING)

-- 1. Drop added helper functions
DROP FUNCTION IF EXISTS public.rms_resolve_candidate_profile(text, text);
DROP FUNCTION IF EXISTS public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text);

-- 2. Restore policies if needed
DROP POLICY IF EXISTS "rms_candidates_anon_select" ON public.rms_candidate_profiles;
DROP POLICY IF EXISTS "rms_applications_anon_select" ON public.rms_applications;
