-- ============================================================================
-- MAHA-AGRI RMS: Security Hardening — Remove Direct Candidate Payment Inserts
-- Prevents offline/manual payment reference spoofing or direct PostgREST
-- inserts into rms_payments and rms_payment_receipts. All payment orders,
-- gateway verification, and Admin fee waivers must execute server-side via
-- NestJS RmsPaymentService (service_role / privileged backend connection).
-- ============================================================================

DROP POLICY IF EXISTS "rms_payments_insert_own" ON public.rms_payments;
DROP POLICY IF EXISTS "rms_receipts_insert" ON public.rms_payment_receipts;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'rms_payments'
  ) THEN
    REVOKE INSERT ON public.rms_payments FROM anon, authenticated;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'rms_payment_receipts'
  ) THEN
    REVOKE INSERT ON public.rms_payment_receipts FROM anon, authenticated;
  END IF;
END
$$;
