import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('MAHA-AGRI RMS — Interview Management Data Integrity, Workflow & UI Validation Suite', () => {
  const root = process.cwd();

  test('1. Priority 1: interviewSessionsApi avoids PGRST200 relationship error', () => {
    const apiPath = path.resolve(root, 'project/src/careers/lib/interviewSessionsApi.ts');
    const code = fs.readFileSync(apiPath, 'utf8');

    // Must NOT query evaluation:rms_interview_evaluations(*) off rms_interview_bookings directly
    assert.strictEqual(
      code.includes('evaluation:rms_interview_evaluations(*)'),
      false,
      'rms_interview_bookings must NOT query evaluation:rms_interview_evaluations directly (no direct FK in Postgres)'
    );

    // Must query evaluations under application
    assert.ok(
      code.includes('evaluations:rms_interview_evaluations(*)'),
      'rms_interview_evaluations must be queried under application:rms_applications'
    );

    // Must provide fallback query to prevent returning empty array on schema error
    assert.ok(
      code.includes('Retrying bookings query with safe fallback'),
      'Must contain resilient fallback query for bookings'
    );
  });

  test('2. Priority 2: listInterviewers avoids missing FK hints and returns all interviewers', () => {
    const apiPath = path.resolve(root, 'project/src/careers/lib/api.ts');
    const code = fs.readFileSync(apiPath, 'utf8');

    assert.strictEqual(
      code.includes('user_profile:profiles!rms_interviewers_user_id_fkey'),
      false,
      'Must NOT use non-existent !rms_interviewers_user_id_fkey hint'
    );
    assert.strictEqual(
      code.includes('authorizer:profiles!rms_interviewers_authorized_by_fkey'),
      false,
      'Must NOT use non-existent !rms_interviewers_authorized_by_fkey hint'
    );

    assert.ok(
      code.includes(".from('rms_interviewers')") && code.includes(".select('*')"),
      'Must select * from rms_interviewers cleanly'
    );
  });

  test('3. Priority 3: Weekly Schedules & Leaves empty state and baseline transparency', () => {
    const schedPath = path.resolve(root, 'project/src/careers/admin/components/HRWeeklySchedulesManager.tsx');
    const code = fs.readFileSync(schedPath, 'utf8');

    // Must have explicit empty state when no interviewer selected
    assert.ok(
      code.includes('Select an Interviewer to View or Manage Availability'),
      'Must show explicit empty state when no interviewer selected'
    );
    assert.ok(
      code.includes('!selectedInterviewerId ?'),
      'Must guard rendering behind selectedInterviewerId'
    );

    // Must clarify when standard baseline is active vs saved custom days
    assert.ok(
      code.includes('Baseline Schedule Active:'),
      'Must show notice when no custom schedule is saved for panelist'
    );
    assert.ok(
      code.includes('Custom Saved Days'),
      'Must show saved custom days count when persisted'
    );
  });

  test('4. Priority 4: Slots table sticky Actions and upcoming slots prioritized sorting', () => {
    const slotsPath = path.resolve(root, 'project/src/careers/admin/HRInterviewSlots.tsx');
    const code = fs.readFileSync(slotsPath, 'utf8');

    // Sticky Actions column
    assert.ok(
      code.includes('sticky right-0 z-20'),
      'Actions column header must be sticky right-0'
    );
    assert.ok(
      code.includes('sticky right-0 z-10'),
      'Actions column cell must be sticky right-0'
    );

    // Upcoming slots first sorting
    assert.ok(
      code.includes('const isUpcomingA = a.slot_date >= todayStr;'),
      'Sorting must prioritize upcoming slots first (slot_date >= todayStr)'
    );
  });

  test('5. Priority 5: Interviewer Cockpit intelligent multi-case empty state & booking status', () => {
    const cockpitPath = path.resolve(root, 'project/src/careers/admin/HRInterviewerDashboard.tsx');
    const code = fs.readFileSync(cockpitPath, 'utf8');

    // Intelligent empty states
    assert.ok(code.includes('No Interview Bookings Found'), 'Empty state must handle 0 bookings');
    assert.ok(code.includes('No Search Results'), 'Empty state must handle search query mismatch');
    assert.ok(code.includes('No Interviews Scheduled for'), 'Empty state must handle date filter mismatch');
    assert.ok(code.includes('No Interviews Matching Status'), 'Empty state must handle status filter mismatch');

    // Action buttons in empty state
    assert.ok(code.includes('Select All Dates'), 'Must offer Select All Dates button');
    assert.ok(code.includes('Reset All Filters'), 'Must offer Reset All Filters button');
    assert.ok(code.includes('Open Slots &amp; Scheduling'), 'Must offer Open Slots button');

    // Booking status badge
    assert.ok(
      code.includes('Session Not Started (Booked)'),
      'Status badge must clearly indicate Session Not Started (Booked)'
    );

    // Local date handling
    assert.ok(
      code.includes('getLocalDateString(new Date())'),
      'Must compute local date string instead of UTC ISO split'
    );
  });
});
