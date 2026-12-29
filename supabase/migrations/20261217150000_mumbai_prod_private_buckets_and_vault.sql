-- ============================================================================
-- Migration: 20261217150000_mumbai_prod_private_buckets_and_vault.sql
-- Purpose: Enable essential extensions (postgis, pg_cron, pg_net), provision all
--          private storage buckets with strict RLS policies, and seed CSPRNG
--          Aadhaar HMAC key in Supabase Vault if absent.
-- Target:  Authorized Mumbai targets (ehqpudikkkedgmsvycks / vlpschmvotaunsxcunnn)
--          Strictly blocks quarantined project dmtetjahbxedugszztla.
-- ============================================================================

DO $$
DECLARE
  v_ref text;
BEGIN
  SELECT value INTO v_ref
  FROM public.rms_system_config
  WHERE key = 'active_project_ref';

  IF v_ref = 'dmtetjahbxedugszztla' OR (v_ref IS NOT NULL AND v_ref NOT IN ('ehqpudikkkedgmsvycks', 'vlpschmvotaunsxcunnn')) THEN
    RAISE EXCEPTION 'SAFETY ABORT: active_project_ref (%) is not authorized.', v_ref;
  END IF;
END $$;

-- 1. Ensure essential extensions exist
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 2. Provision all Private Storage Buckets (NEVER public)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'candidate-docs',
    'candidate-docs',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'candidate-documents',
    'candidate-documents',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
  ),
  (
    'appointment-letters',
    'appointment-letters',
    false,
    10485760,
    ARRAY['application/pdf']
  ),
  (
    'grievance-attachments',
    'grievance-attachments',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'job-postings',
    'job-postings',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'soil-reports',
    'soil-reports',
    false,
    10485760,
    ARRAY['application/pdf','text/csv','application/json']
  ),
  (
    'health-cards',
    'health-cards',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'workforce-identity',
    'workforce-identity',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'certificates',
    'certificates',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp']
  ),
  (
    'vault-files',
    'vault-files',
    false,
    10485760,
    ARRAY['application/pdf','image/jpeg','image/png','image/webp','text/csv','application/json','text/plain']
  )
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Strict Private Storage RLS Policies for sensitive non-public buckets
--    - appointment-letters: Admin/HR manage; candidates read ONLY own folder auth.uid()
--    - grievance-attachments: Candidates upload/read own folder; Admin/HR read all
--    - job-postings, workforce-identity, health-cards, soil-reports, certificates, vault-files: Admin/Staff managed, never public/anon

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'appointment_letters_owner_select'
  ) THEN
    CREATE POLICY "appointment_letters_owner_select"
      ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'appointment-letters'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_hr_or_admin())
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'appointment_letters_admin_write'
  ) THEN
    CREATE POLICY "appointment_letters_admin_write"
      ON storage.objects FOR ALL TO authenticated
      USING (bucket_id = 'appointment-letters' AND public.is_hr_or_admin())
      WITH CHECK (bucket_id = 'appointment-letters' AND public.is_hr_or_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'grievance_attachments_owner_insert'
  ) THEN
    CREATE POLICY "grievance_attachments_owner_insert"
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'grievance-attachments'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'grievance_attachments_owner_select'
  ) THEN
    CREATE POLICY "grievance_attachments_owner_select"
      ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'grievance-attachments'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_hr_or_admin())
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_buckets_admin_manage'
  ) THEN
    CREATE POLICY "private_buckets_admin_manage"
      ON storage.objects FOR ALL TO authenticated
      USING (
        bucket_id IN ('candidate-documents', 'job-postings', 'soil-reports', 'health-cards', 'workforce-identity', 'certificates', 'vault-files')
        AND public.is_admin()
      )
      WITH CHECK (
        bucket_id IN ('candidate-documents', 'job-postings', 'soil-reports', 'health-cards', 'workforce-identity', 'certificates', 'vault-files')
        AND public.is_admin()
      );
  END IF;
END $$;

-- 4. Seed CSPRNG Aadhaar HMAC secret in Supabase Vault if missing (never hardcoded)
DO $$
DECLARE
  v_exists boolean := false;
BEGIN
  IF to_regclass('vault.secrets') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM vault.secrets WHERE name = 'aadhaar_hmac_key_v1'
    ) INTO v_exists;

    IF NOT v_exists THEN
      PERFORM vault.create_secret(
        encode(extensions.gen_random_bytes(32), 'hex'),
        'aadhaar_hmac_key_v1',
        'Auto-generated CSPRNG key for Aadhaar HMAC v1'
      );
    END IF;
  END IF;
END $$;
