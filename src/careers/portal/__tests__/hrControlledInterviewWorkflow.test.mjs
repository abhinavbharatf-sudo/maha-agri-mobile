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
import { buildCandidateConfirmationJourney } from '../../lib/confirmationJourney.ts';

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

  test('Mode Switch Reason Dropdown, Conditional Remarks, Audit Immutability & Candidate Privacy Contracts', () => {
    const constantsTs = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/lib/constants.ts'),
      'utf8'
    );
    const expectedOptions = [
      ['management_decision', 'Management Decision'],
      ['recruitment_strategy_change', 'Recruitment Strategy Change'],
      ['high_application_volume', 'High Application Volume'],
      ['low_application_volume', 'Low Application Volume'],
      ['hr_screening_requirement', 'HR Screening Requirement'],
      ['interview_capacity_constraints', 'Interview Capacity Constraints'],
      ['urgent_recruitment_requirement', 'Urgent Recruitment Requirement'],
      ['job_role_eligibility_change', 'Job Role / Eligibility Change'],
      ['other', 'Other'],
    ];
    for (const [code, label] of expectedOptions) {
      assert.ok(constantsTs.includes(`code: '${code}'`), `Missing reason code ${code}`);
      assert.ok(constantsTs.includes(`label: '${label}'`), `Missing reason label ${label}`);
    }

    const editorTsx = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/admin/HRJobPostingEditor.tsx'),
      'utf8'
    );
    assert.ok(editorTsx.includes('<option value="">Select Reason</option>'), 'Dropdown placeholder must be Select Reason');
    assert.ok(editorTsx.includes('mode-switch-reason-select'), 'Dropdown element must replace free-text input');
    assert.ok(editorTsx.includes("modeSwitchReasonCode === 'other'"), 'Other selection must conditionally render mandatory remarks');
    assert.ok(!editorTsx.includes('Explain why interview workflow mode is being switched mid-campaign'), 'Legacy free-text textarea must be removed');

    const apiTs = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/lib/api.ts'),
      'utf8'
    );
    assert.ok(apiTs.includes('sanitized.mode_updated_by = null;'), 'sanitizePublicJob must strip mode_updated_by');
    assert.ok(apiTs.includes('sanitized.created_by = null;'), 'sanitizePublicJob must strip created_by');
    assert.ok(apiTs.includes('withTransientFetchRetry'), 'api.ts must retry transient fetch failures');
    assert.ok(!apiTs.includes("from('rms_applications' as never)\n      .select('created_at')\n      .eq('job_posting_id', jobId)\n      .or('is_trashed"), 'getJobHealth must not query non-existent rms_applications.is_trashed');

    const migSql = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'supabase/migrations/20261204020000_rms_mode_audit_structured_reasons.sql'),
      'utf8'
    );
    assert.ok(migSql.includes('BEFORE UPDATE OR DELETE ON public.rms_job_recruitment_mode_audit'), 'Audit table must be immutable');
    assert.ok(migSql.includes('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.rms_job_recruitment_mode_audit FROM authenticated'), 'Authenticated role cannot write directly to audit log');
    assert.ok(migSql.includes('(public.is_admin() OR public.is_hr_or_admin())'), 'Only HR/Admin roles can read mode audit log');
    assert.ok(!migSql.includes('public.is_staff()'), 'Generic non-HR staff must not read mode audit log');
  });

  test('Admin UI Mode A/B Ordering & Candidate Portal Stage 1-5 Confirmation Contracts', () => {
    const editorTsx = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/admin/HRJobPostingEditor.tsx'),
      'utf8'
    );
    const modeAIdx = editorTsx.indexOf('Mode A: Direct Interview Booking');
    const modeBIdx = editorTsx.indexOf('Mode B: HR Application Screening');
    assert.ok(modeAIdx !== -1 && modeBIdx !== -1 && modeAIdx < modeBIdx, 'Mode A must render before Mode B in Admin UI');

    const portalApiTs = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/portal/api.ts'),
      'utf8'
    );
    assert.ok(portalApiTs.includes('candidateSupabase'), 'portal/api.ts must use candidateSupabase for candidate RPCs');
    assert.ok(portalApiTs.includes("resolved.data.status !== 'draft'"), 'submitCandidateApplication must never treat unsubmitted drafts as already submitted');
    assert.ok(!portalApiTs.includes("eq('status', 'draft')\n      .or('is_trashed"), 'loadCandidateDraft must not query non-existent rms_applications.is_trashed');

    const step4Tsx = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/portal/steps/Step4Confirmation.tsx'),
      'utf8'
    );
    const journeySectionTsx = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/components/ConfirmationJourneySection.tsx'),
      'utf8'
    );
    assert.ok(step4Tsx.includes('buildCandidateConfirmationJourney'), 'Step4Confirmation must use buildCandidateConfirmationJourney');
    assert.ok(journeySectionTsx.includes('Your Selection Journey'), 'ConfirmationJourneySection must render Your Selection Journey');
    assert.ok(journeySectionTsx.includes('Book Your Interview Slot'), 'ConfirmationJourneySection must expose Book Your Interview Slot CTA');
  });

  test('Candidate Confirmation Stepper: All 11 Mode A & Mode B Dynamic States', () => {
    const modeBJob = { interview_workflow_mode: 'hr_screening', application_fee_amount: 0, title: 'Field Officer' };
    const modeAFreeJob = { interview_workflow_mode: 'direct_interview', application_fee_amount: 0, title: 'Field Officer' };
    const modeAPaidJob = { interview_workflow_mode: 'direct_interview', application_fee_amount: 500, title: 'Field Officer' };

    // 1 & 2. Mode B newly submitted / awaiting evaluation (7-Stage Flow + Portal Primary Guidance)
    const b1 = buildCandidateConfirmationJourney({
      application: { status: 'submitted', effective_workflow_mode: 'hr_screening', screening_status: 'pending_review', interview_invitation_status: 'not_sent' },
      job: modeBJob,
      isPaymentVerified: true,
    });
    assert.deepEqual(
      b1.steps.map(s => s.title),
      [
        'Application Submitted',
        'Application Fee Payment',
        'Application Screening',
        'Interview Slot Booking Invitation',
        'Interview Slot Booked',
        'Interview',
        'Final Evaluation & Selection',
      ]
    );
    assert.equal(b1.steps.length, 7);
    assert.equal(b1.steps[0].state, 'completed');
    assert.equal(b1.steps[1].badgeText, 'No Application Fee');
    assert.equal(b1.steps[2].state, 'current');
    assert.equal(b1.steps[3].state, 'upcoming');
    assert.equal(b1.steps[6].state, 'upcoming');
    assert.equal(b1.canBookInterview, false);
    assert.equal(b1.guidanceTitle, 'What Should You Do Now?');
    assert.match(b1.guidanceMessage, /Your application has been successfully submitted\. No immediate action is required at this stage\./);
    assert.equal(b1.showPortalUpdateNotice, true);
    assert.equal(b1.portalUpdateSubheading, 'Stay Updated on the Recruitment Portal');
    assert.match(b1.portalUpdatePrimaryCopy || '', /Official ABHINAV BHARAT FOUNDATION Recruitment Portal regularly and sign in using the mobile number/);
    assert.equal(
      b1.portalUpdateResponsibilityCopy,
      'Important: Candidates are responsible for regularly checking the Recruitment Portal for updates related to their applications.'
    );
    assert.match(b1.portalUpdateSecondaryCopy || '', /even if you do not receive a WhatsApp message/);

    // 3. Mode B information requested
    const b3 = buildCandidateConfirmationJourney({
      application: { status: 'under_review', effective_workflow_mode: 'hr_screening', screening_status: 'more_info_requested', more_info_request_note: 'Upload degree marksheet.', interview_invitation_status: 'not_sent' },
      job: modeBJob,
      isPaymentVerified: true,
    });
    assert.equal(b3.steps[2].state, 'action_required');
    assert.equal(b3.steps[2].description, 'Upload degree marksheet.');
    assert.equal(b3.canBookInterview, false);

    // 4. Mode B shortlisted, invitation not issued yet
    const b4 = buildCandidateConfirmationJourney({
      application: { status: 'under_review', effective_workflow_mode: 'hr_screening', screening_status: 'shortlisted', interview_invitation_status: 'not_sent' },
      job: modeBJob,
      isPaymentVerified: true,
    });
    assert.equal(b4.steps[2].state, 'completed');
    assert.equal(b4.steps[3].state, 'current');
    assert.equal(b4.canBookInterview, false);

    // 5. Mode B valid 5-day invitation issued
    const now = Date.parse('2026-12-05T09:00:00Z');
    const validExpiry = '2026-12-10T09:00:00Z';
    const b5 = buildCandidateConfirmationJourney({
      application: { status: 'interview_slot_pending', effective_workflow_mode: 'hr_screening', screening_status: 'shortlisted', interview_invitation_status: 'sent', interview_invitation_expires_at: validExpiry },
      job: modeBJob,
      isPaymentVerified: true,
      nowMs: now,
    });
    assert.equal(b5.steps[3].state, 'completed');
    assert.equal(b5.steps[4].state, 'current');
    assert.equal(b5.canBookInterview, true);
    assert.equal(b5.primaryActionKind, 'book_slot');

    // 6. Mode B expired invitation
    const b6 = buildCandidateConfirmationJourney({
      application: { status: 'interview_slot_pending', effective_workflow_mode: 'hr_screening', screening_status: 'shortlisted', interview_invitation_status: 'sent', interview_invitation_expires_at: '2026-12-04T09:00:00Z' },
      job: modeBJob,
      isPaymentVerified: true,
      nowMs: now,
    });
    assert.equal(b6.steps[3].state, 'expired');
    assert.equal(b6.canBookInterview, false);
    assert.equal(b6.primaryActionKind, 'dashboard');

    // 7. Mode B interview booked (Stage 5 completed, Stage 6 Interview Scheduled/current, Stage 7 Final Evaluation & Selection MUST NOT be completed yet)
    const sampleBooking = {
      id: 'bk-1',
      application_id: 'app-1',
      slot_id: 'slot-1',
      candidate_id: 'cand-1',
      status: 'confirmed',
      booked_at: '2026-12-05T10:00:00Z',
      slot: { id: 'slot-1', slot_date: '2026-12-08', slot_time: '11:00:00', mode: 'online', capacity: 5, booked_count: 1, status: 'open', job_posting_id: 'j1', created_at: '' },
    };
    const b7 = buildCandidateConfirmationJourney({
      application: { status: 'interview_scheduled', effective_workflow_mode: 'hr_screening', screening_status: 'shortlisted', interview_invitation_status: 'accepted_booked' },
      job: modeBJob,
      isPaymentVerified: true,
      interviewBooking: sampleBooking,
    });
    assert.equal(b7.isBooked, true);
    assert.equal(b7.canBookInterview, false);
    assert.equal(b7.steps[4].state, 'completed');
    assert.equal(b7.steps[5].state, 'current');
    assert.equal(b7.steps[5].badgeText, 'Scheduled');
    assert.equal(b7.steps[6].state, 'upcoming');
    assert.match(b7.steps[5].description, /11:00 AM/);

    // 8 & 10. Mode A free application submitted -> immediately eligible for interview booking (Payment step shows No Application Fee)
    const aFree = buildCandidateConfirmationJourney({
      application: { status: 'submitted', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: modeAFreeJob,
      isPaymentVerified: true,
    });
    assert.deepEqual(
      aFree.steps.map(s => s.title),
      ['Application Submitted', 'Application Fee Payment', 'Interview Slot Booked', 'Interview']
    );
    assert.equal(aFree.steps[1].badgeText, 'No Application Fee');
    assert.equal(aFree.canBookInterview, true);
    assert.equal(aFree.primaryActionKind, 'book_slot');

    // 9. Mode A payment pending -> shows Payment Pending in Application Fee Payment, blocks booking
    const aPayPending = buildCandidateConfirmationJourney({
      application: { status: 'payment_pending', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: modeAPaidJob,
      isPaymentVerified: false,
    });
    assert.deepEqual(
      aPayPending.steps.map(s => s.title),
      ['Application Submitted', 'Application Fee Payment', 'Interview Slot Booked', 'Interview']
    );
    assert.equal(aPayPending.steps[1].state, 'action_required');
    assert.equal(aPayPending.steps[1].badgeText, 'Payment Pending');
    assert.equal(aPayPending.canBookInterview, false);
    assert.equal(aPayPending.primaryActionKind, 'pay_fee');

    // 10b. Mode A paid & verified -> ready to book
    const aPaidOk = buildCandidateConfirmationJourney({
      application: { status: 'payment_successful', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: modeAPaidJob,
      isPaymentVerified: true,
      latestFeePayment: { status: 'success', gateway_payment_id: 'pay_tx_900', completed_at: '2026-12-05T10:15:00Z' },
    });
    assert.equal(aPaidOk.steps[1].state, 'completed');
    assert.equal(aPaidOk.steps[1].badgeText, 'Payment Successful');
    assert.match(aPaidOk.steps[1].description, /pay_tx_900/);
    assert.equal(aPaidOk.steps[2].state, 'current');
    assert.equal(aPaidOk.canBookInterview, true);

    // 11. Mode A interview booked -> confirmed date/time replaces booking CTA
    const aBooked = buildCandidateConfirmationJourney({
      application: { status: 'interview_scheduled', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: modeAFreeJob,
      isPaymentVerified: true,
      interviewBooking: sampleBooking,
    });
    assert.equal(aBooked.isBooked, true);
    assert.equal(aBooked.canBookInterview, false);
    assert.equal(aBooked.steps.every(s => s.state === 'completed'), true);
    assert.equal(aBooked.primaryActionKind, 'dashboard');
  });
});
