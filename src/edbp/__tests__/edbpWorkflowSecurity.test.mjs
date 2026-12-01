// Comprehensive Functional & Security Test Suite for Exclusive District Business Partner (EDBP) Module
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDBP_STAGES, evaluateEdbpWorkflow } from '../workflowEngine.ts';

test('EDBP 1: 16-Stage Definition Integrity', () => {
  assert.equal(EDBP_STAGES.length, 16, 'Must define exactly 16 sequential stages');
  assert.equal(EDBP_STAGES[0].key, 'information_acceptance');
  assert.equal(EDBP_STAGES[1].key, 'whatsapp_auth');
  assert.equal(EDBP_STAGES[2].key, 'application_form');
  assert.equal(EDBP_STAGES[3].key, 'application_submission');
  assert.equal(EDBP_STAGES[4].key, 'admin_screening');
  assert.equal(EDBP_STAGES[5].key, 'meeting_booking');
  assert.equal(EDBP_STAGES[6].key, 'online_meeting');
  assert.equal(EDBP_STAGES[7].key, 'final_evaluation');
  assert.equal(EDBP_STAGES[8].key, 'provisional_selection');
  assert.equal(EDBP_STAGES[9].key, 'document_upload');
  assert.equal(EDBP_STAGES[10].key, 'document_verification');
  assert.equal(EDBP_STAGES[11].key, 'final_selection');
  assert.equal(EDBP_STAGES[12].key, 'onboarding_payment');
  assert.equal(EDBP_STAGES[13].key, 'payment_verification');
  assert.equal(EDBP_STAGES[14].key, 'onboarding_training');
  assert.equal(EDBP_STAGES[15].key, 'official_partner');
});

test('EDBP 2: Sequential Workflow - Initial State without Application', () => {
  const result = evaluateEdbpWorkflow(null);
  assert.equal(result.currentStage.key, 'information_acceptance');
  assert.equal(result.stages[0].state, 'current');
  assert.equal(result.stages[1].state, 'locked');
  assert.equal(result.stages[4].state, 'locked');
});

test('EDBP 3: Meeting Booking is LOCKED prior to Screening Approval', () => {
  const app = {
    id: 'app-001',
    status: 'submitted',
    screening_status: 'pending',
  };
  const result = evaluateEdbpWorkflow(app);
  const meetingStage = result.stages.find(s => s.key === 'meeting_booking');
  assert.equal(meetingStage?.state, 'locked', 'Meeting booking must be locked when application is submitted but screening is pending');
});

test('EDBP 4: Meeting Booking UNLOCKS when Admin marks Eligible for Meeting', () => {
  const app = {
    id: 'app-002',
    status: 'eligible_for_meeting',
    screening_status: 'eligible',
  };
  const result = evaluateEdbpWorkflow(app);
  const meetingStage = result.stages.find(s => s.key === 'meeting_booking');
  assert.equal(meetingStage?.state, 'action_required', 'Meeting booking must be action_required when marked eligible');
});

test('EDBP 5: Document Upload is strictly LOCKED before Provisional Selection', () => {
  const app = {
    id: 'app-003',
    status: 'meeting_completed',
  };
  const result = evaluateEdbpWorkflow(app);
  const docStage = result.stages.find(s => s.key === 'document_upload');
  assert.equal(docStage?.state, 'locked', 'Document upload must be locked before Provisional Selection');
});

test('EDBP 6: Document Upload UNLOCKS after Provisional Selection', () => {
  const app = {
    id: 'app-004',
    status: 'provisionally_selected',
  };
  const result = evaluateEdbpWorkflow(app);
  const docStage = result.stages.find(s => s.key === 'document_upload');
  assert.equal(docStage?.state, 'action_required', 'Document upload unlocks upon Provisional Selection');
});

test('EDBP 7: Onboarding Payment is strictly LOCKED before Final Selection', () => {
  const app = {
    id: 'app-005',
    status: 'documents_verified',
  };
  const result = evaluateEdbpWorkflow(app);
  const payStage = result.stages.find(s => s.key === 'onboarding_payment');
  assert.equal(payStage?.state, 'locked', 'Payment must remain locked until Management approves Final Selection');
});

test('EDBP 8: Onboarding Payment UNLOCKS after Final Selection', () => {
  const app = {
    id: 'app-006',
    status: 'finally_selected',
    final_selection_status: 'selected',
  };
  const result = evaluateEdbpWorkflow(app);
  const payStage = result.stages.find(s => s.key === 'onboarding_payment');
  assert.equal(payStage?.state, 'action_required', 'Payment unlocks after Final Selection');
});

test('EDBP 9: Onboarding & Training is LOCKED before Payment Verification', () => {
  const app = {
    id: 'app-007',
    status: 'payment_pending',
  };
  const result = evaluateEdbpWorkflow(app);
  const trainStage = result.stages.find(s => s.key === 'onboarding_training');
  assert.equal(trainStage?.state, 'locked', 'Training remains locked until payment is verified');
});

test('EDBP 10: Official District Partner Activation requires Full Onboarding', () => {
  const app = {
    id: 'app-008',
    status: 'official_district_partner',
    partner_id: 'EDBP-MH-PUN-001',
  };
  const result = evaluateEdbpWorkflow(app);
  const officialStage = result.stages.find(s => s.key === 'official_partner');
  assert.equal(officialStage?.state, 'completed');
  assert.equal(result.overallStatus, 'completed');
});
