import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateApplicationRecruitmentJourney,
  isInterviewBookingUnlockedForApplication,
} from '../../lib/recruitmentLifecycle.ts';
import { buildCandidateConfirmationJourney } from '../../lib/confirmationJourney.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '../../../..');

const buildCtx = (appOverrides = {}, jobOverrides = {}, payments = [], booking = null) => ({
  application: {
    id: 'app-matrix-1',
    application_number: 'ABF-APP-990001',
    status: 'submitted',
    submitted_at: '2026-12-01T10:00:00Z',
    effective_workflow_mode: 'hr_screening',
    screening_status: 'pending_review',
    interview_invitation_status: 'not_sent',
    interview_invitation_expires_at: null,
    fee_exempted: false,
    job_posting: {
      id: 'job-matrix-1',
      title: 'District Agronomist',
      application_fee_amount: 0,
      interview_workflow_mode: 'hr_screening',
      ...jobOverrides,
    },
    ...appOverrides,
  },
  payments,
  interviewBooking: booking,
  documents: [],
  appointmentLetters: [],
  trainingAllocation: null,
});

describe('MAHA-AGRI RMS — Master HR-Controlled Recruitment Workflow Matrix Suite', () => {
  test('Payment Stage Always Appears Across Free, Exempted, Pending, Verification Pending, Success & Failed States', () => {
    const freeModeA = buildCandidateConfirmationJourney({
      application: { status: 'submitted', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: { interview_workflow_mode: 'direct_interview', application_fee_amount: 0, title: 'Role' },
      isPaymentVerified: true,
    });
    const payFree = freeModeA.steps.find(s => s.id === 'payment_verification');
    assert.ok(payFree, 'Payment step must exist for Free Mode A');
    assert.equal(payFree.badgeText, 'No Application Fee');
    assert.equal(payFree.state, 'completed');

    const waivedModeB = buildCandidateConfirmationJourney({
      application: {
        status: 'submitted',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'pending_review',
        fee_exempted: true,
        fee_exemption_reason: 'SC/ST Category Exemption',
      },
      job: { interview_workflow_mode: 'hr_screening', application_fee_amount: 500, title: 'Role' },
      isPaymentVerified: false,
      latestFeePayment: { status: 'waived' },
    });
    const payWaived = waivedModeB.steps.find(s => s.id === 'payment_verification');
    assert.ok(payWaived);
    assert.equal(payWaived.badgeText, 'Application Fee Waived');
    assert.equal(waivedModeB.isFeeExempted, true);
    assert.equal(waivedModeB.isPaymentPending, false);
    assert.notEqual(waivedModeB.primaryActionKind, 'pay_fee');

    const initiatedModeA = buildCandidateConfirmationJourney({
      application: { status: 'payment_pending', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: { interview_workflow_mode: 'direct_interview', application_fee_amount: 500, title: 'Role' },
      isPaymentVerified: false,
      latestFeePayment: { status: 'initiated' },
    });
    const payInit = initiatedModeA.steps.find(s => s.id === 'payment_verification');
    assert.equal(payInit?.badgeText, 'Verification Pending');
    assert.equal(initiatedModeA.isVerificationPending, true);
    assert.notEqual(initiatedModeA.primaryActionKind, 'pay_fee', 'Must prevent duplicate payment initiation');

    const failedModeB = buildCandidateConfirmationJourney({
      application: { status: 'payment_failed', effective_workflow_mode: 'hr_screening', screening_status: 'pending_review' },
      job: { interview_workflow_mode: 'hr_screening', application_fee_amount: 500, title: 'Role' },
      isPaymentVerified: false,
      latestFeePayment: { status: 'failed' },
    });
    const payFail = failedModeB.steps.find(s => s.id === 'payment_verification');
    assert.equal(payFail?.badgeText, 'Payment Failed');
    assert.equal(failedModeB.isPaymentFailed, true);
    assert.equal(failedModeB.primaryActionKind, 'pay_fee');

    const paidSuccess = buildCandidateConfirmationJourney({
      application: { status: 'payment_successful', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: { interview_workflow_mode: 'direct_interview', application_fee_amount: 500, title: 'Role' },
      isPaymentVerified: true,
      latestFeePayment: {
        status: 'success',
        gateway_payment_id: 'pay_RZP_TX_1001',
        completed_at: '2026-12-05T11:30:00Z',
      },
    });
    const payOk = paidSuccess.steps.find(s => s.id === 'payment_verification');
    assert.equal(payOk?.badgeText, 'Payment Successful');
    assert.equal(paidSuccess.paymentTransactionRef, 'pay_RZP_TX_1001');
    assert.ok(paidSuccess.paymentDate);
  });

  test('9-Stage Lifecycle: Fee Waiver, Transaction Ref Details, On Hold, Rejected & No-Show Do Not Fall Back To Stage 9 Lock', () => {
    const waivedJourney = evaluateApplicationRecruitmentJourney(
      buildCtx(
        { fee_exempted: true, fee_exemption_reason: 'PwBD Waiver' },
        { application_fee_amount: 500 },
        [{ application_id: 'app-matrix-1', payment_type: 'application_fee', status: 'waived', amount: 500 }]
      )
    );
    assert.equal(waivedJourney.stages[1].statusBadge, 'Application Fee Waived');
    assert.equal(waivedJourney.stages[1].state, 'completed');

    const paidJourney = evaluateApplicationRecruitmentJourney(
      buildCtx(
        { status: 'payment_successful' },
        { application_fee_amount: 500 },
        [
          {
            application_id: 'app-matrix-1',
            payment_type: 'application_fee',
            status: 'success',
            amount: 500,
            gateway_payment_id: 'pay_9STAGE_01',
            completed_at: '2026-12-05T09:00:00Z',
          },
        ]
      )
    );
    assert.equal(paidJourney.stages[1].statusBadge, 'Payment Successful');
    assert.equal(paidJourney.stages[1].details?.transactionRef, 'pay_9STAGE_01');
    assert.equal(paidJourney.stages[1].details?.paymentDate, '2026-12-05T09:00:00Z');

    const preHoldJourney = evaluateApplicationRecruitmentJourney(
      buildCtx({ status: 'under_review', screening_status: 'on_hold' })
    );
    assert.equal(preHoldJourney.overallStatus, 'on_hold');
    assert.equal(preHoldJourney.currentStageId, 'interview_process');
    assert.notEqual(preHoldJourney.currentStageId, 'final_joining_letter');

    const rejJourney = evaluateApplicationRecruitmentJourney(
      buildCtx({ status: 'rejected', screening_status: 'rejected' })
    );
    assert.equal(rejJourney.overallStatus, 'rejected');
    assert.equal(rejJourney.currentStageId, 'interview_process');
    assert.notEqual(rejJourney.currentStageId, 'final_joining_letter');

    const noShowJourney = evaluateApplicationRecruitmentJourney(
      buildCtx(
        { status: 'no_show' },
        { interview_workflow_mode: 'direct_interview' },
        [],
        {
          id: 'bk-ns-1',
          application_id: 'app-matrix-1',
          slot_id: 's1',
          attendance_status: 'absent',
          no_show_recorded_at: '2026-12-04T12:00:00Z',
        }
      )
    );
    assert.notEqual(noShowJourney.stages[2].state, 'completed', 'Absent no-show must never mark Stage 3 completed');
    assert.equal(noShowJourney.stages[2].statusBadge, 'No-Show');
    assert.equal(noShowJourney.canBookInterviewSlot, false);
  });

  test('SQL Migration & UI Policy Safeguards: 10-Min Grace, 15-Day Appeal, 2nd No-Show Super Admin & Hybrid Migration Contracts', () => {
    const sqlPath = path.join(WORKSPACE_ROOT, 'supabase/migrations/20261205010000_hr_workflow_master_integration.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.is_super_admin\(\)/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rms_prevent_audit_log_mutation\(\)/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rms_grant_fee_waiver\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rms_preview_recruitment_mode_migration\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rms_switch_candidate_workflow_mode\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rms_admin_reassign_slot\(/);
    assert.match(sql, /reattempt_reschedule_count integer/);
    assert.match(sql, /no_show_count integer/);
    assert.match(sql, /interval '10 minutes'/i);
    assert.match(sql, /interval '15 days'/i);
    assert.match(sql, /p_emergency_exception boolean DEFAULT false/);
    assert.match(sql, /v_is_super := public\.is_super_admin\(\)/);

    const rescheduleMgr = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/admin/components/HRRescheduleManager.tsx'),
      'utf8'
    );
    assert.doesNotMatch(rescheduleMgr, /Draft\s*&mdash;/, 'Must not show Draft label on live reschedule manager');
    assert.match(rescheduleMgr, /req\.current_booking/, 'Must render current_booking instead of stale req.booking');

    const noShowMgr = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/admin/components/HRNoShowsAppealsManager.tsx'),
      'utf8'
    );
    assert.doesNotMatch(noShowMgr, /Draft\s*&mdash;/, 'Must not show Draft label on live no-show appeals manager');
    assert.match(noShowMgr, /Super Admin Emergency Exception Required/, '2nd No-Show must enforce Super Admin Emergency Exception control');

    const schedTsx = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/dashboard/InterviewSchedule.tsx'),
      'utf8'
    );
    assert.match(schedTsx, /reattempt_reschedule_count/, 'Candidate reschedule UI must track reattempt_reschedule_count separately');
    assert.match(schedTsx, /Book Reattempt LIVE Slot Below/, 'Approved no-show must route candidate to LIVE slot booking');
    assert.doesNotMatch(schedTsx, /Cancel Interview/, 'Candidates must never have self-service Cancel Interview button');
  });

  test('Mode B 7-Stage Confirmation Stepper Outcomes & Portal-Primary Guidance Notice', () => {
    const modeBFree = { interview_workflow_mode: 'hr_screening', application_fee_amount: 0, title: 'Extension Officer' };
    const modeBPaid = { interview_workflow_mode: 'hr_screening', application_fee_amount: 300, title: 'Extension Officer' };

    // Selected -> all 7 completed
    const selectedJourney = buildCandidateConfirmationJourney({
      application: {
        status: 'selected',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'shortlisted',
        interview_invitation_status: 'accepted_booked',
        final_selection_status: 'selected',
      },
      job: modeBPaid,
      isPaymentVerified: true,
      latestFeePayment: { status: 'success', gateway_payment_id: 'pay_sel_7', completed_at: '2026-12-05T08:00:00Z' },
    });
    assert.equal(selectedJourney.steps.length, 7);
    assert.equal(selectedJourney.steps[6].id, 'final_evaluation');
    assert.equal(selectedJourney.steps[6].title, 'Final Evaluation & Selection');
    assert.equal(selectedJourney.steps[6].state, 'completed');
    assert.equal(selectedJourney.steps[6].badgeText, 'Selected');
    assert.equal(selectedJourney.steps.every(s => s.state === 'completed'), true);

    // Rejected post-interview -> stops cleanly at Stage 7 closed
    const finalRej = buildCandidateConfirmationJourney({
      application: {
        status: 'rejected',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'shortlisted',
        interview_invitation_status: 'accepted_booked',
        final_selection_status: 'rejected',
      },
      job: modeBFree,
      isPaymentVerified: true,
    });
    assert.equal(finalRej.steps.length, 7);
    assert.equal(finalRej.steps[5].state, 'completed');
    assert.equal(finalRej.steps[6].state, 'closed');
    assert.equal(finalRej.steps[6].badgeText, 'Rejected');

    // On Hold post-interview -> stops cleanly at Stage 7 on_hold + shows Portal Update Notice
    const finalHold = buildCandidateConfirmationJourney({
      application: {
        status: 'under_review',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'shortlisted',
        interview_invitation_status: 'accepted_booked',
        final_selection_status: 'on_hold',
      },
      job: modeBFree,
      isPaymentVerified: true,
    });
    assert.equal(finalHold.steps[6].state, 'on_hold');
    assert.equal(finalHold.steps[6].badgeText, 'On Hold');
    assert.equal(finalHold.showPortalUpdateNotice, true);

    // Further Evaluation Required -> Stage 7 current
    const furtherEval = buildCandidateConfirmationJourney({
      application: {
        status: 'interview_completed',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'shortlisted',
        interview_invitation_status: 'accepted_booked',
        final_selection_status: 'further_evaluation',
      },
      job: modeBFree,
      isPaymentVerified: true,
    });
    assert.equal(furtherEval.steps[5].state, 'completed');
    assert.equal(furtherEval.steps[6].state, 'current');
    assert.equal(furtherEval.steps[6].badgeText, 'Further Evaluation Required');
    assert.equal(furtherEval.showPortalUpdateNotice, true);

    // Screening On Hold -> stops cleanly at Stage 3 on_hold (never completes Stages 4..7)
    const scrHold = buildCandidateConfirmationJourney({
      application: {
        status: 'under_review',
        effective_workflow_mode: 'hr_screening',
        screening_status: 'on_hold',
        interview_invitation_status: 'not_sent',
      },
      job: modeBFree,
      isPaymentVerified: true,
    });
    assert.equal(scrHold.steps[2].state, 'on_hold');
    assert.equal(scrHold.steps[6].state, 'upcoming');
    assert.equal(scrHold.showPortalUpdateNotice, true);

    // Mode A preserves exact 4-stage count
    const modeAFree = buildCandidateConfirmationJourney({
      application: { status: 'submitted', effective_workflow_mode: 'direct_interview', screening_status: 'not_required' },
      job: { interview_workflow_mode: 'direct_interview', application_fee_amount: 0, title: 'Extension Officer' },
      isPaymentVerified: true,
    });
    assert.equal(modeAFree.steps.length, 4);

    // ConfirmationJourneySection UI renders animated Bell, Important badge, Stay Updated heading & reduced-motion guard
    const sectionSrc = fs.readFileSync(
      path.join(WORKSPACE_ROOT, 'src/careers/components/ConfirmationJourneySection.tsx'),
      'utf8'
    );
    assert.match(sectionSrc, /Bell/);
    assert.match(sectionSrc, /Important/);
    assert.match(sectionSrc, /useReducedMotion/);
    assert.match(sectionSrc, /Stay Updated on the Recruitment Portal/);
    assert.match(sectionSrc, /portalUpdateResponsibilityCopy/);
  });
});
