import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  toISTCalendarDateString,
  addCalendarDaysYYYYMMDD,
  getEarliestEligibleInterviewDateIST,
  evaluateSlotDateAgainstSubmissionIST,
  filterEligibleInterviewSlotsForApplication,
  validateApplicationSlotBookingRules,
} from '../../lib/interviewBookingEligibility.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '../../../..');

function makeSlot(overrides = {}) {
  return {
    id: `slot-${Math.random().toString(36).slice(2, 8)}`,
    job_posting_id: 'job-1',
    drive_id: null,
    campaign_id: null,
    slot_date: '2026-12-03',
    slot_time: '10:00:00',
    mode: 'online',
    location_or_link: null,
    panel_ids: [],
    capacity: 5,
    booked_count: 1,
    status: 'open',
    created_by: null,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

/**
 * Mirrors Step4Confirmation.tsx Strip View, Full Calendar View, Metrics Banner,
 * and Morning/Afternoon slot grouping over filtered eligible slots.
 */
function buildStep4UiProjection(rawSlots, submittedAt, year, month, referenceNow) {
  const eligibleSlots = filterEligibleInterviewSlotsForApplication(rawSlots, {
    submittedAt,
    jobPostingId: 'job-1',
    referenceNow,
  });

  const submissionDateIST = toISTCalendarDateString(submittedAt);
  const map = new Map();
  for (const s of eligibleSlots) {
    const dKey = String(s.slot_date).split('T')[0];
    if (!map.has(dKey)) map.set(dKey, []);
    map.get(dKey).push(s);
  }
  const sortedDates = Array.from(map.keys()).sort();
  const dateSlotGroups = sortedDates.map((dateStr) => {
    const daySlots = map.get(dateStr).sort((a, b) => a.slot_time.localeCompare(b.slot_time));
    const availableSeats = daySlots.reduce(
      (sum, s) => sum + Math.max(0, (s.capacity || 1) - (s.booked_count || 0)),
      0,
    );
    return { dateStr, slots: daySlots, count: daySlots.length, availableSeats };
  });

  const totalOpenSlots = eligibleSlots.reduce(
    (sum, s) => sum + Math.max(0, (s.capacity || 1) - (s.booked_count || 0)),
    0,
  );
  const earliestAvailableDate = dateSlotGroups.length > 0 ? dateSlotGroups[0].dateStr : null;

  const groupMap = new Map(dateSlotGroups.map((g) => [g.dateStr, g.availableSeats]));
  const totalDays = new Date(year, month + 1, 0).getDate();
  const calendarGrid = [];
  for (let d = 1; d <= totalDays; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isBlocked = Boolean(submissionDateIST && dateStr <= submissionDateIST);
    const seats = isBlocked ? undefined : groupMap.get(dateStr);
    calendarGrid.push({
      dateStr,
      availableSeats: seats ?? 0,
      hasSlots: seats !== undefined,
    });
  }

  const activeGroupSlots = dateSlotGroups[0]?.slots || [];
  const morningSlots = activeGroupSlots.filter((s) => parseInt(s.slot_time.split(':')[0], 10) < 12);
  const afternoonSlots = activeGroupSlots.filter((s) => {
    const h = parseInt(s.slot_time.split(':')[0], 10);
    return h >= 12 && h < 17;
  });

  return {
    eligibleSlots,
    dateSlotGroups,
    availableDatesCount: dateSlotGroups.length,
    earliestAvailableDate,
    totalOpenSlots,
    calendarGrid,
    morningSlots,
    afternoonSlots,
  };
}

test('MAHA-AGRI Careers — Interview Same-Day Booking Restriction Suite (15 Scenarios)', async (t) => {
  // Ref clock: 2026-12-02 14:00 IST (08:30 UTC)
  const nowRef = new Date('2026-12-02T08:30:00Z');
  const submittedToday = '2026-12-02T06:00:00Z'; // 11:30 IST on 2026-12-02
  const submittedYesterday = '2026-12-01T09:00:00Z'; // 14:30 IST on 2026-12-01
  const submittedEarlier = '2026-11-27T09:00:00Z'; // 14:30 IST on 2026-11-27

  const fixtureSlots = [
    makeSlot({ id: 'past-dec1', slot_date: '2026-12-01', slot_time: '11:00:00', capacity: 4, booked_count: 0 }),
    makeSlot({ id: 'today-expired-10', slot_date: '2026-12-02', slot_time: '10:00:00', capacity: 4, booked_count: 1 }),
    makeSlot({ id: 'today-morning-11', slot_date: '2026-12-02', slot_time: '11:30:00', capacity: 4, booked_count: 0 }),
    makeSlot({ id: 'today-future-16', slot_date: '2026-12-02', slot_time: '16:00:00', capacity: 5, booked_count: 1 }),
    makeSlot({ id: 'tomorrow-morning-10', slot_date: '2026-12-03', slot_time: '10:00:00', capacity: 4, booked_count: 1 }),
    makeSlot({ id: 'tomorrow-afternoon-15', slot_date: '2026-12-03', slot_time: '15:00:00', capacity: 3, booked_count: 0 }),
    makeSlot({ id: 'dayafter-11', slot_date: '2026-12-04', slot_time: '11:00:00', capacity: 2, booked_count: 0 }),
  ];

  await t.test('1. Application submitted today: today slots are completely hidden', () => {
    const eligible = filterEligibleInterviewSlotsForApplication(fixtureSlots, {
      submittedAt: submittedToday,
      referenceNow: nowRef,
    });
    assert.ok(!eligible.some((s) => s.slot_date === '2026-12-02'));
  });

  await t.test('2. Application submitted today: tomorrow slots are visible', () => {
    const eligible = filterEligibleInterviewSlotsForApplication(fixtureSlots, {
      submittedAt: submittedToday,
      referenceNow: nowRef,
    });
    assert.ok(eligible.some((s) => s.id === 'tomorrow-morning-10'));
    assert.ok(eligible.some((s) => s.id === 'tomorrow-afternoon-15'));
    assert.ok(eligible.some((s) => s.id === 'dayafter-11'));
  });

  await t.test('3. Application submitted yesterday: today unexpired slots are visible while expired earlier today slots remain hidden', () => {
    const eligible = filterEligibleInterviewSlotsForApplication(fixtureSlots, {
      submittedAt: submittedYesterday,
      referenceNow: nowRef,
    });
    // 10:00 and 11:30 are before 14:00 IST on 2026-12-02 -> expired; 16:00 is open and eligible
    assert.ok(!eligible.some((s) => s.id === 'today-expired-10'));
    assert.ok(!eligible.some((s) => s.id === 'today-morning-11'));
    assert.ok(eligible.some((s) => s.id === 'today-future-16'));
  });

  await t.test('4. Application submitted earlier: future slots remain available', () => {
    const eligible = filterEligibleInterviewSlotsForApplication(fixtureSlots, {
      submittedAt: submittedEarlier,
      referenceNow: nowRef,
    });
    assert.deepEqual(
      eligible.map((s) => s.id),
      ['today-future-16', 'tomorrow-morning-10', 'tomorrow-afternoon-15', 'dayafter-11'],
    );
  });

  await t.test('5. Past interview dates remain unavailable even when application was submitted earlier', () => {
    const eligible = filterEligibleInterviewSlotsForApplication(fixtureSlots, {
      submittedAt: submittedEarlier,
      referenceNow: nowRef,
    });
    assert.ok(!eligible.some((s) => s.slot_date === '2026-12-01'));
  });

  await t.test('6. Full Calendar View excludes submission date (dec-02 shows no slots / not clickable)', () => {
    const ui = buildStep4UiProjection(fixtureSlots, submittedToday, 2026, 11, nowRef);
    const dec02Cell = ui.calendarGrid.find((c) => c.dateStr === '2026-12-02');
    const dec03Cell = ui.calendarGrid.find((c) => c.dateStr === '2026-12-03');
    assert.equal(dec02Cell.hasSlots, false);
    assert.equal(dec02Cell.availableSeats, 0);
    assert.equal(dec03Cell.hasSlots, true);
    assert.equal(dec03Cell.availableSeats, 6); // 3 + 3 seats
  });

  await t.test('7. Strip View excludes submission date', () => {
    const ui = buildStep4UiProjection(fixtureSlots, submittedToday, 2026, 11, nowRef);
    assert.deepEqual(
      ui.dateSlotGroups.map((g) => g.dateStr),
      ['2026-12-03', '2026-12-04'],
    );
  });

  await t.test('8. Available Dates count excludes same-day dates', () => {
    const uiToday = buildStep4UiProjection(fixtureSlots, submittedToday, 2026, 11, nowRef);
    const uiYesterday = buildStep4UiProjection(fixtureSlots, submittedYesterday, 2026, 11, nowRef);
    assert.equal(uiToday.availableDatesCount, 2); // Dec 3, Dec 4
    assert.equal(uiYesterday.availableDatesCount, 3); // Dec 2, Dec 3, Dec 4
  });

  await t.test('9. Earliest Available date is calculated accurately', () => {
    const uiToday = buildStep4UiProjection(fixtureSlots, submittedToday, 2026, 11, nowRef);
    const uiYesterday = buildStep4UiProjection(fixtureSlots, submittedYesterday, 2026, 11, nowRef);
    assert.equal(uiToday.earliestAvailableDate, '2026-12-03');
    assert.equal(uiYesterday.earliestAvailableDate, '2026-12-02');
    assert.equal(getEarliestEligibleInterviewDateIST(submittedToday), '2026-12-03');
  });

  await t.test('10. Total Open Slots and Morning/Afternoon filters exclude same-day slots', () => {
    // Compare with only today + tomorrow slots so numbers are unmistakable
    const twoDaySlots = [
      makeSlot({ id: 't1', slot_date: '2026-12-02', slot_time: '16:00:00', capacity: 10, booked_count: 0 }),
      makeSlot({ id: 'm1', slot_date: '2026-12-03', slot_time: '09:30:00', capacity: 3, booked_count: 1 }), // 2 left
      makeSlot({ id: 'a1', slot_date: '2026-12-03', slot_time: '14:30:00', capacity: 4, booked_count: 1 }), // 3 left
    ];
    const ui = buildStep4UiProjection(twoDaySlots, submittedToday, 2026, 11, nowRef);
    assert.equal(ui.totalOpenSlots, 5); // excludes today's 10 seats completely
    assert.deepEqual(ui.morningSlots.map((s) => s.id), ['m1']);
    assert.deepEqual(ui.afternoonSlots.map((s) => s.id), ['a1']);
  });

  await t.test('11. Direct backend booking request for same-day slot is rejected', () => {
    const res = validateApplicationSlotBookingRules({
      actor: { authUserId: 'user-a', authUserPhone: '9876543210' },
      application: {
        id: 'app-a',
        candidate_id: 'cand-a',
        job_posting_id: 'job-1',
        status: 'submitted',
        submitted_at: submittedToday,
        candidate: { id: 'cand-a', user_id: 'user-a', mobile: '9876543210' },
      },
      slot: makeSlot({ id: 'today-future-16', slot_date: '2026-12-02', slot_time: '16:00:00' }),
      referenceNow: nowRef,
    });

    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'SAME_DAY_BOOKING_NOT_ALLOWED');
    assert.match(res.error.message, /0?3 Dec,? 2026/);
  });

  await t.test('12. Direct backend booking request for future eligible slot follows existing booking rules and passes', () => {
    const res = validateApplicationSlotBookingRules({
      actor: { authUserId: 'user-a', authUserPhone: '9876543210' },
      application: {
        id: 'app-a',
        candidate_id: 'cand-a',
        job_posting_id: 'job-1',
        status: 'submitted',
        submitted_at: submittedToday,
        candidate: { id: 'cand-a', user_id: 'user-a', mobile: '9876543210' },
      },
      slot: makeSlot({ id: 'tomorrow-morning-10', slot_date: '2026-12-03', slot_time: '10:00:00' }),
      referenceNow: nowRef,
    });

    assert.equal(res.ok, true);
    assert.equal(res.submissionDateIST, '2026-12-02');
    assert.equal(res.earliestEligibleDateIST, '2026-12-03');
  });

  await t.test('13. Candidate cannot use another candidate application or substitute registration/other-app dates', () => {
    // Attempt by Candidate A to book Candidate B's application (even if Candidate A submits Candidate B's mobile)
    const crossCandidate = validateApplicationSlotBookingRules({
      actor: {
        authUserId: 'user-a',
        authUserPhone: '9999999999',
        candidateMobile: '8888888888',
      },
      application: {
        id: 'app-b',
        candidate_id: 'cand-b',
        job_posting_id: 'job-1',
        status: 'submitted',
        submitted_at: submittedYesterday,
        candidate: { id: 'cand-b', user_id: 'user-b', mobile: '8888888888' },
      },
      slot: makeSlot({ slot_date: '2026-12-03', slot_time: '10:00:00' }),
      referenceNow: nowRef,
    });
    assert.equal(crossCandidate.ok, false);
    assert.equal(crossCandidate.error.code, 'FORBIDDEN');

    // Multi-application isolation for same candidate: App 1 submitted yesterday (Dec 1) allows Dec 2,
    // App 2 submitted today (Dec 2) blocks Dec 2 despite App 1 & registration being older.
    const app1Res = validateApplicationSlotBookingRules({
      actor: { authUserId: 'user-a' },
      application: {
        id: 'app-1',
        candidate_id: 'cand-a',
        job_posting_id: 'job-1',
        status: 'submitted',
        submitted_at: submittedYesterday,
        candidate: { id: 'cand-a', user_id: 'user-a', mobile: '9876543210' },
      },
      slot: makeSlot({ job_posting_id: 'job-1', slot_date: '2026-12-02', slot_time: '16:00:00' }),
      referenceNow: nowRef,
    });
    const app2Res = validateApplicationSlotBookingRules({
      actor: { authUserId: 'user-a' },
      application: {
        id: 'app-2',
        candidate_id: 'cand-a',
        job_posting_id: 'job-2',
        status: 'submitted',
        submitted_at: submittedToday,
        candidate: { id: 'cand-a', user_id: 'user-a', mobile: '9876543210' },
      },
      slot: makeSlot({ job_posting_id: 'job-2', slot_date: '2026-12-02', slot_time: '16:00:00' }),
      referenceNow: nowRef,
    });
    assert.equal(app1Res.ok, true);
    assert.equal(app2Res.ok, false);
    assert.equal(app2Res.error.code, 'SAME_DAY_BOOKING_NOT_ALLOWED');
  });

  await t.test('14. IST midnight and UTC boundary cases are handled without UTC-to-IST drift', () => {
    // 2026-12-02T18:29:59Z == 2026-12-02 23:59:59 IST -> Dec 2 submission -> Dec 3 allowed
    const beforeIstMidnight = '2026-12-02T18:29:59Z';
    assert.equal(toISTCalendarDateString(beforeIstMidnight), '2026-12-02');
    assert.equal(getEarliestEligibleInterviewDateIST(beforeIstMidnight), '2026-12-03');
    assert.equal(evaluateSlotDateAgainstSubmissionIST('2026-12-02', beforeIstMidnight).eligible, false);
    assert.equal(evaluateSlotDateAgainstSubmissionIST('2026-12-03', beforeIstMidnight).eligible, true);

    // 2026-12-02T18:30:01Z == 2026-12-03 00:00:01 IST -> STILL Dec 2 in UTC, BUT Dec 3 in IST!
    // Must block Dec 3 and allow Dec 4+ in IST.
    const afterIstMidnight = '2026-12-02T18:30:01Z';
    assert.equal(toISTCalendarDateString(afterIstMidnight), '2026-12-03');
    assert.equal(getEarliestEligibleInterviewDateIST(afterIstMidnight), '2026-12-04');
    assert.equal(evaluateSlotDateAgainstSubmissionIST('2026-12-03', afterIstMidnight).eligible, false);
    assert.equal(evaluateSlotDateAgainstSubmissionIST('2026-12-04', afterIstMidnight).eligible, true);

    // Pure YYYY-MM-DD month/year rollover
    assert.equal(addCalendarDaysYYYYMMDD('2026-12-31', 1), '2027-01-01');
  });

  await t.test('15. Existing confirmed bookings and backend/UI integration wiring remain intact', () => {
    const apiSrc = readFileSync(resolve(projectRoot, 'src/careers/lib/api.ts'), 'utf8');
    const step4Src = readFileSync(resolve(projectRoot, 'src/careers/portal/steps/Step4Confirmation.tsx'), 'utf8');
    const schedSrc = readFileSync(resolve(projectRoot, 'src/careers/dashboard/InterviewSchedule.tsx'), 'utf8');
    const calSrc = readFileSync(resolve(projectRoot, 'src/careers/portal/steps/InterviewCalendar.tsx'), 'utf8');
    const wizSrc = readFileSync(resolve(projectRoot, 'src/careers/portal/CandidateApplyWizard.tsx'), 'utf8');

    // Confirm getMyInterviewBookings does NOT delete, filter out, or reschedule existing confirmed bookings
    const bookingsStart = apiSrc.indexOf('export async function getMyInterviewBookings');
    const bookingsEnd = apiSrc.indexOf('export async function getMyAllAppointmentLetters');
    const bookingsBody = apiSrc.slice(bookingsStart, bookingsEnd);
    assert.ok(!bookingsBody.includes('SAME_DAY_BOOKING_NOT_ALLOWED'));
    assert.ok(!bookingsBody.includes('filterEligibleInterviewSlotsForApplication'));

    // Confirm backend enforcement in bookApplicationToSlot & requestCandidateReschedule
    assert.ok(apiSrc.includes('validateApplicationSlotBookingRules'));
    assert.ok(apiSrc.includes('filterEligibleInterviewSlotsForApplication'));

    // Confirm UI components enforce application-specific submission date filtering & empty state
    assert.ok(step4Src.includes('filterEligibleInterviewSlotsForApplication'));
    assert.ok(step4Src.includes('No Eligible Interview Slots Available'));
    assert.ok(schedSrc.includes('filterEligibleInterviewSlotsForApplication'));
    assert.ok(calSrc.includes('filterEligibleInterviewSlotsForApplication'));
    assert.ok(wizSrc.includes('state.submittedAt || existingApp?.submitted_at || null'));
  });
});
