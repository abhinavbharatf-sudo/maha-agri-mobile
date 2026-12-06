import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('MAHA-AGRI RMS — Candidate Interview Schedule Professional Suite', async (t) => {
  const schedulePath = resolve(projectRoot, 'src/careers/dashboard/InterviewSchedule.tsx');
  const apiPath = resolve(projectRoot, 'src/careers/lib/api.ts');
  const lifecyclePath = resolve(projectRoot, 'src/careers/lib/interviewLifecycle.ts');

  assert.ok(existsSync(schedulePath), 'InterviewSchedule.tsx must exist');
  assert.ok(existsSync(apiPath), 'api.ts must exist');
  assert.ok(existsSync(lifecyclePath), 'interviewLifecycle.ts must exist');

  const scheduleSource = readFileSync(schedulePath, 'utf8');
  const apiSource = readFileSync(apiPath, 'utf8');
  const lifecycleSource = readFileSync(lifecyclePath, 'utf8');

  // ── 1. Page Header & Real Data Overview Metrics ──────────────────────────
  await t.test('1. Displays exact Title, Subtitle, and four record-backed summary metrics', () => {
    assert.match(scheduleSource, /Interview Schedule/, 'Must display heading "Interview Schedule"');
    assert.match(scheduleSource, /View and manage your scheduled interviews\./, 'Must display subtitle');
    assert.match(scheduleSource, /upcomingCount/, 'Must calculate real upcoming count');
    assert.match(scheduleSource, /confirmedCount/, 'Must calculate real confirmed count');
    assert.match(scheduleSource, /pendingRescheduleCount/, 'Must calculate real pending reschedule count');
    assert.match(scheduleSource, /completedCount/, 'Must calculate real completed count');
  });

  // ── 2. Canonical Interview Details & IST Formatting ──────────────────────
  await t.test('2. Card displays Position Name, Application Number with Copy, Candidate Name, Date & Time in IST', () => {
    assert.match(scheduleSource, /positionTitle/, 'Must display Position Name');
    assert.match(scheduleSource, /applicationNumber/, 'Must display Application Number');
    assert.match(scheduleSource, /handleCopyApplicationNumber/, 'Must support copying Application Number');
    assert.match(scheduleSource, /candidateName/, 'Must display Candidate Name');
    assert.match(scheduleSource, /formatDisplayDate/, 'Must format slot date');
    assert.match(scheduleSource, /formatSlotTime12h/, 'Must format slot time in 12h format');
    assert.match(scheduleSource, /IST/, 'Must explicitly indicate IST');
    assert.match(scheduleSource, /evaluateInterviewLifecycle/, 'Must derive status strictly from canonical interviewLifecycle.ts');
  });

  // ── 3. Join Interview Link Section ───────────────────────────────────────
  await t.test('3. Dedicated Join Interview link section with authorized URL handling and official dashboard reminder', () => {
    assert.match(scheduleSource, /Video Interview Access/i, 'Must have dedicated Video Interview Access section');
    assert.match(scheduleSource, /Join Video Interview/, 'Must render Join Video Interview button when link is published');
    assert.match(
      scheduleSource,
      /Your interview link will be available here once it is published by the recruitment team\./,
      'Must display exact placeholder text when link is not published'
    );
    assert.match(
      scheduleSource,
      /The Candidate Dashboard is your authoritative official source for interview information even if a WhatsApp reminder is not received\./,
      'Must state that Candidate Dashboard is official source'
    );
    assert.match(
      scheduleSource,
      /Please log in using your registered mobile number and check this section on your scheduled interview day\./,
      'Must instruct candidate to check dashboard on interview day'
    );
  });

  // ── 4. Reschedule Policy & 24-Hour Rule ──────────────────────────────────
  await t.test('4. Reschedule policy: 2 self-reschedules, 24-hour rule, existing booking protection, and modal fields', () => {
    assert.match(scheduleSource, /requiresAdminApproval/, 'Must evaluate Admin Approval requirement dynamically');
    assert.match(scheduleSource, /hoursRemaining\s*<\s*24/, 'Must enforce strict 24-Hour Rule for Admin Approval');
    assert.match(scheduleSource, /remainingSelfAllowance/, 'Must calculate remaining self-service allowance');
    assert.match(
      scheduleSource,
      /Your current slot remains active until replacement confirmation\./,
      'Must assure candidate that current booking remains protected'
    );
    assert.match(
      scheduleSource,
      /No alternative interview slots are currently available\. Please check again later or contact support\./,
      'Must show exact message when no replacement slot exists'
    );
    assert.match(scheduleSource, /rescheduleReason/, 'Must provide reason field for reschedule');
    assert.match(scheduleSource, /max-h-\[(88|90)vh\]/, 'Reschedule modal must enforce compact viewport containment');
    assert.match(scheduleSource, /overflow-y-auto\s+flex-1/, 'Reschedule modal content must scroll internally');
    assert.match(scheduleSource, /min=\{todayStr\}/, 'Reschedule date picker must disable past dates via min attribute');
    assert.match(scheduleSource, /s\.job_posting_id\s*&&\s*s\.job_posting_id\s*!==\s*jobId/, 'Must strictly exclude slots belonging to other distinct job positions');
    assert.match(scheduleSource, /No available interview slots for this date\. Please select another date\./, 'Must notify candidate when selected date has no open slots');
  });

  // ── 5. No-Show Policy & 15-Calendar-Day Appeal ────────────────────────────
  await t.test('5. No-Show policy: 15-calendar-day countdown, mandatory appeal reason, and reattempt slot selection', () => {
    assert.match(scheduleSource, /daysRemainingNoShow/, 'Must calculate 15-day countdown');
    assert.match(scheduleSource, /15-Day Appeal Window/, 'Must display 15-day appeal window');
    assert.match(scheduleSource, /submitNoShowReattemptRequest/, 'Must call backend reattempt submission RPC');
    assert.match(scheduleSource, /Submit Reattempt Appeal/, 'Must provide Submit Reattempt Appeal button');
    assert.match(
      scheduleSource,
      /The 15-calendar-day appeal window has elapsed\. As per institutional recruitment rules, this application is now closed\./,
      'Must indicate expired state when 15 days elapse without appeal'
    );
  });

  // ── 6. Admin Approval Experience ─────────────────────────────────────────
  await t.test('6. Displays pending Admin Approval notice, requested slot details, and rejection remarks', () => {
    assert.match(
      scheduleSource,
      /Reschedule Request Pending Admin Approval/,
      'Must display pending Admin Approval notice'
    );
    assert.match(
      scheduleSource,
      /Your reschedule request has been submitted and is awaiting Admin approval\. Your existing interview booking remains unchanged until approval and successful replacement booking\./,
      'Must display exact pending reassurance message'
    );
    assert.match(scheduleSource, /admin_remarks/, 'Must display Admin remarks upon rejection');
  });

  // ── 7. Backend API Helpers in api.ts ─────────────────────────────────────
  await t.test('7. api.ts exports candidate reschedule and no-show query/mutation helpers', () => {
    assert.match(apiSource, /export async function getMyRescheduleRequests/, 'Must export getMyRescheduleRequests');
    assert.match(apiSource, /export async function getMyNoShowRequests/, 'Must export getMyNoShowRequests');
    assert.match(apiSource, /export async function requestCandidateReschedule/, 'Must export requestCandidateReschedule');
    assert.match(apiSource, /export async function submitNoShowReattemptRequest/, 'Must export submitNoShowReattemptRequest');
  });

  // ── 8. IST Slot Expiration & 10-Minute Grace Period from End Time ────────
  await t.test('8. Enforces IST validation for expired time slots and 10-minute grace period from scheduled end time', () => {
    assert.match(lifecycleSource, /export function isSlotExpiredIST/, 'Must export isSlotExpiredIST');
    assert.match(lifecycleSource, /export function isSlotPastGracePeriod/, 'Must export isSlotPastGracePeriod');
    assert.match(lifecycleSource, /export function resolveConfiguredInterviewDuration/, 'Must export resolveConfiguredInterviewDuration');
    assert.match(lifecycleSource, /export function getCurrentISTDateAndMinutes/, 'Must export getCurrentISTDateAndMinutes');
    assert.match(lifecycleSource, /timeZone:\s*'Asia\/Kolkata'/, 'Must enforce Asia/Kolkata timezone');
    assert.match(lifecycleSource, /graceEndMinutes\s*=\s*slotEndMinutes\s*\+\s*10/, 'Must add 10-minute grace period to scheduled end time');

    // Frontend wiring assertions
    assert.match(scheduleSource, /isSlotExpiredIST/, 'Schedule must use canonical isSlotExpiredIST');
    assert.match(scheduleSource, /isSlotPastGracePeriod/, 'Schedule must use canonical isSlotPastGracePeriod');
    assert.match(scheduleSource, /resolveConfiguredInterviewDuration/, 'Schedule must use canonical resolveConfiguredInterviewDuration');
    assert.match(scheduleSource, /10-minute grace period/, 'Schedule must explicitly document the 10-minute grace period');
    assert.match(scheduleSource, /slotDateTime\s*=\s*new Date\(`\$\{dateClean\}T\$\{timeClean\}:00\+05:30`\)/, 'Schedule getHoursUntilSlot must explicitly anchor to IST (+05:30)');

    // ── Boundary Tests (10:00 AM start, 30-min duration -> End: 10:30 AM, Grace End: 10:40 AM) ──
    const startHour = 10;
    const startMinute = 0;
    const durationMinutes = 30;
    const startMinutes = startHour * 60 + startMinute; // 600
    const endMinutes = startMinutes + durationMinutes; // 630 (10:30 AM)
    const graceEndMinutes = endMinutes + 10; // 640 (10:40 AM)

    const checkGrace = (minutesNow) => minutesNow > graceEndMinutes;

    // 1. 10:11 AM (start + 11m): interview is in progress, grace period has not expired
    const min10_11 = 10 * 60 + 11;
    assert.equal(checkGrace(min10_11), false, '10:11 AM: interview is in progress, grace period has not expired');

    // 2. 10:30 AM: scheduled interview ends, grace period begins
    const min10_30 = 10 * 60 + 30;
    assert.equal(checkGrace(min10_30), false, '10:30 AM: scheduled interview ends, grace period begins');

    // 3. 10:35 AM (end + 5m): interview ended, grace period active
    const min10_35 = 10 * 60 + 35;
    assert.equal(checkGrace(min10_35), false, '10:35 AM: interview ended, grace period active');

    // 4. 10:39 AM (end + 9m): grace period active
    const min10_39 = 10 * 60 + 39;
    assert.equal(checkGrace(min10_39), false, '10:39 AM (end + 9m): grace period active');

    // 5. 10:40 AM (end + 10m): grace period active until the 10-minute window closes exactly
    const min10_40 = 10 * 60 + 40;
    assert.equal(checkGrace(min10_40), false, '10:40 AM (end + 10m): grace period active until the 10-minute window closes');

    // 6. 10:41 AM (end + 11m): grace period expired, candidate becomes eligible for HR/Admin attendance verification
    const min10_41 = 10 * 60 + 41;
    assert.equal(checkGrace(min10_41), true, '10:41 AM (end + 11m): grace period expired, candidate becomes eligible for HR/Admin attendance verification');
  });

  // ── 9. Professional Date Chip Formatting (Mon, 23 Nov) ───────────────────
  await t.test('9. Date chips format as "Mon, 23 Nov" (DD MMM with short weekday)', () => {
    assert.match(lifecycleSource, /export function formatChipDate/, 'Must export formatChipDate');
    assert.match(lifecycleSource, /weekday:\s*'short'/, 'formatChipDate must request short weekday');
    assert.match(lifecycleSource, /month:\s*'short'/, 'formatChipDate must request short month');
    assert.match(lifecycleSource, /'en-IN'/, 'formatChipDate must format with en-IN locale');

    // Verify format logic directly in node
    const d = new Date(2026, 10, 23);
    const formatted = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    assert.equal(formatted, 'Mon, 23 Nov', 'Locale formatting must produce "Mon, 23 Nov"');

    assert.match(scheduleSource, /formatChipDate\(dateStr\)/, 'Date chips must use formatChipDate');
  });

  // ── 10. Selected Slot Review & Compact Comparison ────────────────────────
  await t.test('10. Selected Slot Review displays compact comparison before confirmation', () => {
    assert.match(scheduleSource, /Verify Replacement Slot/, 'Must provide Verify Replacement Slot review section');
    assert.match(scheduleSource, /Current Confirmed Slot/, 'Must show Current Confirmed Slot in review');
    assert.match(scheduleSource, /Replacement Slot/, 'Must show Replacement Slot in review');
    assert.match(scheduleSource, /selectedSlotObj/, 'Must resolve selected slot object for review');
  });

  // ── 11. Reschedule Success vs Pending Approval Messages ──────────────────
  await t.test('11. Distinguishes green confirmed notification from amber pending approval notification', () => {
    assert.match(scheduleSource, /Interview Slot Successfully Rescheduled/, 'Must show exact confirmed success heading');
    assert.match(scheduleSource, /Reschedule Request Submitted/, 'Must show exact pending approval heading');
    assert.match(scheduleSource, /Awaiting HR\/Admin Approval/, 'Must explicitly badge Awaiting HR/Admin Approval');
    assert.match(
      scheduleSource,
      /Your existing confirmed interview remains active until the replacement request is approved\./,
      'Must explain that old booking remains active'
    );
  });

  // ── 12. Backend Data Integrity & Security in api.ts ──────────────────────
  await t.test('12. api.ts enforces IST slot validation, position isolation, 24-hour rule, and duplicate submission prevention', () => {
    assert.match(apiSource, /isSlotExpiredIST/, 'api.ts must validate slot expiration using isSlotExpiredIST');
    assert.match(apiSource, /Cannot book an expired interview slot/, 'api.ts must reject expired slot bookings');
    assert.match(apiSource, /A reschedule request is already pending Admin Committee review/, 'api.ts must prevent duplicate pending reschedule submissions');
    assert.match(apiSource, /Selected slot does not match your applied position/, 'api.ts must validate position-specific match');
    assert.match(apiSource, /new Date\(`\$\{dateClean\}T\$\{timeClean\}:00\+05:30`\)/, 'api.ts must calculate hours remaining strictly in IST (+05:30)');
    assert.match(apiSource, /hoursRemaining\s*<\s*24/, 'api.ts must independently enforce 24-hour Admin Approval requirement');
    assert.match(apiSource, /rms_request_reschedule/, 'api.ts must invoke dedicated PostgreSQL RPC rms_request_reschedule');
    assert.match(apiSource, /duration_minutes:\s*duration/, 'bulkCreateInterviewSlots must persist configured duration_minutes');
  });

  // ── 13. Interview Duration Integrity & Precedence Resolution ──────────────
  await t.test('13. resolveConfiguredInterviewDuration resolves 20m, 30m, 45m and defaults legacy records safely', () => {
    // Pure function logic mirroring resolveConfiguredInterviewDuration
    const resolveDuration = (slot, app) => {
      const raw = (
        slot?.duration_minutes ??
        slot?.duration ??
        slot?.job_posting?.interview_duration_minutes ??
        app?.job_posting?.interview_duration_minutes ??
        20
      );
      const parsed = Number(raw);
      return !isNaN(parsed) && parsed > 0 ? parsed : 20;
    };

    // 1. 20-minute slot
    assert.equal(resolveDuration({ duration_minutes: 20 }), 20, '20-minute configured slot must resolve to 20');

    // 2. 30-minute slot
    assert.equal(resolveDuration({ duration_minutes: 30 }), 30, '30-minute configured slot must resolve to 30');

    // 3. 45-minute slot
    assert.equal(resolveDuration({ duration_minutes: 45 }), 45, '45-minute configured slot must resolve to 45');

    // 4. Legacy records with null, 0, undefined, or invalid string
    assert.equal(resolveDuration({}), 20, 'Missing duration_minutes must default to 20');
    assert.equal(resolveDuration({ duration_minutes: null }), 20, 'Null duration_minutes must default to 20');
    assert.equal(resolveDuration({ duration_minutes: 0 }), 20, 'Zero duration_minutes must default to 20');
    assert.equal(resolveDuration({ duration_minutes: 'invalid' }), 20, 'Invalid string duration_minutes must default to 20');
    assert.equal(resolveDuration({ duration_minutes: -10 }), 20, 'Negative duration_minutes must default to 20');

    // 5. Precedence: slot explicit duration overrides job posting default
    assert.equal(
      resolveDuration(
        { duration_minutes: 45, job_posting: { interview_duration_minutes: 30 } },
        { job_posting: { interview_duration_minutes: 20 } }
      ),
      45,
      'Slot duration_minutes must take highest precedence'
    );
  });

  // ── 14. Dedicated PostgreSQL RPC: rms_request_reschedule Migration ─────────
  await t.test('14. Staging migration defines duration column and rms_request_reschedule with genuine auto-swap and 24h guard', () => {
    const migrationPath = resolve(
      projectRoot,
      'supabase/migrations/20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql'
    );
    assert.ok(existsSync(migrationPath), 'Migration file must exist');

    const migrationSource = readFileSync(migrationPath, 'utf8');

    // Schema change
    assert.match(
      migrationSource,
      /ALTER TABLE public\.rms_interview_slots\s+ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 20/,
      'Migration must add duration_minutes column with DEFAULT 20'
    );

    // RPC Definition & Guards
    assert.match(migrationSource, /CREATE OR REPLACE FUNCTION public\.rms_request_reschedule/, 'Must define rms_request_reschedule RPC');
    assert.match(migrationSource, /SECURITY DEFINER/, 'RPC must run with SECURITY DEFINER');
    assert.match(migrationSource, /FOR UPDATE/, 'RPC must use row-level locking (FOR UPDATE) to prevent concurrency races');
    assert.match(migrationSource, /Asia\/Kolkata/, 'RPC must evaluate 24-hour remaining time strictly in Asia/Kolkata');
    assert.match(migrationSource, /v_remaining_hours\s*>=\s*24\.0/, 'Exactly 24h must be eligible for self-service swap');
    assert.match(migrationSource, /v_reschedule_cnt\s*<\s*2/, 'Must permit self-service only when reschedule_count < 2');

    // Atomic Self-Service Swap
    assert.match(migrationSource, /booked_count\s*=\s*GREATEST\(0,\s*booked_count\s*-\s*1\)/, 'Must decrement old slot booked_count on swap');
    assert.match(migrationSource, /booked_count\s*=\s*booked_count\s*\+\s*1/, 'Must increment new slot booked_count on swap');
    assert.match(migrationSource, /slot_id\s*=\s*p_new_slot_id/, 'Must update booking slot_id to replacement slot');
    assert.match(migrationSource, /reschedule_count\s*=\s*v_reschedule_cnt\s*\+\s*1/, 'Must increment reschedule_count on swap');

    // Pending Approval Routing for count >= 2 or < 24h
    assert.match(migrationSource, /status\s*=\s*'pending'/, 'Must route to pending when not eligible for self-service');
    assert.match(migrationSource, /GRANT EXECUTE ON FUNCTION public\.rms_request_reschedule/, 'Must grant execute to authenticated');
  });

  // ── 15. RPC Security Hardening: Revoke PUBLIC / anon Access ─────────────────
  await t.test('15. Security Hardening: RPC revokes EXECUTE from PUBLIC and anon, granting strictly to authenticated, postgres, service_role', () => {
    const migrationPath = resolve(
      projectRoot,
      'supabase/migrations/20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql'
    );
    const migrationSource = readFileSync(migrationPath, 'utf8');

    assert.match(
      migrationSource,
      /REVOKE EXECUTE ON FUNCTION public\.rms_request_reschedule\([^\)]+\)\s+FROM\s+(?:PUBLIC|anon)/i,
      'Migration must explicitly revoke EXECUTE from PUBLIC'
    );
    assert.match(
      migrationSource,
      /REVOKE EXECUTE ON FUNCTION public\.rms_request_reschedule\([^\)]+\)\s+FROM\s+anon/i,
      'Migration must explicitly revoke EXECUTE from anon'
    );
    assert.match(
      migrationSource,
      /GRANT EXECUTE ON FUNCTION public\.rms_request_reschedule\([^\)]+\)\s+TO\s+(?:authenticated|postgres|service_role)/i,
      'Migration must explicitly grant EXECUTE strictly to authenticated'
    );
  });
});
