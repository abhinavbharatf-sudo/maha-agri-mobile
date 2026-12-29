import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateInterviewLifecycle } from '../../lib/interviewLifecycle.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../../../../');

describe('Canonical Interview Lifecycle Rule & Regression Suite', () => {
  test('1. present + interview_scheduled + no session => Present (Awaiting Interview)', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_scheduled',
      session_status: null,
      evaluation: null,
    });
    assert.strictEqual(res.lifecycleState, 'present_awaiting');
    assert.strictEqual(res.displayLabel, 'Present (Awaiting Interview)');
    assert.strictEqual(res.isCompleted, false);
    assert.strictEqual(res.isPresentAwaiting, true);
    assert.strictEqual(res.isEvaluationPending, true); // Attended present, pending evaluation
  });

  test('2. completed session => Completed (even if attendance_status is not present or null)', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: null,
      application_status: 'interview_scheduled',
      session_status: 'completed',
      evaluation: { is_locked: true, status: 'locked' },
    });
    assert.strictEqual(res.lifecycleState, 'completed');
    assert.strictEqual(res.isCompleted, true);
    assert.strictEqual(res.displayLabel, 'Interview Completed');
    assert.strictEqual(res.isPresentAwaiting, false);
    assert.strictEqual(res.isEvaluationPending, false);
  });

  test('3. interview_completed application => Completed (even if session_status is null)', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_completed',
      session_status: null,
      evaluation: { is_locked: true },
    });
    assert.strictEqual(res.lifecycleState, 'completed');
    assert.strictEqual(res.isCompleted, true);
    assert.strictEqual(res.displayLabel, 'Interview Completed');
  });

  test('4. present alone NEVER means Completed', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_scheduled',
      session_status: null,
    });
    assert.notStrictEqual(res.isCompleted, true);
    assert.strictEqual(res.isCompleted, false);
    assert.strictEqual(res.lifecycleState, 'present_awaiting');
  });

  test('5. evaluation status remains independent from attendance and completion status', () => {
    // Case A: Completed session with locked evaluation => Completed, evaluation not pending
    const resA = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_completed',
      session_status: 'completed',
      evaluation: { is_locked: true },
    });
    assert.strictEqual(resA.isCompleted, true);
    assert.strictEqual(resA.isEvaluationPending, false);

    // Case B: Completed session with unlocked evaluation => Completed (Pending Evaluation)
    const resB = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_completed',
      session_status: 'completed',
      evaluation: { is_locked: false },
    });
    assert.strictEqual(resB.isCompleted, true);
    assert.strictEqual(resB.isEvaluationPending, true);
    assert.strictEqual(resB.displayLabel, 'Completed (Pending Evaluation)');

    // Case C: Scheduled candidate not present => Evaluation is NOT pending
    const resC = evaluateInterviewLifecycle({
      attendance_status: 'booked',
      application_status: 'interview_scheduled',
      session_status: null,
      evaluation: null,
    });
    assert.strictEqual(resC.isCompleted, false);
    assert.strictEqual(resC.isEvaluationPending, false);
  });

  test('6. absent or no_show_recorded_at => No-Show', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'absent',
      application_status: 'interview_scheduled',
      session_status: null,
      no_show_recorded_at: '2026-11-16T12:00:00Z',
    });
    assert.strictEqual(res.lifecycleState, 'no_show');
    assert.strictEqual(res.isNoShow, true);
    assert.strictEqual(res.isCompleted, false);
  });

  test('7. in_progress session => In Progress', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'present',
      application_status: 'interview_scheduled',
      session_status: 'in_progress',
    });
    assert.strictEqual(res.lifecycleState, 'in_progress');
    assert.strictEqual(res.isInProgress, true);
    assert.strictEqual(res.isCompleted, false);
  });

  test('8. cancelled booking or application => Cancelled', () => {
    const res = evaluateInterviewLifecycle({
      attendance_status: 'cancelled',
      application_status: 'cancelled',
      session_status: null,
    });
    assert.strictEqual(res.lifecycleState, 'cancelled');
    assert.strictEqual(res.isCompleted, false);
  });

  test('9. Prevents duplicate counting across multiple candidate records', () => {
    const mockBookings = [
      // Candidate 1: Bintu Anna Zade (present, scheduled, no session)
      { id: '1', attendance_status: 'present', application_status: 'interview_scheduled', session_status: null, evaluation: null },
      // Candidate 2: Balya (booked, scheduled, no session)
      { id: '2', attendance_status: 'booked', application_status: 'interview_scheduled', session_status: null, evaluation: null },
      // Candidate 3: Completed interview with locked evaluation
      { id: '3', attendance_status: 'present', application_status: 'interview_completed', session_status: 'completed', evaluation: { is_locked: true } },
      // Candidate 4: Completed interview with unlocked evaluation
      { id: '4', attendance_status: 'present', application_status: 'interview_scheduled', session_status: 'completed', evaluation: null },
    ];

    let completedCount = 0;
    let presentAwaitingCount = 0;
    let evalPendingCount = 0;

    mockBookings.forEach(b => {
      const state = evaluateInterviewLifecycle(b);
      if (state.isCompleted) completedCount++;
      if (state.isPresentAwaiting) presentAwaitingCount++;
      if (state.isEvaluationPending) evalPendingCount++;
    });

    assert.strictEqual(completedCount, 2); // Candidates 3 & 4
    assert.strictEqual(presentAwaitingCount, 1); // Candidate 1 (Bintu)
    assert.strictEqual(evalPendingCount, 2); // Candidate 1 + Candidate 4
  });

  test('10. Shared helper import consistency in HRInterviewSlots and HRInterviewerDashboard', () => {
    const slotsTsx = fs.readFileSync(path.resolve(projectRoot, 'src/careers/admin/HRInterviewSlots.tsx'), 'utf8');
    const cockpitTsx = fs.readFileSync(path.resolve(projectRoot, 'src/careers/admin/HRInterviewerDashboard.tsx'), 'utf8');

    assert.ok(slotsTsx.includes('evaluateInterviewLifecycle'), 'HRInterviewSlots.tsx must use evaluateInterviewLifecycle');
    assert.ok(cockpitTsx.includes('evaluateInterviewLifecycle'), 'HRInterviewerDashboard.tsx must use evaluateInterviewLifecycle');
  });
});
