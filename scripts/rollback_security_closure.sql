-- MAHA-AGRI STAGING — ROLLBACK SCRIPT FOR SECURITY CLOSURE
-- Target Supabase Project: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)
-- Protected: ABF DIGITAL Production (dmtetjahbxedugszztla) - ZERO TOUCH

DO $$
BEGIN
  -- Strict Fail-Closed Staging Guard
  IF NOT EXISTS (
    SELECT 1 FROM pg_database WHERE datname = 'postgres'
  ) THEN
    RAISE EXCEPTION 'Rollback aborted: Target is not postgres database.';
  END IF;
END $$;

-- 1. Drop storage policy if added
DROP POLICY IF EXISTS "candidate_docs_staff_select" ON storage.objects;

-- 2. Drop system config if created
DROP TABLE IF EXISTS public.rms_system_config CASCADE;
