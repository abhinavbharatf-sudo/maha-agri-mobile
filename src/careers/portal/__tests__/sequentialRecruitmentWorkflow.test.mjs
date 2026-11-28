import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateApplicationRecruitmentJourney,
  validateCandidateStageAccess,
  PREREQUISITE_LOCK_MESSAGES,
} from '../../lib/recruitmentLifecycle.ts';

describe('MAHA-AGRI RMS — Strict Sequential Recruitment Workflow & Lifecycle Suite', () => {

  // Base mock factory
  const createBaseContext = (overrides = {}) => {
    const baseApp = {
      id: 'app-001',
      application_number: 'MAHA-2026-001',
      status: 'submitted',
      submitted_at: '2026-11-20T10:00:00Z',
      final_selection_status: null,
      job_posting: {
        id: 'job-101',
        title: 'Taluka Agriculture Officer (TAO)',
        application_fee_amount: 500,
      },
    };

    return {
      application: { ...baseApp, ...(overrides.application || {}) },
      payments: overrides.payments || [],
      interviewBooking: overrides.interviewBooking !== undefined ? overrides.interviewBooking : null,
      documents: overrides.documents || [],
      appointmentLetters: overrides.appointmentLetters || [],
      trainingAllocation: overrides.trainingAllocation !== undefined ? overrides.trainingAllocation : null,
    };
  };

  test('Scenario 1: App submitted with paid job + fee pending => Stage 2 active, Stages 3 to 9 strictly LOCKED', () => {
    const ctx = createBaseContext({
      application: { status: 'payment_pending' },
      payments: [], // no payments made
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 1: Submitted
    assert.strictEqual(journey.stages[0].id, 'application_submitted');
    assert.strictEqual(journey.stages[0].state, 'completed');
    assert.strictEqual(journey.stages[0].isLocked, false);

    // Stage 2: Payment Action Required
    assert.strictEqual(journey.stages[1].id, 'application_payment');
    assert.strictEqual(journey.stages[1].state, 'action_required');
    assert.strictEqual(journey.stages[1].isLocked, false);

    // Stages 3-9 must be strictly locked
    for (let i = 2; i < 9; i++) {
      const stage = journey.stages[i];
      assert.strictEqual(stage.isLocked, true, `Stage ${stage.id} should be locked`);
      assert.strictEqual(stage.state, 'locked', `Stage ${stage.id} state should be locked`);
      assert.ok(stage.lockReason, `Stage ${stage.id} must provide a lock reason`);
    }

    assert.strictEqual(journey.stages[2].lockReason, PREREQUISITE_LOCK_MESSAGES.interview_process);
    assert.strictEqual(journey.nextAction?.stageId, 'application_payment');
    assert.strictEqual(journey.nextAction?.priority, 'urgent');
  });

  test('Scenario 2: Free Job Application (fee == 0) => Stage 2 not_applicable, Stage 3 immediately UNLOCKED', () => {
    const ctx = createBaseContext({
      application: {
        status: 'submitted',
        job_posting: { id: 'job-free', title: 'Agri Drone Trainee', application_fee_amount: 0 },
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[1].id, 'application_payment');
    assert.strictEqual(journey.stages[1].state, 'not_applicable');
    assert.strictEqual(journey.stages[1].isLocked, false);

    // Stage 3: Interview Process should be unlocked and ready for booking
    assert.strictEqual(journey.stages[2].id, 'interview_process');
    assert.strictEqual(journey.stages[2].state, 'action_required');
    assert.strictEqual(journey.stages[2].isLocked, false);
    assert.strictEqual(journey.nextAction?.stageId, 'interview_process');
  });

  test('Scenario 3: Application fee paid => Stage 2 completed, Stage 3 unlocked for slot booking without HR pre-screening', () => {
    const ctx = createBaseContext({
      application: { status: 'submitted' },
      payments: [
        {
          id: 'pay-1',
          application_id: 'app-001',
          payment_type: 'application_fee',
          payment_status: 'completed',
          amount: 500,
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[1].state, 'completed');
    assert.strictEqual(journey.stages[2].id, 'interview_process');
    assert.strictEqual(journey.stages[2].state, 'action_required');
    assert.strictEqual(journey.stages[2].isLocked, false);
    assert.strictEqual(journey.stages[2].actionUrl, '/candidate/interviews');

    // Stage 4 (Selection Result) must remain locked
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].isLocked, true);
  });

  test('Scenario 4: Interview scheduled => Stage 3 in_progress, Stages 4 to 9 locked', () => {
    const ctx = createBaseContext({
      application: { status: 'interview_scheduled' },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      interviewBooking: {
        id: 'book-1',
        application_id: 'app-001',
        booking_status: 'confirmed',
        attendance_status: null,
        slot: {
          slot_date: '2026-12-05',
          slot_time: '10:00:00',
          mode: 'offline',
          location_or_link: 'Pune Agri Center',
        },
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[2].id, 'interview_process');
    assert.strictEqual(journey.stages[2].state, 'in_progress');
    assert.strictEqual(journey.stages[2].statusBadge, 'Scheduled');

    // Stage 4 (Selection Result) is locked until interview is completed and evaluated
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].isLocked, true);
    assert.strictEqual(journey.stages[3].lockReason, PREREQUISITE_LOCK_MESSAGES.selection_result);
  });

  test('Scenario 5: Interview attended (Present) but evaluation pending => Stage 3 in_progress (Review in Progress), Stages 4-9 locked', () => {
    const ctx = createBaseContext({
      application: { status: 'interview_scheduled', final_selection_status: null },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      interviewBooking: {
        id: 'book-1',
        application_id: 'app-001',
        booking_status: 'confirmed',
        attendance_status: 'present',
        session: null, // No completed session yet
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[2].id, 'interview_process');
    assert.strictEqual(journey.stages[2].state, 'in_progress');
    assert.strictEqual(journey.stages[2].statusBadge, 'Review in Progress');

    // Selection Result remains locked
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].isLocked, true);
  });

  test('Scenario 6: Interview result REJECTED => Stage 3 completed, Stage 4 rejected (Not Selected), Stages 5-9 locked/closed', () => {
    const ctx = createBaseContext({
      application: { status: 'rejected', final_selection_status: 'rejected' },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      interviewBooking: {
        id: 'book-1',
        application_id: 'app-001',
        booking_status: 'confirmed',
        attendance_status: 'present',
        session: { status: 'completed' },
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.overallStatus, 'rejected');
    assert.strictEqual(journey.stages[2].state, 'completed'); // Interview was attended/completed
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].state, 'rejected');
    assert.strictEqual(journey.stages[3].statusBadge, 'Not Selected');

    // Stages 5 to 9 must be locked and closed
    for (let i = 4; i < 9; i++) {
      assert.strictEqual(journey.stages[i].isLocked, true);
    }
  });

  test('Scenario 7: Interview result SELECTED => Stage 3 completed, Stage 4 completed (Selected), Stage 5 (Document Verification) UNLOCKED and action_required', () => {
    const ctx = createBaseContext({
      application: { status: 'selected', final_selection_status: 'selected' },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      interviewBooking: {
        id: 'book-1',
        application_id: 'app-001',
        booking_status: 'confirmed',
        attendance_status: 'present',
        session: { status: 'completed' },
      },
      documents: [], // no docs uploaded yet
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[2].state, 'completed');
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].state, 'completed');
    assert.strictEqual(journey.stages[3].statusBadge, 'Selected');

    // Stage 5 (Document Verification) Unlocked!
    assert.strictEqual(journey.stages[4].id, 'document_verification');
    assert.strictEqual(journey.stages[4].isLocked, false);
    assert.strictEqual(journey.stages[4].state, 'action_required');
    assert.strictEqual(journey.stages[4].actionUrl, '/candidate/documents');

    // Stage 6 (Provisional Call Letter) is locked until all mandatory docs are verified
    assert.strictEqual(journey.stages[5].id, 'provisional_call_letter');
    assert.strictEqual(journey.stages[5].isLocked, true);
    assert.strictEqual(journey.stages[5].lockReason, PREREQUISITE_LOCK_MESSAGES.provisional_call_letter);
  });

  test('Scenario 8: Documents uploaded and verified by HR + Provisional Call Letter issued => Stage 5 completed, Stage 6 (Provisional Call Letter) UNLOCKED & action_required', () => {
    const ctx = createBaseContext({
      application: { status: 'selected', final_selection_status: 'selected' },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'photo', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd3', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      appointmentLetters: [
        {
          id: 'let-1',
          application_id: 'app-001',
          letter_number: 'MAHA/CALL/2026/001',
          letter_type: 'provisional',
          signature_status: 'pending',
          issued_at: '2026-11-24T12:00:00Z',
          onboarding_payment_status: 'pending',
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 5: Completed
    assert.strictEqual(journey.stages[4].id, 'document_verification');
    assert.strictEqual(journey.stages[4].state, 'completed');

    // Stage 6: Provisional Call Letter is action_required (awaiting candidate digital signature)
    assert.strictEqual(journey.stages[5].id, 'provisional_call_letter');
    assert.strictEqual(journey.stages[5].isLocked, false);
    assert.strictEqual(journey.stages[5].state, 'action_required');
    assert.strictEqual(journey.stages[5].actionUrl, '/candidate/letters');
    assert.strictEqual(journey.stages[5].statusBadge, 'Sign Required');

    // Stage 7 (Onboarding Process) is locked until provisional letter is signed
    assert.strictEqual(journey.stages[6].id, 'onboarding_process');
    assert.strictEqual(journey.stages[6].isLocked, true);
    assert.strictEqual(journey.stages[6].lockReason, PREREQUISITE_LOCK_MESSAGES.onboarding_process);
  });

  test('Scenario 9: Call Letter signed + Onboarding fee required => Stage 7 active (Payment Required), Stage 8 (Training) locked', () => {
    const ctx = createBaseContext({
      application: { status: 'onboarding_pending', final_selection_status: 'selected' },
      appointmentLetters: [
        {
          id: 'let-1',
          application_id: 'app-001',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'pending',
        },
      ],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'photo', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd3', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        // onboarding fee not yet completed
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 6: Signed & Completed
    assert.strictEqual(journey.stages[5].id, 'provisional_call_letter');
    assert.strictEqual(journey.stages[5].state, 'completed');
    assert.strictEqual(journey.stages[5].statusBadge, 'Signed');

    // Stage 7: Onboarding Process is action_required (sub-process: Onboarding Fee Required)
    assert.strictEqual(journey.stages[6].id, 'onboarding_process');
    assert.strictEqual(journey.stages[6].state, 'action_required');
    assert.strictEqual(journey.stages[6].statusBadge, 'Payment Required');
    assert.strictEqual(journey.stages[6].actionUrl, '/candidate/payments');

    // Stage 8: Training is LOCKED until onboarding fee is paid
    assert.strictEqual(journey.stages[7].id, 'training');
    assert.strictEqual(journey.stages[7].isLocked, true);
    assert.strictEqual(journey.stages[7].lockReason, PREREQUISITE_LOCK_MESSAGES.training);
  });

  test('Scenario 10: Onboarding fee paid => Stage 7 (Onboarding) completed, Stage 8 (Training) UNLOCKED & in progress with real batch', () => {
    const ctx = createBaseContext({
      application: { status: 'training_pending', final_selection_status: 'selected' },
      appointmentLetters: [
        {
          id: 'let-1',
          application_id: 'app-001',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'completed',
        },
      ],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'photo', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd3', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        { id: 'p2', application_id: 'app-001', payment_type: 'onboarding_fee', payment_status: 'completed', amount: 2000 },
      ],
      trainingAllocation: {
        id: 'tr-1',
        application_id: 'app-001',
        batch_id: 'batch-101',
        attendance_percentage: 60,
        completion_status: 'in_progress',
        batch: {
          batch_code: 'BATCH-2026-PUNE-01',
          course_name: 'MAHA-AGRI TAO EDP Induction',
          start_date: '2026-12-01',
        },
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 7: Completed
    assert.strictEqual(journey.stages[6].id, 'onboarding_process');
    assert.strictEqual(journey.stages[6].state, 'completed');

    // Stage 8: Training Unlocked and in_progress
    assert.strictEqual(journey.stages[7].id, 'training');
    assert.strictEqual(journey.stages[7].isLocked, false);
    assert.strictEqual(journey.stages[7].state, 'in_progress');
    assert.strictEqual(journey.stages[7].statusBadge, 'Batch Assigned');
    assert.strictEqual(journey.stages[7].actionUrl, '/candidate/training');

    // Stage 9: Final Joining Letter is locked until training is completed
    assert.strictEqual(journey.stages[8].id, 'final_joining_letter');
    assert.strictEqual(journey.stages[8].isLocked, true);
    assert.strictEqual(journey.stages[8].lockReason, PREREQUISITE_LOCK_MESSAGES.final_joining_letter);
  });

  test('Scenario 11: Training completed + Final Joining Letter issued (Joining Pending vs Actually Joined)', () => {
    // 11A: Final letter issued, candidate has not yet confirmed joining -> Joining Pending
    const ctxIssued = createBaseContext({
      application: { status: 'appointment_issued', final_selection_status: 'selected' },
      appointmentLetters: [
        { id: 'let-1', application_id: 'app-001', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'completed' },
        {
          id: 'let-2',
          application_id: 'app-001',
          letter_number: 'MAHA/FINAL/2026/999',
          letter_type: 'final',
          signature_status: 'pending',
          joining_date: '2026-12-30',
          joining_venue: 'District Agri Office, Pune',
          issued_at: '2026-12-20T10:00:00Z',
        },
      ],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        { id: 'p2', application_id: 'app-001', payment_type: 'onboarding_fee', payment_status: 'completed', amount: 2000 },
      ],
      trainingAllocation: {
        id: 'tr-1',
        application_id: 'app-001',
        batch_id: 'batch-101',
        attendance_percentage: 100,
        completion_status: 'completed',
      },
    });

    const journeyIssued = evaluateApplicationRecruitmentJourney(ctxIssued);
    assert.strictEqual(journeyIssued.stages[7].state, 'completed'); // Training completed
    assert.strictEqual(journeyIssued.stages[8].id, 'final_joining_letter');
    assert.strictEqual(journeyIssued.stages[8].isLocked, false);
    assert.strictEqual(journeyIssued.stages[8].statusBadge, 'Joining Pending');
    assert.notStrictEqual(journeyIssued.stages[8].statusBadge, 'Joined');

    // 11B: Candidate confirmed joining -> Officially Joined (100% complete)
    const ctxJoined = createBaseContext({
      ...ctxIssued,
      application: { ...ctxIssued.application, status: 'completed' },
      appointmentLetters: [
        ctxIssued.appointmentLetters[0],
        { ...ctxIssued.appointmentLetters[1], signature_status: 'signed' },
      ],
    });

    const journeyJoined = evaluateApplicationRecruitmentJourney(ctxJoined);
    assert.strictEqual(journeyJoined.stages[8].state, 'completed');
    assert.strictEqual(journeyJoined.stages[8].statusBadge, 'Joined');
    assert.strictEqual(journeyJoined.overallStatus, 'completed');
    assert.strictEqual(journeyJoined.progressPercentage, 100);
    assert.strictEqual(journeyJoined.completedStagesCount, 9);
  });

  test('Scenario 12: Multi-Application Lifecycle Isolation & Route Guard Helper', () => {
    // Candidate has 2 applications:
    // App 1: In training stage (unlocked)
    // App 2: Just submitted, payment pending (training locked)
    const ctxApp1 = createBaseContext({
      application: { id: 'app-001', application_number: 'APP-1', status: 'training_pending', final_selection_status: 'selected' },
      payments: [
        { id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        { id: 'p2', application_id: 'app-001', payment_type: 'onboarding_fee', payment_status: 'completed', amount: 2000 },
      ],
      appointmentLetters: [{ id: 'l1', application_id: 'app-001', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'completed' }],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'photo', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd3', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      trainingAllocation: { id: 't1', application_id: 'app-001', batch_id: 'b1', attendance_percentage: 50, completion_status: 'in_progress' },
    });

    const ctxApp2 = createBaseContext({
      application: { id: 'app-002', application_number: 'APP-2', status: 'payment_pending' },
      payments: [],
    });

    const journey1 = evaluateApplicationRecruitmentJourney(ctxApp1);
    const journey2 = evaluateApplicationRecruitmentJourney(ctxApp2);

    // App 1 progress vs App 2 progress
    assert.strictEqual(journey1.stages.find(s => s.id === 'training')?.isLocked, false);
    assert.strictEqual(journey2.stages.find(s => s.id === 'training')?.isLocked, true);

    // Validate Route Guard Helper for Training
    // Targeting App 1: ALLOWED
    const accessApp1 = validateCandidateStageAccess('training', [journey1, journey2], 'app-001');
    assert.strictEqual(accessApp1.allowed, true);

    // Targeting App 2: BLOCKED with specific prerequisite message
    const accessApp2 = validateCandidateStageAccess('training', [journey1, journey2], 'app-002');
    assert.strictEqual(accessApp2.allowed, false);
    assert.strictEqual(accessApp2.blockingReason, PREREQUISITE_LOCK_MESSAGES.training);

    // Checking global access (without specific activeApp): ALLOWED because App 1 qualifies
    const globalAccess = validateCandidateStageAccess('training', [journey1, journey2]);
    assert.strictEqual(globalAccess.allowed, true);
    assert.strictEqual(globalAccess.eligibleApplicationId, 'app-001');

    // Checking stage that neither qualifies for (e.g. final_joining_letter)
    const accessFinal = validateCandidateStageAccess('final_joining_letter', [journey1, journey2]);
    assert.strictEqual(accessFinal.allowed, false);
    assert.strictEqual(accessFinal.blockingReason, PREREQUISITE_LOCK_MESSAGES.final_joining_letter);
  });

  test('Scenario 13: Fee WAIVED on provisional letter without cash payment => Stage 7 satisfied (Fee Waived), Stage 8 UNLOCKED', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-w1',
        application_number: 'APP-W1',
        status: 'selected',
        final_selection_status: 'selected',
      },
      documents: [
        { id: 'd1', application_id: 'app-w1', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-w1', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-w1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
      ],
      appointmentLetters: [
        {
          id: 'let-w1',
          application_id: 'app-w1',
          letter_number: 'PROV-W1',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'waived',
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage7 = journey.stages.find(s => s.id === 'onboarding_process');
    const stage8 = journey.stages.find(s => s.id === 'training');

    assert.strictEqual(stage7.state, 'completed');
    assert.strictEqual(stage7.statusBadge, 'Fee Waived');
    assert.strictEqual(stage7.isLocked, false);
    assert.strictEqual(stage8.isLocked, false);
  });

  test('Scenario 14: Fee NOT APPLICABLE on provisional letter => Stage 7 satisfied (Completed/Not Applicable), Stage 8 UNLOCKED', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-na1',
        application_number: 'APP-NA1',
        status: 'selected',
        final_selection_status: 'selected',
      },
      documents: [
        { id: 'd1', application_id: 'app-na1', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-na1', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-na1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
      ],
      appointmentLetters: [
        {
          id: 'let-na1',
          application_id: 'app-na1',
          letter_number: 'PROV-NA1',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'not_applicable',
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage7 = journey.stages.find(s => s.id === 'onboarding_process');
    const stage8 = journey.stages.find(s => s.id === 'training');

    assert.strictEqual(stage7.state, 'completed');
    assert.strictEqual(stage7.isLocked, false);
    assert.strictEqual(stage8.isLocked, false);
  });

  test('Scenario 15: Conflict: Letter waived + real payment success => Stage 7 completed, ledger priority respected', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-c1',
        application_number: 'APP-C1',
        status: 'selected',
        final_selection_status: 'selected',
      },
      documents: [
        { id: 'd1', application_id: 'app-c1', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-c1', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-c1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        { id: 'p2', application_id: 'app-c1', payment_type: 'onboarding_fee', payment_status: 'completed', amount: 2500 },
      ],
      appointmentLetters: [
        {
          id: 'let-c1',
          application_id: 'app-c1',
          letter_number: 'PROV-C1',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'waived',
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage7 = journey.stages.find(s => s.id === 'onboarding_process');
    const stage8 = journey.stages.find(s => s.id === 'training');

    assert.strictEqual(stage7.state, 'completed');
    assert.strictEqual(stage7.statusBadge, 'Completed');
    assert.strictEqual(stage7.isLocked, false);
    assert.strictEqual(stage8.isLocked, false);
  });

  test('Scenario 16: Fee PENDING on letter without payment => Stage 7 action_required (Payment Required), Stage 8 strictly LOCKED', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-p1',
        application_number: 'APP-P1',
        status: 'selected',
        final_selection_status: 'selected',
      },
      documents: [
        { id: 'd1', application_id: 'app-p1', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-p1', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-p1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
      ],
      appointmentLetters: [
        {
          id: 'let-p1',
          application_id: 'app-p1',
          letter_number: 'PROV-P1',
          letter_type: 'provisional',
          signature_status: 'signed',
          onboarding_payment_status: 'pending',
        },
      ],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);
    const stage7 = journey.stages.find(s => s.id === 'onboarding_process');
    const stage8 = journey.stages.find(s => s.id === 'training');

    assert.strictEqual(stage7.state, 'action_required');
    assert.strictEqual(stage7.statusBadge, 'Payment Required');
    assert.strictEqual(stage7.isLocked, false);
    assert.strictEqual(stage8.isLocked, true);
    assert.strictEqual(stage8.lockReason, PREREQUISITE_LOCK_MESSAGES.training);
  });

  test('Scenario 17: Full 9-Stage Candidate-HR Synchronization Progression', () => {
    // 1. Initial State: App submitted, payment pending
    let ctx = createBaseContext({
      application: { status: 'payment_pending' },
    });
    let j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[0].state, 'completed'); // Stage 1
    assert.strictEqual(j.stages[1].state, 'action_required'); // Stage 2
    assert.strictEqual(j.stages[2].isLocked, true); // Stage 3 locked

    // 2. Candidate pays application fee -> Stage 3 unlocks for slot booking
    ctx = {
      ...ctx,
      application: { ...ctx.application, status: 'payment_completed' },
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[1].state, 'completed');
    assert.strictEqual(j.stages[2].isLocked, false);
    assert.strictEqual(j.stages[2].state, 'action_required'); // Book slot

    // 3. Interview attended and evaluated -> Stage 3 completed, Stage 4 (Selection Result) active
    ctx = {
      ...ctx,
      interviewBooking: { id: 'b1', application_id: 'app-001', attendance_status: 'present', session: { status: 'completed' } },
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[2].state, 'completed');
    assert.strictEqual(j.stages[3].isLocked, false); // Stage 4 unlocked
    assert.strictEqual(j.stages[3].state, 'in_progress'); // Decision Pending
    assert.strictEqual(j.stages[4].isLocked, true); // Stage 5 locked until selected

    // 4. HR records official Selected decision -> Stage 4 completed, Stage 5 (Documents) unlocked
    ctx = {
      ...ctx,
      application: { ...ctx.application, status: 'selected', final_selection_status: 'selected' },
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[3].state, 'completed'); // Stage 4 selected
    assert.strictEqual(j.stages[4].isLocked, false); // Stage 5 unlocked
    assert.strictEqual(j.stages[4].state, 'action_required'); // Upload docs

    // 5. Candidate uploads and HR verifies documents -> Stage 5 completed, Stage 6 preparing
    ctx = {
      ...ctx,
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[4].state, 'completed');
    assert.strictEqual(j.stages[5].isLocked, false);
    assert.strictEqual(j.stages[5].state, 'in_progress'); // HR preparing provisional letter

    // 6. HR issues provisional letter -> Stage 6 sign required
    ctx = {
      ...ctx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-001', letter_number: 'PROV-1', letter_type: 'provisional', signature_status: 'pending', onboarding_payment_status: 'pending' },
      ],
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[5].state, 'action_required'); // Sign required
    assert.strictEqual(j.stages[6].isLocked, true); // Stage 7 locked

    // 7. Candidate digitally signs letter -> Stage 6 completed, Stage 7 active (Payment Required)
    ctx = {
      ...ctx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-001', letter_number: 'PROV-1', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'pending' },
      ],
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[5].state, 'completed');
    assert.strictEqual(j.stages[6].state, 'action_required'); // Stage 7 payment required
    assert.strictEqual(j.stages[7].isLocked, true); // Stage 8 training locked

    // 8. HR approves administrative fee waiver -> Stage 7 completed (Fee Waived), Stage 8 unlocks
    ctx = {
      ...ctx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-001', letter_number: 'PROV-1', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'waived' },
      ],
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[6].state, 'completed');
    assert.strictEqual(j.stages[6].statusBadge, 'Fee Waived');
    assert.strictEqual(j.stages[7].isLocked, false); // Stage 8 unlocked!

    // 9. HR allocates candidate to EDP batch -> Stage 8 in_progress
    ctx = {
      ...ctx,
      trainingAllocation: {
        id: 'tr-1',
        application_id: 'app-001',
        batch_id: 'EDP-2026-01',
        attendance_percentage: 60,
        completion_status: 'in_progress',
        batch: { batch_code: 'EDP-2026-01', course_name: 'TAO Induction' },
      },
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[7].state, 'in_progress');
    assert.strictEqual(j.stages[8].isLocked, true); // Stage 9 locked until training completes

    // 10. Candidate completes training & HR issues Final Joining Letter -> 100% complete
    ctx = {
      ...ctx,
      trainingAllocation: {
        ...ctx.trainingAllocation,
        attendance_percentage: 100,
        completion_status: 'completed',
      },
      appointmentLetters: [
        ...ctx.appointmentLetters,
        { id: 'l2', application_id: 'app-001', letter_number: 'FINAL-1', letter_type: 'final', signature_status: 'signed', joining_date: '2026-12-30' },
      ],
      application: { ...ctx.application, status: 'completed' },
    };
    j = evaluateApplicationRecruitmentJourney(ctx);
    assert.strictEqual(j.stages[7].state, 'completed');
    assert.strictEqual(j.stages[8].isLocked, false);
    assert.strictEqual(j.stages[8].state, 'completed');
    assert.strictEqual(j.stages[8].statusBadge, 'Joined');
    assert.strictEqual(j.overallStatus, 'completed');
    assert.strictEqual(j.progressPercentage, 100);
    assert.strictEqual(j.completedStagesCount, 9);
  });

  test('Scenario 18: Strict Semantics of Fee Status Badges in Stage 7 Onboarding Process', () => {
    const baseSelectedCtx = {
      application: { id: 'app-fee-test', status: 'selected', final_selection_status: 'selected' },
      documents: [
        { id: 'd1', application_id: 'app-fee-test', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-fee-test', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-fee-test', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
      ],
    };

    // Case A: Waived fee must show 'Fee Waived'
    const waivedCtx = createBaseContext({
      ...baseSelectedCtx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-fee-test', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'waived' },
      ],
    });
    const waivedJourney = evaluateApplicationRecruitmentJourney(waivedCtx);
    const waivedStage7 = waivedJourney.stages.find(s => s.id === 'onboarding_process');
    assert.strictEqual(waivedStage7.statusBadge, 'Fee Waived');

    // Case B: Not applicable fee must show 'Completed' without fee
    const naCtx = createBaseContext({
      ...baseSelectedCtx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-fee-test', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'not_applicable' },
      ],
    });
    const naJourney = evaluateApplicationRecruitmentJourney(naCtx);
    const naStage7 = naJourney.stages.find(s => s.id === 'onboarding_process');
    assert.strictEqual(naStage7.statusBadge, 'Completed');

    // Case C: Pending fee must show 'Payment Required'
    const pendingCtx = createBaseContext({
      ...baseSelectedCtx,
      appointmentLetters: [
        { id: 'l1', application_id: 'app-fee-test', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'pending' },
      ],
    });
    const pendingJourney = evaluateApplicationRecruitmentJourney(pendingCtx);
    const pendingStage7 = pendingJourney.stages.find(s => s.id === 'onboarding_process');
    assert.strictEqual(pendingStage7.statusBadge, 'Payment Required');
  });

  test('Scenario 19: Selection Decision Integrity — Interview completion alone does NOT mark candidate Selected', () => {
    const ctx = createBaseContext({
      application: { status: 'interview_completed', final_selection_status: null }, // NO HR decision yet
      payments: [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
      interviewBooking: {
        id: 'book-1',
        application_id: 'app-001',
        booking_status: 'confirmed',
        attendance_status: 'present',
        session: { status: 'completed' },
        evaluation: { score: 85, recommendation: 'strong_hire' },
      },
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 3 is completed because interview was conducted
    assert.strictEqual(journey.stages[2].id, 'interview_process');
    assert.strictEqual(journey.stages[2].state, 'completed');

    // Stage 4 (Selection Result) is in_progress (Decision Pending)
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].state, 'in_progress');
    assert.strictEqual(journey.stages[3].statusBadge, 'Decision Pending');
    assert.strictEqual(journey.stages[3].isLocked, false);

    // Stage 5 (Document Verification) remains strictly LOCKED because candidate is not officially Selected
    assert.strictEqual(journey.stages[4].id, 'document_verification');
    assert.strictEqual(journey.stages[4].isLocked, true);
    assert.strictEqual(journey.stages[4].lockReason, PREREQUISITE_LOCK_MESSAGES.document_verification);
  });

  test('Scenario 20: Candidate must not appear allocated to training batch merely by job role', () => {
    // In this scenario, candidate completed onboarding fee, but HR has NOT allocated them to a batch yet
    const ctx = createBaseContext({
      application: { status: 'training_pending', final_selection_status: 'selected' },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      appointmentLetters: [
        { id: 'l1', application_id: 'app-001', letter_type: 'provisional', signature_status: 'signed', onboarding_payment_status: 'completed' },
      ],
      documents: [
        { id: 'd1', application_id: 'app-001', document_type: 'aadhaar', status: 'verified' },
        { id: 'd2', application_id: 'app-001', document_type: 'qualification', status: 'verified' },
      ],
      payments: [
        { id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 },
        { id: 'p2', application_id: 'app-001', payment_type: 'onboarding_fee', payment_status: 'completed', amount: 2000 },
      ],
      trainingAllocation: null, // Zero batch allocation for this application
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[7].id, 'training');
    assert.strictEqual(journey.stages[7].isLocked, false);
    assert.strictEqual(journey.stages[7].state, 'pending');
    assert.strictEqual(journey.stages[7].statusBadge, 'Awaiting Batch');
  });

  test('Scenario 21: Waitlisted Decision => Persisted as wait_list, Portal renders Waitlisted badge & description, Stages 5-9 strictly LOCKED', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-wait-1',
        status: 'wait_list',
        final_selection_status: 'wait_list',
        final_selection_remarks: 'Candidate placed in official reserve pool.',
      },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: [{ id: 'p1', application_id: 'app-wait-1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 3 completed
    assert.strictEqual(journey.stages[2].state, 'completed');

    // Stage 4 (Selection Result) is on_hold category with distinct Waitlisted badge and description
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].state, 'on_hold');
    assert.strictEqual(journey.stages[3].statusBadge, 'Waitlisted');
    assert.strictEqual(journey.stages[3].description, 'Your application has been placed on the official candidate waitlist.');
    assert.strictEqual(journey.stages[3].isLocked, false);

    // Stages 5-9 MUST remain strictly locked
    for (let i = 4; i < 9; i++) {
      assert.strictEqual(journey.stages[i].isLocked, true, `Stage ${i + 1} must be locked for waitlisted candidates`);
    }
    assert.strictEqual(journey.stages[4].lockReason, PREREQUISITE_LOCK_MESSAGES.document_verification);
  });

  test('Scenario 22: On Hold Decision => Persisted as under_review / on_hold, Portal renders On Hold badge & description, Stages 5-9 strictly LOCKED', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-hold-1',
        status: 'under_review',
        final_selection_status: 'on_hold',
        final_selection_remarks: 'Awaiting secondary committee interview.',
      },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: [{ id: 'p1', application_id: 'app-hold-1', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    // Stage 3 completed
    assert.strictEqual(journey.stages[2].state, 'completed');

    // Stage 4 (Selection Result) is on_hold category with distinct On Hold badge and description
    assert.strictEqual(journey.stages[3].id, 'selection_result');
    assert.strictEqual(journey.stages[3].state, 'on_hold');
    assert.strictEqual(journey.stages[3].statusBadge, 'On Hold');
    assert.strictEqual(journey.stages[3].description, 'Interview completed. Final selection decision is currently on hold / under committee review.');
    assert.strictEqual(journey.stages[3].isLocked, false);

    // Stages 5-9 MUST remain strictly locked
    for (let i = 4; i < 9; i++) {
      assert.strictEqual(journey.stages[i].isLocked, true, `Stage ${i + 1} must be locked for on-hold candidates`);
    }
  });

  test('Scenario 23: Legacy Compatibility: Old record with under_review + on_hold + [Waitlisted] remarks => correctly recognized as Waitlisted', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-legacy-wait',
        status: 'under_review',
        final_selection_status: 'on_hold',
        final_selection_remarks: '[Waitlisted] Recommended as top alternate for Pune district.',
      },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: [{ id: 'p1', application_id: 'app-legacy-wait', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[3].statusBadge, 'Waitlisted');
    assert.strictEqual(journey.stages[3].description, 'Your application has been placed on the official candidate waitlist.');
    assert.strictEqual(journey.stages[4].isLocked, true); // Cannot unlock Stage 5
  });

  test('Scenario 24: Legacy Compatibility: Old record with under_review + on_hold without [Waitlisted] remarks => correctly recognized as On Hold', () => {
    const ctx = createBaseContext({
      application: {
        id: 'app-legacy-hold',
        status: 'under_review',
        final_selection_status: 'on_hold',
        final_selection_remarks: 'Reviewing background credentials.',
      },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: [{ id: 'p1', application_id: 'app-legacy-hold', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }],
    });

    const journey = evaluateApplicationRecruitmentJourney(ctx);

    assert.strictEqual(journey.stages[3].statusBadge, 'On Hold');
    assert.strictEqual(journey.stages[3].description, 'Interview completed. Final selection decision is currently on hold / under committee review.');
    assert.strictEqual(journey.stages[4].isLocked, true); // Cannot unlock Stage 5
  });

  test('Scenario 25: Neither Waitlisted nor On Hold can unlock Document Verification; Only Selected candidate unlocks Stage 5', () => {
    const paidPayments = [{ id: 'p1', application_id: 'app-001', payment_type: 'application_fee', payment_status: 'completed', amount: 500 }];
    const waitCtx = createBaseContext({
      application: { status: 'wait_list', final_selection_status: 'wait_list' },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: paidPayments,
    });
    const holdCtx = createBaseContext({
      application: { status: 'under_review', final_selection_status: 'on_hold' },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: paidPayments,
    });
    const selCtx = createBaseContext({
      application: { status: 'selected', final_selection_status: 'selected' },
      interviewBooking: { id: 'b1', attendance_status: 'present', session: { status: 'completed' } },
      payments: paidPayments,
    });

    const waitJourney = evaluateApplicationRecruitmentJourney(waitCtx);
    const holdJourney = evaluateApplicationRecruitmentJourney(holdCtx);
    const selJourney = evaluateApplicationRecruitmentJourney(selCtx);

    assert.strictEqual(waitJourney.stages[4].isLocked, true);
    assert.strictEqual(holdJourney.stages[4].isLocked, true);

    // Selected candidate successfully unlocks Stage 5
    assert.strictEqual(selJourney.stages[4].isLocked, false);
    assert.strictEqual(selJourney.stages[4].state, 'action_required');
    assert.strictEqual(selJourney.stages[4].actionUrl, '/candidate/documents');
  });
});
