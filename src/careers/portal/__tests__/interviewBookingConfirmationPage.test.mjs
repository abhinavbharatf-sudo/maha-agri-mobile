import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

test('MAHA-AGRI RMS – Interview Booking Confirmation Page & Workflow Suite', async (t) => {
  const confirmationPagePath = resolve(process.cwd(), 'project/src/careers/portal/InterviewBookingConfirmationPage.tsx');
  const routesPath = resolve(process.cwd(), 'project/src/careers/routes.tsx');
  const step4Path = resolve(process.cwd(), 'project/src/careers/portal/steps/Step4Confirmation.tsx');
  const schedulePath = resolve(process.cwd(), 'project/src/careers/dashboard/InterviewSchedule.tsx');
  const apiPath = resolve(process.cwd(), 'project/src/careers/lib/api.ts');

  assert.ok(existsSync(confirmationPagePath), 'InterviewBookingConfirmationPage.tsx must exist');
  const confirmationSource = readFileSync(confirmationPagePath, 'utf8');
  const routesSource = readFileSync(routesPath, 'utf8');
  const step4Source = readFileSync(step4Path, 'utf8');
  const scheduleSource = readFileSync(schedulePath, 'utf8');
  const apiSource = readFileSync(apiPath, 'utf8');

  // ── 1. Success Header Elements ─────────────────────────────────────────────
  await t.test('1. Layout contains CheckCircle2, exact Heading, Subheading and INTERVIEW BOOKING CONFIRMED badge', () => {
    assert.match(
      confirmationSource,
      /Interview Booked Successfully!/,
      'Must contain exact heading: "Interview Booked Successfully!"'
    );
    assert.match(
      confirmationSource,
      /Your interview has been successfully scheduled\./,
      'Must contain exact subheading: "Your interview has been successfully scheduled."'
    );
    assert.match(
      confirmationSource,
      /INTERVIEW BOOKING CONFIRMED/,
      'Must display exact badge: "INTERVIEW BOOKING CONFIRMED"'
    );
    assert.match(
      confirmationSource,
      /CheckCircle2/,
      'Must render CheckCircle2 icon'
    );
  });

  // ── 2. Official Interview Details & Application Number ─────────────────────
  await t.test('2. Displays Candidate Name, Position Resolution, Application Number with Copy, Date, Time, Mode and Status', () => {
    assert.match(confirmationSource, /candidateName/, 'Must display Candidate Name');
    assert.match(confirmationSource, /positionTitle/, 'Must display Position Name');
    assert.match(confirmationSource, /resolvePositionTitle/, 'Must resolve actual position title from application and job posting');
    assert.match(confirmationSource, /applicationNumber/, 'Must display Application Number');
    assert.match(confirmationSource, /resolveApplicationNumber/, 'Must resolve actual application number');
    assert.match(confirmationSource, /handleCopyApplicationNumber/, 'Must provide copy action for Application Number');
    assert.match(confirmationSource, /slotDate/, 'Must display Interview Date');
    assert.match(confirmationSource, /slotTime/, 'Must display Interview Time');
    assert.match(confirmationSource, /formatSlotTime12h/, 'Must format slot time in 12h format');
    assert.match(confirmationSource, /formatDisplayDate/, 'Must format slot date in full locale display');
    assert.match(confirmationSource, /Online Video Interview/, 'Must display Online Video Interview mode');
    assert.match(confirmationSource, /Confirmed/, 'Must display Confirmed booking status');
    assert.doesNotMatch(
      confirmationSource,
      /bookingReference\s*=/i,
      'Must remove separate bookingReference variable and display'
    );
  });

  // ── 3. Highlighted Interview Link Instructions ─────────────────────────────
  await t.test('3. Prominently highlights "IMPORTANT – WHERE TO FIND YOUR INTERVIEW LINK", dashboard pathway and official status', () => {
    // Exact prominent heading
    assert.match(
      confirmationSource,
      /IMPORTANT – WHERE TO FIND YOUR INTERVIEW LINK/,
      'Must display prominent heading: "IMPORTANT – WHERE TO FIND YOUR INTERVIEW LINK"'
    );
    assert.match(
      confirmationSource,
      /Application Dashboard/,
      'Must highlight Application Dashboard'
    );
    assert.match(
      confirmationSource,
      /Interview Section/,
      'Must highlight Interview Section'
    );
    assert.match(
      confirmationSource,
      /authoritative official source for the interview link and schedule updates/i,
      'Must state that Application Dashboard is official source even if WhatsApp is delayed/not received'
    );

    // 3 concise instructions
    assert.match(confirmationSource, /Join or report 10–15 minutes before the scheduled interview/i, 'Must instruct to join/report 10-15 mins before');
    assert.match(confirmationSource, /Keep your identity proof and required educational documents ready/i, 'Must instruct to keep documents ready');
    assert.match(confirmationSource, /For online interviews, ensure a stable internet connection and a quiet environment/i, 'Must instruct stable internet & quiet environment');

    // Honest WhatsApp notification handling
    assert.match(confirmationSource, /whatsappDisplayStatus/, 'Must handle honest WhatsApp status evaluation');
    assert.match(confirmationSource, /Please check your Application Dashboard for interview updates/, 'Must provide truthful fallback for interview updates');
  });

  // ── 4. Screenshot Reminder & Manual Dashboard Button ──────────────────────
  await t.test('4. Displays Screenshot Reminder, "Go to My Interview Dashboard", auto-redirect disabled, and removes obsolete actions', () => {
    // Screenshot Reminder
    assert.match(
      confirmationSource,
      /Important Reminder – Save Your Confirmation/,
      'Must display heading: "Important Reminder – Save Your Confirmation"'
    );
    assert.match(
      confirmationSource,
      /Please take a screenshot of this Booking Confirmation page and keep it safely for future reference\./i,
      'Must display exact screenshot reminder text'
    );
    assert.match(
      confirmationSource,
      /Camera/,
      'Must render Camera icon in screenshot reminder'
    );

    // Dashboard button
    assert.match(
      confirmationSource,
      /Go to My Interview Dashboard/,
      'Must render "Go to My Interview Dashboard" button'
    );
    assert.match(
      confirmationSource,
      /navigate\('\/candidate\/interviews'/,
      'Must navigate to /candidate/interviews'
    );

    // Verify auto-redirect countdown is completely disabled
    assert.doesNotMatch(
      confirmationSource,
      /You will be redirected to your Interview Dashboard in/,
      'Auto-redirect countdown message must be disabled/removed'
    );
    assert.doesNotMatch(
      confirmationSource,
      /countdown/,
      'Countdown state and timer must be removed'
    );

    // Verify complete removal of PDF, calendar download, and view applications button
    assert.doesNotMatch(
      confirmationSource,
      /Download Interview Confirmation \(PDF\)/,
      'Must NOT contain Download Interview Confirmation (PDF) button'
    );
    assert.doesNotMatch(
      confirmationSource,
      /Add to Calendar \(\.ics\)/,
      'Must NOT contain Add to Calendar (.ics) button'
    );
    assert.doesNotMatch(
      confirmationSource,
      /View My Applications/,
      'Must NOT contain redundant View My Applications button'
    );
  });

  // ── 5. Route & Navigation Redirection ──────────────────────────────────────
  await t.test('5. Dedicated route registered and booking sources redirect to confirmation page', () => {
    assert.match(
      routesSource,
      /\/careers\/interview\/confirmation\/:bookingId/,
      'CareerRoutes must register /careers/interview/confirmation/:bookingId'
    );
    assert.match(
      routesSource,
      /InterviewBookingConfirmationPage/,
      'CareerRoutes must mount InterviewBookingConfirmationPage'
    );

    // Step4Confirmation redirects on success
    assert.match(
      step4Source,
      /navigate\(`\/careers\/interview\/confirmation\/\$\{data\.id\}`/,
      'Step4Confirmation must redirect to /careers/interview/confirmation/:bookingId'
    );

    // Candidate Dashboard InterviewSchedule redirects on success
    assert.match(
      scheduleSource,
      /navigate\(`\/careers\/interview\/confirmation\/\$\{data\.id\}`/,
      'InterviewSchedule must redirect to /careers/interview/confirmation/:bookingId'
    );
  });

  // ── 6. Backend API & Security Verification ─────────────────────────────────
  await t.test('6. getInterviewBookingById exists in api.ts with relations and security checks', () => {
    assert.match(
      apiSource,
      /export async function getInterviewBookingById\(bookingId: string\)/,
      'api.ts must export getInterviewBookingById'
    );
    assert.match(
      apiSource,
      /rms_interview_bookings/,
      'Must query rms_interview_bookings'
    );
    assert.match(
      apiSource,
      /slot:rms_interview_slots/,
      'Must join slot relations'
    );
    assert.match(
      apiSource,
      /application:rms_applications/,
      'Must join application relations'
    );

    // Ownership check in confirmation page
    assert.match(
      confirmationSource,
      /bookingRecord\.application\.candidate_id !== profile\.id/,
      'Confirmation page must enforce candidate ownership security check'
    );
  });
});
