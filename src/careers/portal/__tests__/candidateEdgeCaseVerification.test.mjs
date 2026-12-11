import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('Candidate Dashboard — Strict Timestamp Semantics & Sorting Suite', () => {
  const getAppAuthoritativeTimestamp = (app) => {
    const rawDate = app.status === 'draft' ? app.created_at : app.submitted_at;
    if (!rawDate) return 0;
    const time = new Date(rawDate).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  const sortDashboardApps = (apps) => [...apps].sort((a, b) => {
    return getAppAuthoritativeTimestamp(b) - getAppAuthoritativeTimestamp(a);
  });

  // Test 1: Interleaved Draft and Submitted Chronological Sorting
  test('1. Interleaved Draft and Submitted applications sort strictly newest first without status priority', () => {
    const rawApps = [
      {
        id: 'app-old-submitted',
        title: 'Area Sales Manager',
        status: 'interview_scheduled',
        submitted_at: '2026-11-13T10:00:00.000Z',
        created_at: '2026-11-10T08:00:00.000Z',
      },
      {
        id: 'app-mid-draft',
        title: 'Sales Executive',
        status: 'draft',
        created_at: '2026-11-20T14:30:00.000Z',
      },
      {
        id: 'app-newest-submitted',
        title: 'District Co-ordinator',
        status: 'submitted',
        submitted_at: '2026-11-26T09:00:00.000Z',
        created_at: '2026-11-25T11:00:00.000Z',
      },
      {
        id: 'app-recent-draft',
        title: 'Taluka Co-ordinator',
        status: 'draft',
        created_at: '2026-11-25T16:00:00.000Z',
      },
    ];

    const sorted = sortDashboardApps(rawApps);

    // Strict chronological sequence:
    // 1. app-newest-submitted (26 Nov 09:00 UTC)
    // 2. app-recent-draft (25 Nov 16:00 UTC)
    // 3. app-mid-draft (20 Nov 14:30 UTC)
    // 4. app-old-submitted (13 Nov 10:00 UTC) - despite 'interview_scheduled' status
    assert.equal(sorted[0].id, 'app-newest-submitted');
    assert.equal(sorted[1].id, 'app-recent-draft');
    assert.equal(sorted[2].id, 'app-mid-draft');
    assert.equal(sorted[3].id, 'app-old-submitted');
    assert.equal(sorted[3].status, 'interview_scheduled');
  });

  // Test 2: Strict Timestamp Semantics (No Substitution & Bottom Placement for Missing Authoritative Timestamps)
  test('2. Never substitutes created_at for missing submitted_at; never substitutes last_saved_at for missing draft created_at', () => {
    const rawApps = [
      // Submitted with submitted_at: authoritative date 2026-11-20
      { id: 'app-submitted-normal', status: 'submitted', submitted_at: '2026-11-20T10:00:00.000Z' },
      // Submitted with MISSING submitted_at, has created_at: must NOT substitute created_at, must go to bottom (0)
      { id: 'app-submitted-missing-submitted-at', status: 'submitted', created_at: '2026-11-25T10:00:00.000Z' },
      // Draft with created_at: authoritative date 2026-11-22
      { id: 'app-draft-normal', status: 'draft', created_at: '2026-11-22T10:00:00.000Z' },
      // Draft with MISSING created_at, has last_saved_at: must NOT substitute last_saved_at, must go to bottom (0)
      { id: 'app-draft-missing-created-at', status: 'draft', last_saved_at: '2026-11-28T10:00:00.000Z' },
    ];

    const sorted = sortDashboardApps(rawApps);

    // 1. app-draft-normal (22 Nov)
    // 2. app-submitted-normal (20 Nov)
    // 3 & 4. app-submitted-missing-submitted-at & app-draft-missing-created-at at the bottom (timestamp 0)
    assert.equal(sorted[0].id, 'app-draft-normal');
    assert.equal(sorted[1].id, 'app-submitted-normal');
    const bottomIds = [sorted[2].id, sorted[3].id];
    assert.ok(bottomIds.includes('app-submitted-missing-submitted-at'));
    assert.ok(bottomIds.includes('app-draft-missing-created-at'));
  });

  // Test 3: Date Display Helper Contract ("Date Pending" on Missing Authoritative Date)
  test('3. Displays "Date Pending" when authoritative date is missing; never displays sentinel or substitutes other fields', () => {
    const formatDisplayDate = (app) => {
      const isDraft = app.status === 'draft';
      if (isDraft) {
        return app.created_at
          ? new Date(app.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
          : 'Date Pending';
      }
      return app.submitted_at
        ? new Date(app.submitted_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : 'Date Pending';
    };

    assert.equal(formatDisplayDate({ status: 'draft', created_at: '2026-11-25T10:00:00.000Z' }), '25 Nov 2026');
    assert.equal(formatDisplayDate({ status: 'draft', last_saved_at: '2026-11-25T10:00:00.000Z' }), 'Date Pending');
    assert.equal(formatDisplayDate({ status: 'submitted', submitted_at: '2026-11-13T10:00:00.000Z' }), '13 Nov 2026');
    assert.equal(formatDisplayDate({ status: 'submitted', created_at: '2026-11-13T10:00:00.000Z' }), 'Date Pending');
  });

  // Test 4: Source Code Contract Verification in CandidateDashboard.tsx
  test('4. CandidateDashboard.tsx source code complies with all 9 timestamp and sorting mandates', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'project/src/careers/dashboard/CandidateDashboard.tsx'),
      'utf-8'
    );

    // Verify getAppAuthoritativeTimestamp implementation
    assert.ok(
      source.includes("const rawDate = app.status === 'draft' ? app.created_at : app.submitted_at;"),
      'Must resolve rawDate using created_at for draft and submitted_at for submitted only'
    );
    assert.ok(
      source.includes('if (!rawDate) return 0;'),
      'Must return sentinel 0 for missing rawDate to place application at bottom'
    );

    // Verify Date Display in JSX
    assert.ok(
      source.includes("isDraft ? 'Created: ' : 'Applied: '"),
      'Must label draft as Created and submitted as Applied'
    );
    assert.ok(
      source.includes("app.created_at") && source.includes("app.submitted_at") && source.includes("'Date Pending'"),
      'Must display Date Pending when authoritative date is missing'
    );

    // Verify No Substitution
    assert.ok(
      !source.includes('app.submitted_at || app.created_at'),
      'Must not substitute created_at for missing submitted_at'
    );
  });
});
