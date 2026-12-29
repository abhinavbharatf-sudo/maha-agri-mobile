-- ============================================================================
-- Migration: 20261204010000_rms_hr_controlled_interview_workflow.sql
-- Scope: Isolated HR-Controlled Per-Job Interview Workflow (Mode A vs Mode B)
-- Security Fixes Included:
--   GAP-01: Protect rms_applications workflow/screening/invitation/status columns
--           against direct candidate self-UPDATE under rms_applications_update_own
--   GAP-02: Sync workflow_mode_at_submission, effective_workflow_mode & screening_status
--           on BOTH INSERT and draft -> non-draft UPDATE transitions
--   GAP-03: Restrict rms_confirm_interview_invitation_delivery strictly to service_role/postgres
--   GAP-04: Restrict rms_book_interview_slot screening bypass strictly to HR/Admin
--   GAP-06: Record candidate in-app notifications in public.notifications
--   Hydration: Return workflow/screening/invitation fields in rms_resolve_candidate_application
-- ============================================================================

BEGIN;

-- ── 1. Job Posting Workflow Mode & Mode Switch Audit Trail ───────────────────
ALTER TABLE public.rms_job_postings
  ADD COLUMN IF NOT EXISTS interview_workflow_mode text NOT NULL DEFAULT 'hr_screening',
  ADD COLUMN IF NOT EXISTS mode_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS mode_updated_by uuid REFERENCES auth.users(id);

ALTER TABLE public.rms_job_postings
  DROP CONSTRAINT IF EXISTS rms_job_postings_interview_workflow_mode_check;

ALTER TABLE public.rms_job_postings
  ADD CONSTRAINT rms_job_postings_interview_workflow_mode_check
  CHECK (interview_workflow_mode IN ('hr_screening', 'direct_interview'));

-- Preserve historical active/published postings on Direct Interview mode
UPDATE public.rms_job_postings
SET interview_workflow_mode = 'direct_interview'
WHERE status IN ('published', 'coming_soon', 'applications_closed', 'filled')
  AND mode_updated_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rms_job_recruitment_mode_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_posting_id uuid NOT NULL REFERENCES public.rms_job_postings(id) ON DELETE CASCADE,
  changed_by uuid REFERENCES auth.users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  old_mode text NOT NULL CHECK (old_mode IN ('hr_screening', 'direct_interview')),
  new_mode text NOT NULL CHECK (new_mode IN ('hr_screening', 'direct_interview')),
  apply_scope text NOT NULL CHECK (apply_scope IN ('new_only', 'new_and_eligible_unprocessed')),
  reason text,
  affected_count integer NOT NULL DEFAULT 0
);

ALTER TABLE public.rms_job_recruitment_mode_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rms_job_mode_audit_staff_select" ON public.rms_job_recruitment_mode_audit;
CREATE POLICY "rms_job_mode_audit_staff_select" ON public.rms_job_recruitment_mode_audit
  FOR SELECT TO authenticated
  USING (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff());
REVOKE ALL ON public.rms_job_recruitment_mode_audit FROM PUBLIC, anon;
GRANT SELECT ON public.rms_job_recruitment_mode_audit TO authenticated;
GRANT ALL ON public.rms_job_recruitment_mode_audit TO service_role;

-- S-04 Security Fix: Replace overly broad `rms_job_postings_auth_all` policy (`USING true / WITH CHECK true`)
-- so candidates and non-HR staff can NEVER mutate `interview_workflow_mode` or job rows directly.
DROP POLICY IF EXISTS "rms_job_postings_auth_all" ON public.rms_job_postings;
DROP POLICY IF EXISTS "rms_job_postings_staff_select" ON public.rms_job_postings;
DROP POLICY IF EXISTS "rms_job_postings_hr_admin_write" ON public.rms_job_postings;

CREATE POLICY "rms_job_postings_staff_select" ON public.rms_job_postings
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_hr_or_admin()
    OR public.is_staff()
    OR (
      COALESCE(is_trashed, false) = false
      AND status IN ('published', 'coming_soon', 'applications_closed', 'filled')
    )
  );

CREATE POLICY "rms_job_postings_hr_admin_write" ON public.rms_job_postings
  FOR ALL TO authenticated
  USING (
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(auth.uid()), false)
  )
  WITH CHECK (
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(auth.uid()), false)
  );

-- S-05 Security Fix: Block direct PostgREST `INSERT INTO public.rms_interview_bookings` by candidates/non-HR
-- so Mode B screening, WhatsApp invitation delivery, and slot capacity checks cannot be bypassed via `rms_bookings_insert_own`.
CREATE OR REPLACE FUNCTION public.rms_protect_bookings_direct_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF (public.is_admin() OR public.is_hr_or_admin()) THEN
    IF COALESCE(public.check_staff_access_permitted(auth.uid()), false) THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Forbidden: Direct interview booking insertion is not permitted. Use the authorized booking workflow.'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_rms_bookings_direct_insert ON public.rms_interview_bookings;
CREATE TRIGGER trg_protect_rms_bookings_direct_insert
  BEFORE INSERT ON public.rms_interview_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.rms_protect_bookings_direct_insert();

-- ── 2. Application Screening & Invitation Columns ────────────────────────────
ALTER TABLE public.rms_applications
  ADD COLUMN IF NOT EXISTS workflow_mode_at_submission text,
  ADD COLUMN IF NOT EXISTS effective_workflow_mode text,
  ADD COLUMN IF NOT EXISTS screening_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS screened_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS screened_at timestamptz,
  ADD COLUMN IF NOT EXISTS screening_remarks text,
  ADD COLUMN IF NOT EXISTS more_info_request_note text,
  ADD COLUMN IF NOT EXISTS more_info_response_note text,
  ADD COLUMN IF NOT EXISTS more_info_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS interview_invitation_status text NOT NULL DEFAULT 'not_sent',
  ADD COLUMN IF NOT EXISTS interview_invited_at timestamptz,
  ADD COLUMN IF NOT EXISTS interview_invited_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS interview_invitation_delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS interview_invitation_expires_at timestamptz;

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_workflow_mode_at_submission_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_workflow_mode_at_submission_check
  CHECK (workflow_mode_at_submission IS NULL OR workflow_mode_at_submission IN ('hr_screening', 'direct_interview'));

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_effective_workflow_mode_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_effective_workflow_mode_check
  CHECK (effective_workflow_mode IS NULL OR effective_workflow_mode IN ('hr_screening', 'direct_interview'));

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_screening_status_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_screening_status_check
  CHECK (screening_status IN ('not_required', 'pending_review', 'shortlisted', 'rejected', 'more_info_requested', 'info_submitted'));

ALTER TABLE public.rms_applications
  DROP CONSTRAINT IF EXISTS rms_applications_invitation_status_check;
