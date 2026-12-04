import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateApplicationRecruitmentJourney,
  isInterviewBookingUnlockedForApplication,
  validateCandidateStageAccess,
} from '../../lib/recruitmentLifecycle.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '../../../..');

const buildContext = (appOverrides = {}, jobOverrides = {}) => ({
  application: {
    id: 'app-hr-wf-1',
    application_number: 'MAHA-2026-9001',
    status: 'submitted',
    submitted_at: '2026-12-01T10:00:00Z',
    effective_workflow_mode: 'hr_screening',
    screening_status: 'pending_review',
    interview_invitation_status: 'not_sent',
    interview_invitation_expires_at: null,
    job_posting: {
      id: 'job-wf-1',
      title: 'Block Extension Officer',
      application_fee_amount: 0,
      interview_workflow_mode: 'hr_screening',
      ...jobOverrides,
    },
    ...appOverrides,
  },
  payments: [],
  interviewBooking: null,
  documents: [],
  appointmentLetters: [],
  trainingAllocation: null,
});

describe('MAHA-AGRI RMS — HR-Controlled Per-Job Interview Workflow Suite', () => {
  test('Fail-closed default: missing mode metadata defaults to hr_screening and stays locked', () => {
    const gate = isInterviewBookingUnlockedForApplication({
      status: 'submitted',
      effective_workflow_mode: null,
      screening_status: null,
      interview_invitation_status: null,
      interview_invitation_expires_at: null,
    });
    assert.strictEqual(gate.mode, 'hr_screening');
    assert.strictEqual(gate.unlocked, false);
  });

  test('Mode A (direct_interview): unlocks slot booking immediately once fee prerequisite is satisfied', () => {
    const ctx = buildContext(
      {
        effective_workflow_mode: 'direct_interview',
        screening_status: 'not_required',
        interview_invitation_status: 'not_sent',
      },
      { interview_workflow_mode: 'direct_interview' }
    );
    const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
    assert.strictEqual(gate.unlocked, true);
    assert.strictEqual(gate.mode, 'direct_interview');

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(journey.effectiveWorkflowMode, 'direct_interview');
    assert.strictEqual(journey.canBookInterviewSlot, true);
    assert.strictEqual(journey.stages[2].state, 'action_required');
    assert.strictEqual(journey.stages[2].actionLabel, 'Book Interview Slot');
    assert.strictEqual(journey.stages[2].actionUrl, '/candidate/interviews');
  });

  test('GAP-05 Mode B pending_review: Stage 3 shows in_progress with NO Book Interview Slot CTA or interviews URL', () => {
    const ctx = buildContext({
      effective_workflow_mode: 'hr_screening',
      screening_status: 'pending_review',
      interview_invitation_status: 'not_sent',
    });
    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage3 = journey.stages[2];

    assert.strictEqual(journey.effectiveWorkflowMode, 'hr_screening');
    assert.strictEqual(journey.canBookInterviewSlot, false);
    assert.strictEqual(stage3.state, 'in_progress');
    assert.strictEqual(stage3.statusBadge, 'Under HR Screening');
    assert.strictEqual(stage3.actionLabel, undefined);
    assert.strictEqual(stage3.actionUrl, undefined);
    assert.notStrictEqual(journey.nextAction?.targetUrl, '/candidate/interviews');
    assert.notStrictEqual(journey.nextAction?.buttonLabel, 'Book Interview Slot');

    const guard = validateCandidateStageAccess('interview_process', [journey], ctx.application.id);
    assert.strictEqual(guard.allowed, true); // page readable for lock notice, but booking CTA hidden
  });

  test('Mode B more_info_requested: directs candidate to #more-info dashboard section, not interview booking', () => {
    const ctx = buildContext({
      screening_status: 'more_info_requested',
      more_info_request_note: 'Please clarify field experience dates.',
    });
    const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
    assert.strictEqual(gate.unlocked, false);

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage3 = journey.stages[2];
    assert.strictEqual(stage3.state, 'action_required');
    assert.strictEqual(stage3.statusBadge, 'Info Requested');
    assert.strictEqual(stage3.actionLabel, 'Respond to HR Request');
    assert.strictEqual(stage3.actionUrl, '/candidate/dashboard#more-info');
    assert.strictEqual(journey.nextAction?.targetUrl, '/candidate/dashboard#more-info');
  });

  test('Mode B status=under_review during screening does NOT falsely complete Stage 3 or trigger On Hold Stage 4', () => {
    for (const scStatus of ['more_info_requested', 'info_submitted', 'shortlisted']) {
      const ctx = buildContext({
        status: 'under_review',
        screening_status: scStatus,
        final_selection_status: 'pending',
        interview_invitation_status: scStatus === 'shortlisted' ? 'queued' : 'not_sent',
      });
      const journey = evaluateApplicationRecruitmentJourney(ctx);
      assert.strictEqual(journey.currentStageOrder, 3, `Expected stage 3 during ${scStatus}`);
      assert.notStrictEqual(journey.stages[2].state, 'completed', `Stage 3 must NOT be completed during ${scStatus}`);
      assert.strictEqual(journey.stages[3].state, 'locked', `Stage 4 must remain locked during ${scStatus}`);
    }
  });

  test('Mode B info_submitted & shortlisted without invite delivery: stay locked without booking CTA', () => {
    for (const status of ['info_submitted', 'shortlisted']) {
      const ctx = buildContext({
        screening_status: status,
        interview_invitation_status: status === 'shortlisted' ? 'queued' : 'not_sent',
      });
      const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
      assert.strictEqual(gate.unlocked, false);

      const journey = evaluateApplicationRecruitmentJourney(ctx);
      assert.strictEqual(journey.canBookInterviewSlot, false);
      assert.strictEqual(journey.stages[2].state, 'in_progress');
      assert.strictEqual(journey.stages[2].actionUrl, undefined);
      assert.strictEqual(journey.stages[2].actionLabel, undefined);
    }
  });

  test('Mode B shortlisted + delivered active WhatsApp invitation (future expiry): unlocks slot booking', () => {
    const futureIso = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();
    const ctx = buildContext({
      screening_status: 'shortlisted',
      interview_invitation_status: 'sent',
      interview_invitation_expires_at: futureIso,
    });
    const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
    assert.strictEqual(gate.unlocked, true);
    assert.strictEqual(gate.isExpired, false);

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(journey.canBookInterviewSlot, true);
    assert.strictEqual(journey.stages[2].state, 'action_required');
    assert.strictEqual(journey.stages[2].actionLabel, 'Book Interview Slot');
    assert.strictEqual(journey.stages[2].actionUrl, '/candidate/interviews');
  });

  test('Mode B shortlisted + expired 5-day invitation: relocks slot booking and strips booking CTA', () => {
    const pastIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const ctx = buildContext({
      screening_status: 'shortlisted',
      interview_invitation_status: 'sent',
      interview_invitation_expires_at: pastIso,
    });
    const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
    assert.strictEqual(gate.unlocked, false);
    assert.strictEqual(gate.isExpired, true);

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(journey.canBookInterviewSlot, false);
    assert.strictEqual(journey.stages[2].state, 'in_progress');
    assert.strictEqual(journey.stages[2].statusBadge, 'Invitation Expired');
    assert.strictEqual(journey.stages[2].actionUrl, undefined);
    assert.strictEqual(journey.stages[2].actionLabel, undefined);
  });

  test('Mode B screening rejected: marks Stage 3 rejected and locks Stage 4 as terminal failure', () => {
    const ctx = buildContext({
      status: 'rejected',
      screening_status: 'rejected',
      screening_remarks: 'Does not meet minimum diploma requirement.',
    });
    const gate = isInterviewBookingUnlockedForApplication(ctx.application, ctx.application.job_posting);
    assert.strictEqual(gate.unlocked, false);

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(journey.stages[2].state, 'rejected');
    assert.strictEqual(journey.stages[2].statusBadge, 'Not Shortlisted');
    assert.strictEqual(journey.stages[2].actionUrl, undefined);
    assert.strictEqual(journey.stages[3].state, 'locked');
    assert.strictEqual(journey.overallStatus, 'rejected');
    assert.strictEqual(journey.overallStatusLabel, 'Application Closed (Not Shortlisted)');
  });

  test('Security Contracts (GAP-01..07 & Phase 2/3 Preservation): verify SQL, Edge Function & UI guards', () => {
    const migrationSql = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'supabase/migrations/20261204010000_rms_hr_controlled_interview_workflow.sql'),
      'utf8'
    );
    // GAP-01 & INSERT Bypass Defense: triggers MUST stay SECURITY INVOKER so current_user reflects caller role
    assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.rms_lookup_job_workflow_mode\(p_job_posting_id uuid\)/);
    assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.rms_protect_applications_privileged_columns\(\)\s+RETURNS trigger\s+LANGUAGE plpgsql\s+SET search_path = public, pg_temp/i);
    assert.doesNotMatch(migrationSql, /rms_protect_applications_privileged_columns\(\)[\s\S]{0,120}SECURITY DEFINER/i);
    assert.doesNotMatch(migrationSql, /rms_sync_application_workflow_mode\(\)[\s\S]{0,120}SECURITY DEFINER/i);
    assert.match(migrationSql, /NEW\.final_selection_status IS NOT NULL AND NEW\.final_selection_status <> 'pending'/);
    assert.match(migrationSql, /to_jsonb\(v_app\)->>'is_trashed'/);
    assert.match(migrationSql, /IF TG_OP = 'INSERT' THEN/);
    assert.match(migrationSql, /BEFORE INSERT OR UPDATE ON public\.rms_applications[\s\S]*rms_protect_applications_privileged_columns/);
    // GAP-02: INSERT + UPDATE draft sync trigger
    assert.match(migrationSql, /BEFORE INSERT OR UPDATE ON public\.rms_applications[\s\S]*rms_sync_application_workflow_mode/);
    // Rejection revokes pending/delivered invitations & delivery confirmation is idempotent/revocation-safe
    assert.match(migrationSql, /UPDATE public\.rms_interview_invitations\s+SET status = 'revoked'/);
    assert.match(migrationSql, /IF v_inv\.status = 'revoked' THEN/);
    // GAP-03: service_role only confirmation RPC
    assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.rms_confirm_interview_invitation_delivery\(/);
    assert.match(migrationSql, /GRANT EXECUTE ON FUNCTION public\.rms_confirm_interview_invitation_delivery\(.*\) TO service_role;/);
    // GAP-04: booking bypass restricted strictly to HR/Admin (not general v_is_staff)
    assert.match(migrationSql, /IF v_effective_mode = 'hr_screening' AND NOT v_is_hr_or_admin THEN/);
    // GAP-06: notification writes
    assert.match(migrationSql, /INSERT INTO public\.notifications/);

    const edgeFn = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'supabase/functions/whatsapp/index.ts'),
      'utf8'
    );
    assert.match(edgeFn, /if \(payload\.action === "issueLetterSigningOtp"\)/);
    assert.match(edgeFn, /if \(payload\.action === "sendInterviewInvitation"\)/);
    assert.match(edgeFn, /callerClient\.rpc\("rms_send_interview_invitation"/);
    assert.match(edgeFn, /serviceClient\.rpc\(\s*"rms_confirm_interview_invitation_delivery"/);

    const step4 = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/portal/steps/Step4Confirmation.tsx'),
      'utf8'
    );
    assert.match(step4, /getCandidatePaymentAuthHeaders/);
    assert.match(step4, /if \(!bookingGate\.unlocked/);
    assert.match(step4, /handleConfirmSlotBooking[\s\S]*if \(!bookingGate\.unlocked \|\| \(!isFreeJob && !isPaymentVerified\)\)/);

    const appSuccess = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/pages/ApplicationSuccess.tsx'),
      'utf8'
    );
    assert.match(appSuccess, /isInterviewBookingUnlockedForApplication/);
    assert.match(appSuccess, /canBookInterviewDirectly/);

    const jobDetail = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/pages/JobDetail.tsx'),
      'utf8'
    );
    assert.match(jobDetail, /isInterviewBookingUnlockedForApplication/);

    const payments = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/dashboard/Payments.tsx'),
      'utf8'
    );
    assert.match(payments, /isInterviewBookingUnlockedForApplication/);
    assert.match(payments, /HR Application Screening/);

    const interviewSched = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/dashboard/InterviewSchedule.tsx'),
      'utf8'
    );
    assert.match(interviewSched, /handleBookSlot[\s\S]*isInterviewBookingUnlockedForApplication/);

    const dashLayout = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/dashboard/CandidateDashboardLayout.tsx'),
      'utf8'
    );
    assert.match(dashLayout, /unreadNotifCount > 0/);

    const hrProfile = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/admin/HRCandidateProfile.tsx'),
      'utf8'
    );
    assert.match(hrProfile, /getCandidateDocumentSignedUrl/);
    assert.match(hrProfile, /screenApplication/);
    assert.match(hrProfile, /sendInterviewInvitation/);

    const apiTs = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/lib/api.ts'),
      'utf8'
    );
    assert.match(apiTs, /interview_workflow_mode.*SCHEMA_MISMATCH/s);
    assert.match(apiTs, /markCandidateNotificationRead[\s\S]*\.eq\('user_id', activeSession\.user\.id\)/);
  });
});
