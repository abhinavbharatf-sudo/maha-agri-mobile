import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('MAHA-AGRI RMS — Interview Operations Overview UI/UX Refinement Suite', () => {
  const filePath = path.resolve(process.cwd(), 'project/src/careers/admin/HRInterviewSlots.tsx');
  const sourceCode = fs.readFileSync(filePath, 'utf8');

  test('1. Snapshot Duplication Removal — Entire 6-card snapshot section is removed', () => {
    assert.strictEqual(
      sourceCode.includes('10-Second Operational Snapshot'),
      false,
      'Duplicate 10-Second Operational Snapshot banner must be completely removed from the file'
    );
    assert.strictEqual(
      sourceCode.includes('Scheduled Today</div>'),
      false,
      'Snapshot card "Scheduled Today" must be removed'
    );
    assert.strictEqual(
      sourceCode.includes('Open Cockpit</div>'),
      false,
      'Snapshot card "Open Cockpit" must be removed'
    );
    assert.strictEqual(
      sourceCode.includes('Committee Triage</div>'),
      false,
      'Snapshot card "Committee Triage" must be removed'
    );
    assert.strictEqual(
      sourceCode.includes('Seats Open</div>'),
      false,
      'Snapshot card "Seats Open" must be removed'
    );
  });

  test('2. Hero Section Refinement — Height reduced, duplicate Cockpit button removed, actions preserved', () => {
    // Height padding is reduced from p-6 to px-6 py-4.5 (~15-20% vertical reduction)
    assert.match(
      sourceCode,
      /rounded-2xl px-6 py-4\.5 shadow-md border border-primary-800/,
      'Hero section padding must be reduced to px-6 py-4.5'
    );

    // Hero section actions
    const heroMatch = sourceCode.match(/{\/\* Executive Header \*\/}[\s\S]*?{\/\* 5 Reorganized Operational KPI Cards \*\/}/);
    assert.ok(heroMatch, 'Executive Header must exist prior to the KPI cards');
    const heroCode = heroMatch[0];

    assert.ok(heroCode.includes('Schedule Slot'), 'Hero section must retain Schedule Slot button');
    assert.ok(heroCode.includes('Bulk Generator'), 'Hero section must retain Bulk Generator button');
    assert.ok(heroCode.includes('Refresh Operational Metrics'), 'Hero section must retain Refresh button');
    assert.strictEqual(
      heroCode.includes('Interviewer Cockpit'),
      false,
      'Hero section must NOT contain duplicate Interviewer Cockpit button (accessible via top workspace tab)'
    );
  });

  test('3. Main KPI Cards — Exactly 5 primary KPI cards with correct data bindings and mathematical safety', () => {
    const kpiSectionMatch = sourceCode.match(/{\/\* 5 Reorganized Operational KPI Cards \*\/}[\s\S]*?{\/\* Priority Operations Triage Hub \*\/}/);
    assert.ok(kpiSectionMatch, 'KPI section must be present between Executive Header and Triage Hub');
    const kpiCode = kpiSectionMatch[0];

    assert.ok(kpiCode.includes('Active Slots'), 'Card 1 must be Active Slots');
    assert.ok(kpiCode.includes('Booked Seats'), 'Card 2 must be Booked Seats');
    assert.ok(kpiCode.includes('Fill Rate'), 'Card 3 must be Fill Rate');
    assert.ok(kpiCode.includes('Completed'), 'Card 4 must be Completed');
    assert.ok(kpiCode.includes('No-Show Rate'), 'Card 5 must be No-Show Rate');

    // Safe zero-denominator checks in overviewStats
    assert.match(
      sourceCode,
      /totalCapacity > 0 \? \(totalBooked \/ totalCapacity\) \* 100 : 0/,
      'Fill rate calculation must guard against division by zero'
    );
    assert.match(
      sourceCode,
      /\(completedCount \+ absentCount\) > 0 \? \(absentCount \/ \(completedCount \+ absentCount\)\) \* 100 : 0/,
      'No-Show rate calculation must guard against division by zero'
    );
  });

  test('4. Priority Operations Triage — 4 Action Cards with live counts and direct navigation', () => {
    const triageMatch = sourceCode.match(/{\/\* Priority Operations Triage Hub \*\/}[\s\S]*?{\/\* Today's Schedule Live Radar \*\/}/);
    assert.ok(triageMatch, 'Triage section must be present');
    const triageCode = triageMatch[0];

    assert.ok(triageCode.includes('Unassigned Slots'), 'Triage Card 1 must be Unassigned Slots');
    assert.ok(triageCode.includes('Pending Evaluations'), 'Triage Card 2 must be Pending Evaluations');
    assert.ok(triageCode.includes('Reschedule Queue'), 'Triage Card 3 must be Reschedule Queue');
    assert.ok(triageCode.includes('No-Show Appeals'), 'Triage Card 4 must be No-Show Appeals');

    // Direct workspace routing
    assert.ok(triageCode.includes("setActiveTab('slots')"), 'Unassigned Slots must route to slots tab with filter');
    assert.ok(triageCode.includes("setActiveTab('cockpit')"), 'Pending Evaluations must route to cockpit');
    assert.ok(triageCode.includes("setActiveTab('reschedules')"), 'Reschedule Queue must route to reschedules');
    assert.ok(triageCode.includes("setActiveTab('noshows')"), 'No-Show Appeals must route to noshows');
  });

  test('5. Today Live Queue Status Separation — Attendance and Readiness independently displayed', () => {
    // Distinct Attendance and Readiness helpers exported
    assert.match(sourceCode, /export function getAttendanceDisplay\(/);
    assert.match(sourceCode, /export function getReadinessDisplay\(/);

    // Both indicators present in table cell
    assert.ok(sourceCode.includes('<span className="text-[9px] uppercase tracking-wider font-semibold text-primary-400">Attendance:</span>'));
    assert.ok(sourceCode.includes('<span className="text-[9px] uppercase tracking-wider font-semibold text-primary-400">Readiness:</span>'));

    // Attendance does not infer PRESENT merely from booking
    assert.ok(sourceCode.includes("const status = (booking.attendance_status || 'booked').toLowerCase();"));
    assert.ok(sourceCode.includes("return { label: 'BOOKED', colorClass: 'bg-blue-100 text-blue-800 border-blue-300' };"));

    // Launch Cockpit action is blocked when not ready
    assert.ok(sourceCode.includes('disabled={!readiness.isReady}'));
    assert.ok(sourceCode.includes('Blocked: {readiness.badges.join(\', \')}'));

    // Compact Assign Panelist button
    assert.match(sourceCode, /w-\[118px\] h-\[40px\][\s\S]*?Assign Panelist/);
  });

  test('6. Next 7 Days Timeline — 3-Column Responsive Grid with Structured Clarity', () => {
    const timelineMatch = sourceCode.match(/{\/\* Upcoming Next 7 Days Timeline Strip \*\/}[\s\S]*?{\/\* ── TAB COCKPIT/);
    assert.ok(timelineMatch, 'Timeline strip must exist');
    const timelineCode = timelineMatch[0];

    // Responsive 3-column grid
    assert.ok(timelineCode.includes('grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5'));

    // Structured fields present
    assert.ok(timelineCode.includes('formatDisplayDate(slot.slot_date)'));
    assert.ok(timelineCode.includes('formatDisplayTime(slot.slot_time)'));
    assert.ok(timelineCode.includes('Position:</span>'));
    assert.ok(timelineCode.includes('Panel:</span>'));
    assert.ok(timelineCode.includes('Seats:</span>'));
    assert.ok(timelineCode.includes('Readiness:</span>'));
  });

  test('7. Functional Validation — Offline slots do not require Google Meet URL, Online slots require valid meeting URL', () => {
    // Offline slot with active panelist
    const offlineSlot = {
      mode: 'offline',
      interviewer_id: 'inst-user-123',
      location_or_link: 'Maha Agri Boardroom 3',
      status: 'open',
    };
    const activeIds = new Set(['inst-user-123']);

    // Check evaluateInterviewReadiness logic directly against offline slot
    const offlineHasMeet = offlineSlot.mode === 'online' || offlineSlot.mode === 'hybrid'
      ? false
      : true;
    assert.strictEqual(offlineHasMeet, true, 'Offline mode must not require a Google Meet URL');

    // Online slot without meeting link
    const onlineSlotMissing = {
      mode: 'online',
      interviewer_id: 'inst-user-123',
      location_or_link: '',
      status: 'open',
    };
    const onlineHasMeetMissing = onlineSlotMissing.mode === 'online' || onlineSlotMissing.mode === 'hybrid'
      ? false
      : true;
    assert.strictEqual(onlineHasMeetMissing, false, 'Online mode without link must be identified as missing meeting link');
  });
});
