-- =============================================================================
-- Migration Rollback: rollback_20261129000000_exclusive_district_business_partner_module.sql
-- Description: Reversible rollback for Exclusive District Business Partner module
-- Target: MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_edbp_validate_application_submission ON public.edbp_applications;
DROP FUNCTION IF EXISTS public.edbp_validate_application_submission() CASCADE;

DROP TRIGGER IF EXISTS trg_edbp_enforce_acceptance_integrity ON public.edbp_information_acceptances;
DROP FUNCTION IF EXISTS public.edbp_enforce_acceptance_integrity() CASCADE;

DROP FUNCTION IF EXISTS public.edbp_verify_payment_webhook(text, text, text, text, jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.edbp_book_meeting_slot(uuid, uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public.is_edbp_staff() CASCADE;
DROP FUNCTION IF EXISTS public.is_edbp_management() CASCADE;

DROP TABLE IF EXISTS public.edbp_workflow_audit_logs CASCADE;
DROP TABLE IF EXISTS public.edbp_payment_webhook_events CASCADE;
DROP TABLE IF EXISTS public.edbp_onboarding_tasks CASCADE;
DROP TABLE IF EXISTS public.edbp_payments CASCADE;
DROP TABLE IF EXISTS public.edbp_documents CASCADE;
DROP TABLE IF EXISTS public.edbp_evaluations CASCADE;
DROP TABLE IF EXISTS public.edbp_meeting_bookings CASCADE;
DROP TABLE IF EXISTS public.edbp_meeting_slots CASCADE;
DROP TABLE IF EXISTS public.edbp_applications CASCADE;
DROP TABLE IF EXISTS public.edbp_information_acceptances CASCADE;
DROP TABLE IF EXISTS public.edbp_district_capacities CASCADE;

COMMIT;