ALTER TABLE public.rms_applications
  ADD CONSTRAINT rms_applications_invitation_status_check
  CHECK (interview_invitation_status IN ('not_sent', 'queued', 'sent', 'accepted_booked', 'expired', 'revoked'));

-- Backfill existing historical applications cleanly without disrupting active interviews
UPDATE public.rms_applications
SET workflow_mode_at_submission = COALESCE(workflow_mode_at_submission, 'direct_interview'),
    effective_workflow_mode = COALESCE(effective_workflow_mode, 'direct_interview'),
    interview_invitation_status = CASE
      WHEN status IN ('interview_scheduled', 'interview_completed', 'selected', 'wait_list', 'appointment_issued', 'completed')
        AND interview_invitation_status = 'not_sent' THEN 'accepted_booked'
      ELSE interview_invitation_status
    END
WHERE workflow_mode_at_submission IS NULL OR effective_workflow_mode IS NULL;

-- Ensure defaults never silently pin new rows before trigger resolves job mode
ALTER TABLE public.rms_applications ALTER COLUMN workflow_mode_at_submission DROP DEFAULT;
ALTER TABLE public.rms_applications ALTER COLUMN effective_workflow_mode DROP DEFAULT;

-- ── 3. Screening Logs & Interview Invitations Audit Tables ───────────────────
CREATE TABLE IF NOT EXISTS public.rms_application_screening_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.rms_applications(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id),
  actor_role text,
  action text NOT NULL CHECK (action IN (
    'shortlist', 'reject', 'request_more_info', 'info_submitted',
    'invite_queued', 'invite_delivered', 'invite_failed', 'mode_switch', 'internal_remark'
  )),
  remarks text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_screening_logs_app
  ON public.rms_application_screening_logs (application_id, created_at DESC);

ALTER TABLE public.rms_application_screening_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rms_screening_logs_select" ON public.rms_application_screening_logs;
CREATE POLICY "rms_screening_logs_select" ON public.rms_application_screening_logs
  FOR SELECT TO authenticated
  USING (
    public.is_admin() OR public.is_hr_or_admin() OR public.is_staff()
    OR (
      action IN ('request_more_info', 'info_submitted', 'invite_delivered')
      AND application_id IN (
        SELECT a.id FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        WHERE cp.user_id = auth.uid()
      )
    )
  );
REVOKE ALL ON public.rms_application_screening_logs FROM PUBLIC, anon;
GRANT SELECT ON public.rms_application_screening_logs TO authenticated;
GRANT ALL ON public.rms_application_screening_logs TO service_role;

CREATE TABLE IF NOT EXISTS public.rms_interview_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.rms_applications(id) ON DELETE CASCADE,
  job_posting_id uuid NOT NULL REFERENCES public.rms_job_postings(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES public.rms_candidate_profiles(id) ON DELETE CASCADE,
  invite_token text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  invited_by uuid REFERENCES auth.users(id),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'delivered', 'accepted_booked', 'expired', 'revoked', 'failed')),
  whatsapp_message_id text,
  delivery_error text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_invitations_app
  ON public.rms_interview_invitations (application_id, created_at DESC);

ALTER TABLE public.rms_interview_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rms_invitations_select" ON public.rms_interview_invitations;
CREATE POLICY "rms_invitations_select" ON public.rms_interview_invitations
  FOR SELECT TO authenticated
  USING (
    public.is_admin() OR public.is_hr_or_admin() OR public.is_staff()
    OR candidate_id IN (SELECT id FROM public.rms_candidate_profiles WHERE user_id = auth.uid())
  );
REVOKE ALL ON public.rms_interview_invitations FROM PUBLIC, anon;
GRANT SELECT ON public.rms_interview_invitations TO authenticated;
GRANT ALL ON public.rms_interview_invitations TO service_role;

-- ── 4. GAP-01 & GAP-02 Triggers on public.rms_applications ───────────────────
-- Read-only SECURITY DEFINER helper so SECURITY INVOKER triggers keep caller's true current_user
CREATE OR REPLACE FUNCTION public.rms_lookup_job_workflow_mode(p_job_posting_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT interview_workflow_mode FROM public.rms_job_postings WHERE id = p_job_posting_id),
    'hr_screening'
  );
$$;

