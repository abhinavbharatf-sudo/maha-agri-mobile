import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('MAHA-AGRI RMS — Interview Attendance vs Session Completion Status Suite', () => {
  const root = process.cwd();
  const dashboardPath = path.resolve(root, 'project/src/careers/admin/HRInterviewerDashboard.tsx');
  const sourceCode = fs.readFileSync(dashboardPath, 'utf8');

  // Pure logic replica of status derivation function in HRInterviewerDashboard
  function deriveInterviewSessionDisplay(b) {
    const isCompleted = b.session?.status === 'completed' || b.application?.status === 'interview_completed';
    const sessStatus = b.session?.status;

    if (sessStatus === 'in_progress') {
      return { status: 'in_progress', label: 'In Progress' };
    }
    if (sessStatus === 'paused') {
      return { status: 'paused', label: 'Paused' };
    }
    if (sessStatus === 'interrupted') {
      return { status: 'interrupted', label: 'Interrupted' };
    }
    if (isCompleted) {
      return { status: 'completed', label: 'Completed' };
    }
    if (b.attendance_status === 'absent' || b.no_show_recorded_at) {
      return { status: 'no_show', label: 'No-Show' };
    }
    if (b.attendance_status === 'present') {
      return { status: 'present', label: 'Present (Awaiting Interview)' };
    }
    return { status: 'scheduled', label: 'Session Not Started (Booked)' };
  }

  function deriveEvaluationDisplay(b) {
    if (b.evaluation?.is_locked) {
      return { state: 'locked', label: `${b.evaluation.total_score ?? 0} / 100 Locked` };
    }
    if (b.evaluation?.draft_saved_at || b.evaluation?.is_draft) {
      return { state: 'draft', label: `Draft Saved (${b.evaluation.total_score ?? 0}/100)` };
    }
    return { state: 'pending', label: 'Pending Evaluation' };
  }

  test('Case 1: booked + absent session + interview_scheduled => Session Not Started (Booked)', () => {
    const booking = {
      attendance_status: 'booked',
      session: null,
      application: { status: 'interview_scheduled' },
      evaluation: null,
    };
    const result = deriveInterviewSessionDisplay(booking);
    assert.strictEqual(result.label, 'Session Not Started (Booked)');
  });

  test('Case 2: present + absent session + interview_scheduled => Present (Awaiting Interview)', () => {
    const booking = {
      attendance_status: 'present',
      session: null,
      application: { status: 'interview_scheduled' },
      evaluation: null,
    };
    const result = deriveInterviewSessionDisplay(booking);
    assert.strictEqual(result.label, 'Present (Awaiting Interview)');
  });

  test('Case 3: present + in_progress session + interview_scheduled => In Progress', () => {
    const booking = {
      attendance_status: 'present',
      session: { status: 'in_progress' },
      application: { status: 'interview_scheduled' },
      evaluation: null,
    };
    const result = deriveInterviewSessionDisplay(booking);
    assert.strictEqual(result.label, 'In Progress');
  });

  test('Case 4: present + completed session + interview_scheduled => Completed', () => {
    const booking = {
      attendance_status: 'present',
      session: { status: 'completed' },
      application: { status: 'interview_scheduled' },
      evaluation: null,
    };
    const result = deriveInterviewSessionDisplay(booking);
    assert.strictEqual(result.label, 'Completed');
  });

  test('Case 5: present + absent session + interview_completed => Completed', () => {
    const booking = {
      attendance_status: 'present',
      session: null,
      application: { status: 'interview_completed' },
      evaluation: null,
    };
    const result = deriveInterviewSessionDisplay(booking);
    assert.strictEqual(result.label, 'Completed');
  });

  test('Evaluation status remains strictly independent of attendance and session status', () => {
    // Unlocked / null evaluation is always Pending Evaluation regardless of session
    assert.strictEqual(
      deriveEvaluationDisplay({ evaluation: null, session: { status: 'completed' }, attendance_status: 'present' }).label,
      'Pending Evaluation'
    );
    assert.strictEqual(
      deriveEvaluationDisplay({ evaluation: null, session: null, attendance_status: 'booked' }).label,
      'Pending Evaluation'
    );

    // Locked evaluation displays score and Locked status
    assert.strictEqual(
      deriveEvaluationDisplay({ evaluation: { is_locked: true, total_score: 85 }, session: null, attendance_status: 'present' }).label,
      '85 / 100 Locked'
    );
  });

  test('Source Code Safeguard: attendance_status === "present" is not treated as completed', () => {
    // Must NOT contain the old conflated ternary: (b.attendance_status === 'present' ? 'completed' : 'scheduled')
    assert.strictEqual(
      sourceCode.includes("(b.attendance_status === 'present' ? 'completed' : 'scheduled')"),
      false,
      'Must NOT conflate attendance present with session completion'
    );

    // Must NOT contain: sessStatus === 'completed' || b.attendance_status === 'present'
    assert.strictEqual(
      sourceCode.includes("sessStatus === 'completed' || b.attendance_status === 'present'"),
      false,
      'Completed badge check must NOT include attendance_status === present'
    );

    // Must explicitly contain Present (Awaiting Interview) badge
    assert.ok(
      sourceCode.includes('Present (Awaiting Interview)'),
      'Must render Present (Awaiting Interview) badge when attendance is present but session not finished'
    );
  });
});
