-- ROLLBACK SCRIPT FOR FINAL SECURITY HARDENING
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)
-- Generated at: 2026-11-12T08:26:15.239Z

BEGIN;

-- 1. Revert anon table grants
GRANT SELECT ON public.rms_candidate_profiles TO anon;
GRANT SELECT ON public.rms_applications TO anon;
GRANT SELECT ON public.rms_interview_bookings TO anon;

-- 2. Re-create previous anon policies if needed
DROP POLICY IF EXISTS "rms_candidates_anon_select" ON public.rms_candidate_profiles;
CREATE POLICY "rms_candidates_anon_select" ON public.rms_candidate_profiles FOR SELECT TO anon USING (true);

DROP POLICY IF EXISTS "rms_applications_anon_select" ON public.rms_applications;
CREATE POLICY "rms_applications_anon_select" ON public.rms_applications FOR SELECT TO anon USING (true);

DROP POLICY IF EXISTS "rms_bookings_anon_select" ON public.rms_interview_bookings;
CREATE POLICY "rms_bookings_anon_select" ON public.rms_interview_bookings FOR SELECT TO anon USING (true);

-- 3. Re-create permissive authenticated policies if needed
DROP POLICY IF EXISTS "rms_applications_staff_select" ON public.rms_applications;
DROP POLICY IF EXISTS "rms_applications_staff_update" ON public.rms_applications;
CREATE POLICY "rms_applications_hr_select" ON public.rms_applications FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_applications_hr_update" ON public.rms_applications FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "rms_docs_staff_select" ON public.rms_candidate_documents;
DROP POLICY IF EXISTS "rms_docs_staff_update" ON public.rms_candidate_documents;
CREATE POLICY "rms_docs_hr_select" ON public.rms_candidate_documents FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_docs_hr_update" ON public.rms_candidate_documents FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "rms_payments_staff_select" ON public.rms_payments;
DROP POLICY IF EXISTS "rms_payments_staff_update" ON public.rms_payments;
CREATE POLICY "rms_payments_hr_select" ON public.rms_payments FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_payments_hr_update" ON public.rms_payments FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 4. Re-grant RPC execute to anon
GRANT EXECUTE ON FUNCTION public.rms_resolve_candidate_profile(text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO anon;

COMMIT;