REVOKE ALL ON FUNCTION public.rms_lookup_job_workflow_mode(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_lookup_job_workflow_mode(uuid) TO authenticated, service_role;

-- Sync workflow_mode_at_submission, effective_workflow_mode & screening_status on INSERT
-- and whenever a draft transitions to a submitted state (UPDATE draft -> non-draft).
-- SECURITY INVOKER preserves the true current_user ('authenticated' vs 'postgres'/'service_role').
CREATE OR REPLACE FUNCTION public.rms_sync_application_workflow_mode()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job_mode text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user NOT IN ('postgres', 'service_role') OR NEW.workflow_mode_at_submission IS NULL OR NEW.effective_workflow_mode IS NULL THEN
      v_job_mode := public.rms_lookup_job_workflow_mode(NEW.job_posting_id);
      NEW.workflow_mode_at_submission := v_job_mode;
      NEW.effective_workflow_mode := v_job_mode;
      NEW.screening_status := CASE WHEN v_job_mode = 'hr_screening' THEN 'pending_review' ELSE 'not_required' END;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- On draft -> non-draft promotion, authoritatively sync current job workflow mode unless invoked from trusted SECURITY DEFINER RPC / service_role
    IF OLD.status = 'draft' AND NEW.status <> 'draft' AND current_user NOT IN ('postgres', 'service_role') THEN
      v_job_mode := public.rms_lookup_job_workflow_mode(NEW.job_posting_id);
      NEW.workflow_mode_at_submission := v_job_mode;
      NEW.effective_workflow_mode := v_job_mode;
      NEW.screening_status := CASE WHEN v_job_mode = 'hr_screening' THEN 'pending_review' ELSE 'not_required' END;
      NEW.interview_invitation_status := 'not_sent';
      NEW.interview_invited_at := NULL;
      NEW.interview_invited_by := NULL;
      NEW.interview_invitation_delivered_at := NULL;
      NEW.interview_invitation_expires_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_rms_application_workflow_mode ON public.rms_applications;
CREATE TRIGGER trg_sync_rms_application_workflow_mode
  BEFORE INSERT OR UPDATE ON public.rms_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.rms_sync_application_workflow_mode();

-- GAP-01 & S-01 Security Trigger: SECURITY INVOKER ensures `current_user` reflects the actual caller role
-- ('authenticated' via PostgREST vs 'postgres'/'service_role' inside trusted SECURITY DEFINER RPCs).
CREATE OR REPLACE FUNCTION public.rms_protect_applications_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_privileged_context boolean := false;
BEGIN
  -- Inside a SECURITY INVOKER trigger, `current_user` is 'postgres' ONLY when executed inside a trusted
  -- SECURITY DEFINER RPC (or superuser maintenance) and 'service_role' only for Edge Functions / Admin API.
  IF current_user IN ('postgres', 'service_role') THEN
    v_is_privileged_context := true;
  ELSIF public.is_admin() OR public.is_hr_or_admin() THEN
    v_is_privileged_context := COALESCE(public.check_staff_access_permitted(auth.uid()), false);
  END IF;

  IF v_is_privileged_context THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NOT NULL AND NEW.status NOT IN ('draft', 'submitted', 'payment_pending') THEN
      RAISE EXCEPTION 'Forbidden: Direct application insertion with privileged status is not permitted.'
        USING ERRCODE = '42501';
    END IF;
    IF (NEW.screening_status IS NOT NULL AND NEW.screening_status NOT IN ('not_required', 'pending_review'))
       OR NEW.screened_by IS NOT NULL
       OR NEW.screened_at IS NOT NULL
       OR (NEW.interview_invitation_status IS NOT NULL AND NEW.interview_invitation_status <> 'not_sent')
       OR NEW.interview_invited_by IS NOT NULL
       OR NEW.interview_invitation_delivered_at IS NOT NULL
       OR NEW.interview_invitation_expires_at IS NOT NULL
       OR (NEW.final_selection_status IS NOT NULL AND NEW.final_selection_status <> 'pending')
       OR NEW.final_selection_by IS NOT NULL
    THEN
      RAISE EXCEPTION 'Forbidden: Candidate sessions cannot set privileged screening, invitation, or selection columns.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Direct client session (authenticated candidate via PostgREST):
  -- Allow editing non-privileged application_data / preferred locations while in draft,
  -- or narrow non-privileged updates, while strictly forbidding forged workflow/screening/invitation/selection mutations.
  IF NEW.workflow_mode_at_submission IS DISTINCT FROM OLD.workflow_mode_at_submission
     OR NEW.effective_workflow_mode IS DISTINCT FROM OLD.effective_workflow_mode
     OR NEW.screening_status IS DISTINCT FROM OLD.screening_status
     OR NEW.screened_by IS DISTINCT FROM OLD.screened_by
     OR NEW.screened_at IS DISTINCT FROM OLD.screened_at
     OR NEW.screening_remarks IS DISTINCT FROM OLD.screening_remarks
     OR NEW.more_info_request_note IS DISTINCT FROM OLD.more_info_request_note
     OR NEW.interview_invitation_status IS DISTINCT FROM OLD.interview_invitation_status
     OR NEW.interview_invited_at IS DISTINCT FROM OLD.interview_invited_at
     OR NEW.interview_invited_by IS DISTINCT FROM OLD.interview_invited_by
     OR NEW.interview_invitation_delivered_at IS DISTINCT FROM OLD.interview_invitation_delivered_at
     OR NEW.interview_invitation_expires_at IS DISTINCT FROM OLD.interview_invitation_expires_at
     OR NEW.final_selection_status IS DISTINCT FROM OLD.final_selection_status
     OR NEW.final_selection_by IS DISTINCT FROM OLD.final_selection_by
     OR NEW.final_selection_at IS DISTINCT FROM OLD.final_selection_at
     OR NEW.final_selection_remarks IS DISTINCT FROM OLD.final_selection_remarks
  THEN
    RAISE EXCEPTION 'Forbidden: Candidate sessions cannot modify recruitment workflow, screening, invitation, or selection state.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (OLD.status = 'draft' AND NEW.status IN ('submitted', 'payment_pending')) THEN
      RAISE EXCEPTION 'Forbidden: Direct application status transitions are restricted to authorized workflows.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_rms_applications_privileged_columns ON public.rms_applications;
CREATE TRIGGER trg_protect_rms_applications_privileged_columns
  BEFORE INSERT OR UPDATE ON public.rms_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.rms_protect_applications_privileged_columns();

-- ── 5. Atomic Application Submission RPCs (Mode A / Mode B Aware) ────────────
CREATE OR REPLACE FUNCTION public.rms_submit_application(
  p_job_posting_id uuid,
  p_preferred_district text,
  p_preferred_taluka text,
  p_master_profile jsonb,
  p_job_specific jsonb,
  p_declaration jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_candidate record;
  v_job record;
  v_existing_app record;
  v_target_status text;
  v_fee numeric;
  v_snapshot jsonb;
  v_app_data jsonb;
  v_new_id uuid;
  v_app_number text;
  v_final_status text;
  v_final_submitted_at timestamptz;
  v_is_dist_level boolean;
  v_dist_alloc jsonb;
  v_taluka_alloc jsonb;
  v_workflow_mode text;
  v_screening_status text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required: You must be authenticated to submit an application.'
      USING ERRCODE = '28000';
  END IF;

  SELECT id, full_name, mobile, district, taluka, date_of_birth, gender
  INTO v_candidate
  FROM public.rms_candidate_profiles
  WHERE user_id = v_user_id;

  IF v_candidate.id IS NULL THEN
    RAISE EXCEPTION 'Candidate profile not found for authenticated account.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM id FROM public.rms_candidate_profiles WHERE id = v_candidate.id FOR UPDATE;

  SELECT id, title, department, status, is_trashed, publish_date, closing_date,
         application_close_date, never_close_applications, application_fee_amount,
         location_districts, vacancy_allocations,
         COALESCE(interview_workflow_mode, 'hr_screening') AS interview_workflow_mode
  INTO v_job
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id;

  IF v_job.id IS NULL OR COALESCE(v_job.is_trashed, false) = true THEN
    RAISE EXCEPTION 'Selected position does not exist or has been archived.'
      USING ERRCODE = 'P0003';
  END IF;

  IF v_job.status <> 'published' THEN
    RAISE EXCEPTION 'Applications are closed for this position (Current status: %)', v_job.status
      USING ERRCODE = 'P0003';
  END IF;

  IF v_job.publish_date IS NOT NULL AND clock_timestamp() < v_job.publish_date THEN
    RAISE EXCEPTION 'Applications have not opened yet for this position.'
      USING ERRCODE = 'P0003';
  END IF;

  IF COALESCE(v_job.never_close_applications, false) = false THEN
    IF v_job.closing_date IS NOT NULL AND clock_timestamp() > v_job.closing_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.closing_date
        USING ERRCODE = 'P0004';
    END IF;
    IF v_job.application_close_date IS NOT NULL AND clock_timestamp() > v_job.application_close_date THEN
      RAISE EXCEPTION 'Applications closed for this position on %', v_job.application_close_date
        USING ERRCODE = 'P0004';
    END IF;
  END IF;

  IF v_job.location_districts IS NOT NULL
     AND jsonb_typeof(v_job.location_districts) = 'array'
     AND jsonb_array_length(v_job.location_districts) > 0 THEN
    IF NOT (v_job.location_districts ? p_preferred_district) THEN
      RAISE EXCEPTION 'The selected district (%) is not eligible for this position.', p_preferred_district
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_is_dist_level := COALESCE(v_job.vacancy_allocations->>'vacancy_level', '') = 'district';
  IF NOT v_is_dist_level AND p_preferred_taluka IS NOT NULL AND p_preferred_taluka <> '' THEN
    IF v_job.vacancy_allocations IS NOT NULL
       AND (v_job.vacancy_allocations ? 'district_allocations')
       AND (v_job.vacancy_allocations->'district_allocations') ? p_preferred_district THEN
      v_dist_alloc := v_job.vacancy_allocations->'district_allocations'->p_preferred_district;
      IF v_dist_alloc IS NOT NULL AND (v_dist_alloc ? 'taluka_allocations') THEN
        v_taluka_alloc := v_dist_alloc->'taluka_allocations';
        IF v_taluka_alloc IS NOT NULL AND v_taluka_alloc <> '{}'::jsonb THEN
          IF NOT (v_taluka_alloc ? p_preferred_taluka) OR (v_taluka_alloc->p_preferred_taluka->>'included')::boolean = false THEN
            RAISE EXCEPTION 'The selected taluka (%) has no allocated vacancies in % district.', p_preferred_taluka, p_preferred_district
              USING ERRCODE = '22023';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  SELECT id, application_number, status, submitted_at, created_at, application_data
  INTO v_existing_app
  FROM public.rms_applications
  WHERE candidate_id = v_candidate.id
    AND job_posting_id = p_job_posting_id
    AND COALESCE((to_jsonb(rms_applications)->>'is_trashed')::boolean, false) = false
  FOR UPDATE;

  IF v_existing_app.id IS NOT NULL AND v_existing_app.status <> 'draft' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_submitted', true,
      'application_id', v_existing_app.id,
      'application_number', v_existing_app.application_number,
      'status', v_existing_app.status,
      'submitted_at', COALESCE(v_existing_app.submitted_at, v_existing_app.created_at)
    );
  END IF;

  v_workflow_mode := COALESCE(v_job.interview_workflow_mode, 'hr_screening');
  v_screening_status := CASE WHEN v_workflow_mode = 'hr_screening' THEN 'pending_review' ELSE 'not_required' END;

  v_fee := COALESCE(v_job.application_fee_amount, 0);
  IF v_fee > 0 THEN
    v_target_status := 'payment_pending';
  ELSE
    v_target_status := 'submitted';
  END IF;

  v_snapshot := jsonb_build_object(
    'snapshot_version', 1,
    'snapshot_at', clock_timestamp(),
    'user_id', v_user_id,
    'candidate_id', v_candidate.id,
    'master_profile', COALESCE(p_master_profile, '{}'::jsonb),
    'job_specific', COALESCE(p_job_specific, '{}'::jsonb),
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'job_meta', jsonb_build_object(
      'title', v_job.title,
      'department', v_job.department,
      'fee_amount', v_fee,
      'workflow_mode', v_workflow_mode
    )
  );

  v_app_data := COALESCE(p_job_specific, '{}'::jsonb) || jsonb_build_object(
    'declaration', COALESCE(p_declaration, '{}'::jsonb),
    'submission_snapshot', v_snapshot
  );

  IF v_existing_app.id IS NOT NULL THEN
    UPDATE public.rms_applications
    SET status = v_target_status,
        preferred_district = COALESCE(p_preferred_district, preferred_district),
        preferred_location = COALESCE(NULLIF(p_preferred_taluka, ''), preferred_location),
        application_data = v_app_data,
        workflow_mode_at_submission = v_workflow_mode,
        effective_workflow_mode = v_workflow_mode,
        screening_status = v_screening_status,
        submitted_at = now(),
        last_status_change_at = now(),
        updated_at = now()
    WHERE id = v_existing_app.id
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  ELSE
    INSERT INTO public.rms_applications (
      candidate_id, job_posting_id, status, application_data,
      preferred_district, preferred_location,
      workflow_mode_at_submission, effective_workflow_mode, screening_status,
      submitted_at, last_status_change_at, created_at, updated_at
    ) VALUES (
      v_candidate.id, p_job_posting_id, v_target_status, v_app_data,
      p_preferred_district, NULLIF(p_preferred_taluka, ''),
      v_workflow_mode, v_workflow_mode, v_screening_status,
      now(), now(), now(), now()
    )
    RETURNING id, application_number, status, submitted_at
    INTO v_new_id, v_app_number, v_final_status, v_final_submitted_at;
  END IF;

  INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, changed_by, notes)
  VALUES (v_new_id, COALESCE(v_existing_app.status, 'draft'), v_final_status, v_user_id, 'Submitted via atomic portal RPC (' || v_workflow_mode || ')');

  RETURN jsonb_build_object(
    'success', true,
    'already_submitted', false,
    'application_id', v_new_id,
    'application_number', v_app_number,
    'status', v_final_status,
    'submitted_at', v_final_submitted_at,
    'workflow_mode', v_workflow_mode
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_submit_application(uuid, text, text, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_application(uuid, text, text, jsonb, jsonb, jsonb) TO authenticated, service_role;

-- Update legacy signature wrapper so existing Staging callers also stamp workflow mode cleanly
CREATE OR REPLACE FUNCTION public.rms_submit_candidate_application(
  p_candidate_id uuid,
  p_job_id uuid,
  p_application_data jsonb DEFAULT '{}'::jsonb,
  p_preferred_district text DEFAULT NULL::text,
  p_preferred_taluka text DEFAULT NULL::text,
  p_declaration jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.rms_submit_application(
    p_job_id,
    COALESCE(p_preferred_district, COALESCE(p_application_data->>'preferredDistrict', '')),
    COALESCE(p_preferred_taluka, COALESCE(p_application_data->>'preferredTaluka', '')),
    COALESCE(p_application_data->'master_profile', '{}'::jsonb),
    COALESCE(p_application_data, '{}'::jsonb),
    COALESCE(p_declaration, p_application_data->'declaration', '{}'::jsonb)
  );
  RETURN v_res || jsonb_build_object('is_duplicate', COALESCE((v_res->>'already_submitted')::boolean, false));
END;
$$;

REVOKE ALL ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_candidate_application(uuid, uuid, jsonb, text, text, jsonb) TO authenticated, service_role;

-- ── 6. Mid-Campaign Mode Switch RPC ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rms_change_job_recruitment_mode(
  p_job_posting_id uuid,
  p_new_mode text,
  p_apply_scope text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_old_mode text;
  v_affected integer := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_new_mode NOT IN ('hr_screening', 'direct_interview') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid recruitment mode.');
  END IF;
  IF p_apply_scope NOT IN ('new_only', 'new_and_eligible_unprocessed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid apply scope.');
  END IF;
  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'A reason is mandatory when changing recruitment mode.');
  END IF;

  SELECT interview_workflow_mode INTO v_old_mode
  FROM public.rms_job_postings
  WHERE id = p_job_posting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Job posting not found.');
  END IF;

  UPDATE public.rms_job_postings
  SET interview_workflow_mode = p_new_mode,
      mode_updated_at = now(),
      mode_updated_by = v_caller_id,
      updated_at = now()
  WHERE id = p_job_posting_id;

  IF p_apply_scope = 'new_and_eligible_unprocessed' THEN
    WITH updated_apps AS (
      UPDATE public.rms_applications a
      SET effective_workflow_mode = p_new_mode,
          screening_status = CASE
            WHEN p_new_mode = 'hr_screening' AND a.screening_status = 'not_required' THEN 'pending_review'
            WHEN p_new_mode = 'direct_interview' AND a.screening_status = 'pending_review' THEN 'not_required'
            ELSE a.screening_status
          END,
          updated_at = now()
      WHERE a.job_posting_id = p_job_posting_id
        AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
        AND a.status IN ('submitted', 'payment_pending', 'payment_successful', 'interview_slot_pending')
        AND a.interview_invitation_status = 'not_sent'
        AND a.screening_status IN ('not_required', 'pending_review')
        AND NOT EXISTS (
          SELECT 1 FROM public.rms_interview_bookings b
          WHERE b.application_id = a.id
            AND b.attendance_status IN ('booked', 'present')
        )
      RETURNING a.id
    )
    SELECT count(*) INTO v_affected FROM updated_apps;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    SELECT a.id, v_caller_id, 'HR/Admin', 'mode_switch', trim(p_reason),
           jsonb_build_object('old_mode', v_old_mode, 'new_mode', p_new_mode, 'scope', p_apply_scope)
    FROM public.rms_applications a
    WHERE a.job_posting_id = p_job_posting_id
      AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
      AND a.effective_workflow_mode = p_new_mode
      AND a.updated_at >= now() - interval '5 seconds';
  END IF;

  INSERT INTO public.rms_job_recruitment_mode_audit (
    job_posting_id, changed_by, changed_at, old_mode, new_mode, apply_scope, reason, affected_count
  ) VALUES (
    p_job_posting_id, v_caller_id, now(), v_old_mode, p_new_mode, p_apply_scope, trim(p_reason), v_affected
  );

  RETURN jsonb_build_object(
    'success', true,
    'old_mode', v_old_mode,
    'new_mode', p_new_mode,
    'apply_scope', p_apply_scope,
    'affected_applications', v_affected
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_change_job_recruitment_mode(uuid, text, text, text) TO authenticated, service_role;

-- ── 7. HR Screening, More-Info & Interview Invitation RPCs ───────────────────
CREATE OR REPLACE FUNCTION public.rms_screen_application(
  p_application_id uuid,
  p_action text,
  p_remarks text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_new_screening text;
  v_new_status text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  IF p_action NOT IN ('shortlist', 'reject', 'request_more_info', 'internal_remark') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid screening action.');
  END IF;

  SELECT a.*, cp.user_id AS candidate_user_id, jp.title AS job_title
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF p_action = 'internal_remark' THEN
    IF p_remarks IS NULL OR trim(p_remarks) = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Remark text is required.');
    END IF;
    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
    VALUES (p_application_id, v_caller_id, 'HR', 'internal_remark', trim(p_remarks));
    INSERT INTO public.rms_application_notes (application_id, content, created_by)
    VALUES (p_application_id, trim(p_remarks), v_caller_id);
    RETURN jsonb_build_object('success', true, 'action', p_action);
  END IF;

  IF p_action IN ('reject', 'request_more_info') AND (p_remarks IS NULL OR trim(p_remarks) = '') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Remarks/instructions are required for this action.');
  END IF;

  IF p_action = 'shortlist' THEN
    v_new_screening := 'shortlisted';
    v_new_status := CASE WHEN v_app.status IN ('submitted', 'payment_successful', 'under_review') THEN 'under_review' ELSE v_app.status END;
  ELSIF p_action = 'reject' THEN
    v_new_screening := 'rejected';
    v_new_status := 'rejected';
  ELSE
    v_new_screening := 'more_info_requested';
    v_new_status := 'under_review';
  END IF;

  UPDATE public.rms_applications
  SET screening_status = v_new_screening,
      screened_by = v_caller_id,
      screened_at = now(),
      screening_remarks = COALESCE(NULLIF(trim(p_remarks), ''), screening_remarks),
      more_info_request_note = CASE WHEN p_action = 'request_more_info' THEN trim(p_remarks) ELSE more_info_request_note END,
      status = v_new_status,
      final_selection_status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE final_selection_status END,
      interview_invitation_status = CASE
        WHEN p_action = 'reject' AND interview_invitation_status IN ('queued', 'sent') THEN 'revoked'
        ELSE interview_invitation_status
      END,
      last_status_change_at = now(),
      updated_at = now()
  WHERE id = p_application_id;

  IF p_action = 'reject' THEN
    UPDATE public.rms_interview_invitations
    SET status = 'revoked',
        revoked_at = now(),
        revoke_reason = COALESCE(NULLIF(trim(p_remarks), ''), 'Application rejected during HR screening'),
        updated_at = now()
    WHERE application_id = p_application_id
      AND status IN ('queued', 'delivered');
  END IF;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks)
  VALUES (p_application_id, v_caller_id, 'HR', p_action, trim(COALESCE(p_remarks, '')));

  -- GAP-06 Fix: Write authoritative in-app notification for candidate visibility
  IF v_app.candidate_user_id IS NOT NULL THEN
    IF p_action = 'shortlist' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Shortlisted — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Your application (' || v_app.application_number || ') has been shortlisted by HR. Interview booking will open once your official invitation is delivered.',
        'success',
        '/candidate/dashboard'
      );
    ELSIF p_action = 'request_more_info' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'HR Requested Clarification — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'HR requested additional details for ' || v_app.application_number || ': ' || trim(p_remarks),
        'warning',
        '/candidate/dashboard#more-info'
      );
    ELSIF p_action = 'reject' THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app.candidate_user_id,
        'Application Screening Update — ' || COALESCE(v_app.job_title, 'MAHA-AGRI Position'),
        'Following HR screening review for ' || v_app.application_number || ': ' || trim(p_remarks),
        'error',
        '/candidate/dashboard'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'screening_status', v_new_screening,
    'status', v_new_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_screen_application(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_screen_application(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rms_submit_more_info_response(
  p_application_id uuid,
  p_response_note text,
  p_additional_data jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  IF p_response_note IS NULL OR trim(p_response_note) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter your response/clarification for HR.');
  END IF;

  SELECT a.*, cp.user_id AS candidate_user_id
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF v_app.candidate_user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: you do not own this application.');
  END IF;

  IF v_app.screening_status <> 'more_info_requested' THEN
    RETURN jsonb_build_object('success', false, 'error', 'More information is not currently requested for this application.');
  END IF;

  UPDATE public.rms_applications
  SET screening_status = 'info_submitted',
      more_info_response_note = trim(p_response_note),
      more_info_submitted_at = now(),
      application_data = CASE
        WHEN p_additional_data IS NOT NULL THEN COALESCE(application_data, '{}'::jsonb) || jsonb_build_object('more_info_response', p_additional_data)
        ELSE application_data
      END,
      updated_at = now()
  WHERE id = p_application_id;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (p_application_id, v_caller_id, 'Candidate', 'info_submitted', trim(p_response_note), COALESCE(p_additional_data, '{}'::jsonb));

  RETURN jsonb_build_object('success', true, 'screening_status', 'info_submitted');
END;
$$;

REVOKE ALL ON FUNCTION public.rms_submit_more_info_response(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_submit_more_info_response(uuid, text, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rms_send_interview_invitation(
  p_application_id uuid,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_app record;
  v_invite record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL
     OR NOT (public.is_admin() OR public.is_hr_or_admin())
     OR NOT COALESCE(public.check_staff_access_permitted(v_caller_id), false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Activated HR or Admin role required.');
  END IF;

  SELECT a.*, cp.mobile, cp.full_name, jp.title AS job_title
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = p_application_id
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Application not found.');
  END IF;

  IF v_app.status IN ('draft', 'withdrawn', 'rejected') OR v_app.screening_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot invite a rejected, withdrawn, or draft application.');
  END IF;

  IF v_app.effective_workflow_mode = 'hr_screening' AND v_app.screening_status <> 'shortlisted' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Candidate must be Shortlisted before sending an interview invitation in HR Screening mode.');
  END IF;

  UPDATE public.rms_interview_invitations
  SET status = 'revoked', revoked_at = now(), revoke_reason = 'Re-invited by HR', updated_at = now()
  WHERE application_id = p_application_id
    AND status IN ('queued', 'delivered', 'expired');

  INSERT INTO public.rms_interview_invitations (
    application_id, job_posting_id, candidate_id, invited_by, status, queued_at, delivered_at, expires_at
  ) VALUES (
    p_application_id, v_app.job_posting_id, v_app.candidate_id, v_caller_id, 'queued', now(), NULL, NULL
  )
  RETURNING * INTO v_invite;

  UPDATE public.rms_applications
  SET interview_invitation_status = 'queued',
      interview_invited_at = now(),
      interview_invited_by = v_caller_id,
      interview_invitation_delivered_at = NULL,
      interview_invitation_expires_at = NULL,
      updated_at = now()
  WHERE id = p_application_id;

  INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
  VALUES (
    p_application_id, v_caller_id, 'HR', 'invite_queued',
    COALESCE(NULLIF(trim(p_notes), ''), 'Interview invitation queued for WhatsApp delivery.'),
    jsonb_build_object('invitation_id', v_invite.id)
  );

  RETURN jsonb_build_object(
    'success', true,
    'invitation_id', v_invite.id,
    'invite_token', v_invite.invite_token,
    'candidate_name', v_app.full_name,
    'candidate_mobile', v_app.mobile,
    'job_title', v_app.job_title,
    'status', 'queued'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_send_interview_invitation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_send_interview_invitation(uuid, text) TO authenticated, service_role;

-- GAP-03 Fix: Delivery confirmation restricted strictly to trusted server/Edge Function context (service_role/postgres)
CREATE OR REPLACE FUNCTION public.rms_confirm_interview_invitation_delivery(
  p_invitation_id uuid,
  p_whatsapp_message_id text DEFAULT NULL::text,
  p_delivered boolean DEFAULT true,
  p_error text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv record;
  v_expires timestamptz;
  v_app_info record;
BEGIN
  IF session_user NOT IN ('postgres', 'service_role')
     AND current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized. Trusted server delivery context required.');
  END IF;

  SELECT * INTO v_inv FROM public.rms_interview_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation not found.');
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation has been revoked and cannot be confirmed.');
  END IF;

  IF p_delivered AND v_inv.status IN ('delivered', 'accepted_booked') THEN
    RETURN jsonb_build_object('success', true, 'status', v_inv.status, 'expires_at', v_inv.expires_at, 'idempotent', true);
  END IF;

  SELECT a.application_number, cp.user_id AS candidate_user_id, jp.title AS job_title
  INTO v_app_info
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_inv.application_id;

  IF p_delivered THEN
    v_expires := now() + interval '5 days';
    UPDATE public.rms_interview_invitations
    SET status = 'delivered',
        whatsapp_message_id = COALESCE(p_whatsapp_message_id, whatsapp_message_id),
        delivered_at = now(),
        expires_at = v_expires,
        updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'sent',
        interview_invitation_delivered_at = now(),
        interview_invitation_expires_at = v_expires,
        status = CASE WHEN status IN ('submitted', 'payment_successful', 'under_review') THEN 'interview_slot_pending' ELSE status END,
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_delivered',
      'WhatsApp interview invitation delivered; 5-day booking window active.',
      jsonb_build_object('invitation_id', p_invitation_id, 'expires_at', v_expires, 'whatsapp_message_id', p_whatsapp_message_id)
    );

    -- GAP-06 Fix: Record in-app notification for candidate portal Notification Center
    IF v_app_info.candidate_user_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, title, body, type, link)
      VALUES (
        v_app_info.candidate_user_id,
        'Interview Invitation Ready — ' || COALESCE(v_app_info.job_title, 'MAHA-AGRI Position'),
        'You are invited to book your interview slot for application ' || COALESCE(v_app_info.application_number, '') || '. Window valid for 5 days.',
        'success',
        '/candidate/interviews'
      );
    END IF;

    RETURN jsonb_build_object('success', true, 'status', 'delivered', 'expires_at', v_expires);
  ELSE
    UPDATE public.rms_interview_invitations
    SET status = 'failed', delivery_error = p_error, updated_at = now()
    WHERE id = p_invitation_id;

    UPDATE public.rms_applications
    SET interview_invitation_status = 'not_sent',
        updated_at = now()
    WHERE id = v_inv.application_id;

    INSERT INTO public.rms_application_screening_logs (application_id, actor_id, actor_role, action, remarks, metadata)
    VALUES (
      v_inv.application_id, v_inv.invited_by, 'System', 'invite_failed',
      COALESCE(p_error, 'WhatsApp delivery confirmation failed.'),
      jsonb_build_object('invitation_id', p_invitation_id)
    );

    RETURN jsonb_build_object('success', false, 'status', 'failed', 'error', COALESCE(p_error, 'Delivery failed'));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rms_confirm_interview_invitation_delivery(uuid, text, boolean, text) TO service_role;

-- ── 8. Update rms_resolve_candidate_application Hydration Payload ────────────
CREATE OR REPLACE FUNCTION public.rms_resolve_candidate_application(
  p_job_id uuid,
  p_candidate_mobile text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_mobile text;
  v_app record;
BEGIN
  v_clean_mobile := right(regexp_replace(COALESCE(p_candidate_mobile, ''), '\D', '', 'g'), 10);
  IF length(v_clean_mobile) != 10 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_MOBILE',
      'error', 'A valid 10-digit mobile number is required to resolve candidate application.'
    );
  END IF;

  IF p_job_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_JOB_ID',
      'error', 'A valid job posting ID is required.'
    );
  END IF;

  SELECT a.id, a.application_number, a.status, a.candidate_id, a.job_posting_id,
         a.submitted_at, a.created_at,
         a.effective_workflow_mode, a.screening_status,
         a.screening_remarks, a.more_info_request_note,
         a.interview_invitation_status, a.interview_invitation_expires_at,
         jp.interview_workflow_mode AS job_workflow_mode
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE right(regexp_replace(cp.mobile, '\D', '', 'g'), 10) = v_clean_mobile
    AND a.job_posting_id = p_job_id
    AND COALESCE((to_jsonb(a)->>'is_trashed')::boolean, false) = false
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'application_id', v_app.id,
      'application_number', v_app.application_number,
      'status', v_app.status,
      'candidate_id', v_app.candidate_id,
      'submitted_at', v_app.submitted_at,
      'effective_workflow_mode', COALESCE(v_app.effective_workflow_mode, v_app.job_workflow_mode, 'hr_screening'),
      'screening_status', v_app.screening_status,
      'screening_remarks', v_app.screening_remarks,
      'more_info_request_note', v_app.more_info_request_note,
      'interview_invitation_status', v_app.interview_invitation_status,
      'interview_invitation_expires_at', v_app.interview_invitation_expires_at
    );
  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'code', 'APPLICATION_NOT_FOUND',
      'error', 'No active application found for this candidate and position.'
    );
  END IF;
END;
$$;

-- ── 9. Hardened Canonical rms_book_interview_slot (Mode A vs Mode B Enforced) ─
DROP FUNCTION IF EXISTS public.rms_book_interview_slot(uuid, uuid);

CREATE OR REPLACE FUNCTION public.rms_book_interview_slot(
  p_application_id text,
  p_slot_id uuid,
  p_candidate_mobile text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id          uuid;
  v_is_staff           boolean := false;
  v_is_hr_or_admin     boolean := false;
  v_app_uuid           uuid;
  v_app                record;
  v_slot_job_id        uuid;
  v_slot_status        text;
  v_slot_capacity      integer;
  v_slot_booked        integer;
  v_slot_date          date;
  v_slot_time          time;
  v_slot_mode          text;
  v_slot_location      text;
  v_slot_round         integer;
  v_allocated_intv_id  uuid;
  v_booking_id         uuid;
  v_payment_status     text;
  v_booking_record     record;
  v_slot_record        record;
  v_submitted_ist      date;
  v_job_interview_stat text;
  v_effective_mode     text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED', 'error', 'Authentication required for interview slot booking.', 'message', 'Authentication required for interview slot booking.');
  END IF;

  v_is_hr_or_admin :=
    (public.is_admin() OR public.is_hr_or_admin())
    AND COALESCE(public.check_staff_access_permitted(v_caller_id), false);
  v_is_staff := v_is_hr_or_admin OR public.is_staff();

  IF p_application_id IS NULL OR NOT (p_application_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APPLICATION_ID', 'error', 'Valid application UUID is required.', 'message', 'Valid application UUID is required.');
  END IF;
  v_app_uuid := p_application_id::uuid;

  SELECT a.*, cp.user_id AS candidate_user_id, cp.mobile AS candidate_mobile,
         cp.full_name AS candidate_name, cp.candidate_id AS candidate_code,
         COALESCE(jp.title, 'Position') AS job_title,
         COALESCE(jp.application_fee_amount, 0) AS app_fee_amount,
         jp.vacancy_allocations,
         jp.interview_workflow_mode AS job_workflow_mode
  INTO v_app
  FROM public.rms_applications a
  JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
  LEFT JOIN public.rms_job_postings jp ON jp.id = a.job_posting_id
  WHERE a.id = v_app_uuid
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'APP_NOT_FOUND', 'error', 'Application not found.', 'message', 'Application not found.');
  END IF;

  IF NOT v_is_staff AND v_app.candidate_user_id IS DISTINCT FROM v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Forbidden: You can only book interview slots for your own application.', 'message', 'Forbidden: You can only book interview slots for your own application.');
  END IF;

  IF COALESCE((to_jsonb(v_app)->>'is_trashed')::boolean, false) = true OR v_app.status IN ('draft', 'rejected', 'withdrawn') OR v_app.screening_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_APP_STATE', 'error', 'Application is not eligible for interview booking.', 'message', 'Application is not eligible for interview booking.');
  END IF;

  v_job_interview_stat := COALESCE(v_app.vacancy_allocations->>'interview_status', 'active');
  IF NOT v_is_hr_or_admin AND v_job_interview_stat IN ('paused', 'on_hold', 'booking_closed', 'cancelled', 'completed') THEN
    RETURN jsonb_build_object('success', false, 'code', 'INTERVIEWS_PAUSED', 'error', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.', 'message', 'Interview booking is currently ' || v_job_interview_stat || ' for this position.');
  END IF;

  -- Enforce Payment Gate (application_fee only; allow 'success' or 'waived')
  IF v_app.app_fee_amount > 0 THEN
    SELECT p.status INTO v_payment_status
    FROM public.rms_payments p
    WHERE p.application_id = v_app_uuid
      AND p.payment_type = 'application_fee'
      AND p.status IN ('success', 'waived')
    ORDER BY p.created_at DESC
    LIMIT 1;

    IF v_payment_status IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_REQUIRED', 'error', 'Application fee payment must be confirmed before scheduling an interview.', 'message', 'Application fee payment must be confirmed before scheduling an interview.');
    END IF;
  END IF;

  -- GAP-04 Fix: Enforce HR Screening Gate for Mode B unless caller holds Admin/HR role (not general is_staff)
  v_effective_mode := COALESCE(v_app.effective_workflow_mode, v_app.job_workflow_mode, 'direct_interview');
  IF v_effective_mode = 'hr_screening' AND NOT v_is_hr_or_admin THEN
    IF v_app.screening_status <> 'shortlisted' THEN
      RETURN jsonb_build_object('success', false, 'code', 'SCREENING_REQUIRED', 'error', 'Your application is awaiting HR screening shortlisting before interview booking.', 'message', 'Your application is awaiting HR screening shortlisting before interview booking.');
    END IF;
    IF v_app.interview_invitation_status NOT IN ('sent', 'accepted_booked') THEN
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_REQUIRED', 'error', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.', 'message', 'Interview booking unlocks only after your official WhatsApp interview invitation is delivered.');
    END IF;
    IF v_app.interview_invitation_status = 'sent'
       AND v_app.interview_invitation_expires_at IS NOT NULL
       AND now() > v_app.interview_invitation_expires_at THEN
      UPDATE public.rms_applications SET interview_invitation_status = 'expired', updated_at = now() WHERE id = v_app_uuid;
      UPDATE public.rms_interview_invitations SET status = 'expired', updated_at = now() WHERE application_id = v_app_uuid AND status = 'delivered';
      RETURN jsonb_build_object('success', false, 'code', 'INVITATION_EXPIRED', 'error', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.', 'message', 'Your 5-day interview invitation window has expired. Please contact HR for a re-invitation.');
    END IF;
  END IF;

  SELECT id, job_posting_id, status, capacity, booked_count,
         slot_date, slot_time, mode, location_or_link, COALESCE(round_number, 1)
  INTO p_slot_id, v_slot_job_id, v_slot_status, v_slot_capacity, v_slot_booked,
       v_slot_date, v_slot_time, v_slot_mode, v_slot_location, v_slot_round
  FROM public.rms_interview_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_NOT_FOUND', 'error', 'Interview slot not found.', 'message', 'Interview slot not found.');
  END IF;

  IF v_slot_job_id IS NOT NULL AND v_slot_job_id IS DISTINCT FROM v_app.job_posting_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_JOB_MISMATCH', 'error', 'Selected slot does not match application job position.', 'message', 'Selected slot does not match application job position.');
  END IF;

  IF v_slot_status NOT IN ('open', 'available') THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_CLOSED', 'error', 'Selected slot is no longer open.', 'message', 'Selected slot is no longer open.');
  END IF;

  IF NOT v_is_hr_or_admin THEN
    IF v_app.submitted_at IS NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'APPLICATION_NOT_SUBMITTED', 'error', 'Application submission timestamp could not be verified.', 'message', 'Application submission timestamp could not be verified.');
    END IF;
    v_submitted_ist := (v_app.submitted_at AT TIME ZONE 'Asia/Kolkata')::date;
    IF v_slot_date <= v_submitted_ist THEN
      RETURN jsonb_build_object('success', false, 'code', 'SAME_DAY_BOOKING_RESTRICTED', 'error', 'Interviews can be booked starting from the next calendar day after application submission (IST).', 'message', 'Interviews can be booked starting from the next calendar day after application submission (IST).');
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.rms_interview_bookings
    WHERE application_id = v_app_uuid AND slot_id = p_slot_id AND round_number = v_slot_round AND attendance_status = 'booked'
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'ALREADY_BOOKED_SLOT', 'error', 'You have already booked this exact slot.', 'message', 'You have already booked this exact slot.');
  END IF;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status <> 'rescheduled';

  IF v_slot_booked >= v_slot_capacity THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLOT_FULL', 'error', 'Slot capacity is full. Please choose another slot.', 'message', 'Slot capacity is full. Please choose another slot.');
  END IF;

  v_allocated_intv_id := public.rms_allocate_balanced_interviewer(v_slot_date, v_slot_time);

  INSERT INTO public.rms_interview_bookings (
    application_id, slot_id, round_number, interviewer_id, google_meet_link, attendance_status, booked_at
  ) VALUES (
    v_app_uuid, p_slot_id, v_slot_round, v_allocated_intv_id, NULL, 'booked', now()
  )
  ON CONFLICT (application_id, round_number)
  DO UPDATE SET
    slot_id = EXCLUDED.slot_id,
    interviewer_id = EXCLUDED.interviewer_id,
    google_meet_link = NULL,
    attendance_status = 'booked',
    booked_at = now(),
    updated_at = now()
  RETURNING id INTO v_booking_id;

  SELECT count(*) INTO v_slot_booked
  FROM public.rms_interview_bookings
  WHERE slot_id = p_slot_id AND attendance_status <> 'rescheduled';

  UPDATE public.rms_interview_slots
  SET booked_count = v_slot_booked,
      status = CASE WHEN v_slot_booked >= v_slot_capacity THEN 'full' ELSE 'open' END
  WHERE id = p_slot_id;

  UPDATE public.rms_applications
  SET status = 'interview_scheduled',
      interview_invitation_status = CASE
        WHEN interview_invitation_status = 'sent' THEN 'accepted_booked'
        ELSE interview_invitation_status
      END,
      updated_at = now()
  WHERE id = v_app_uuid;

  UPDATE public.rms_interview_invitations
  SET status = 'accepted_booked', accepted_at = now(), updated_at = now()
  WHERE application_id = v_app_uuid AND status = 'delivered';

  SELECT * INTO v_booking_record FROM public.rms_interview_bookings WHERE id = v_booking_id;
  SELECT * INTO v_slot_record FROM public.rms_interview_slots WHERE id = p_slot_id;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'slot_id', p_slot_id,
    'round_number', v_slot_round,
    'slot_date', v_slot_date,
    'slot_time', v_slot_time,
    'mode', COALESCE(v_slot_mode, 'online'),
    'google_meet_link', NULL,
    'interviewer_allocated', (v_allocated_intv_id IS NOT NULL),
    'booking', CASE WHEN v_is_staff THEN to_jsonb(v_booking_record) ELSE to_jsonb(v_booking_record) - 'interviewer_id' END,
    'slot', CASE WHEN v_is_staff THEN to_jsonb(v_slot_record) ELSE to_jsonb(v_slot_record) - 'interviewer_name' - 'panel_ids' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rms_book_interview_slot(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot(text, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rms_book_interview_slot_atomic(
  p_application_id uuid,
  p_slot_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.rms_book_interview_slot(p_application_id::text, p_slot_id, NULL::text);
END;
$$;

REVOKE ALL ON FUNCTION public.rms_book_interview_slot_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rms_book_interview_slot_atomic(uuid, uuid) TO authenticated, service_role;

COMMIT;
