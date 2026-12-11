import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

test('MAHA-AGRI Careers – Final Application Submission Success Page UI/UX Suite', async (t) => {
  const wizardPath = resolve(process.cwd(), 'project/src/careers/portal/CandidateApplyWizard.tsx');
  const wizardSource = readFileSync(wizardPath, 'utf8');

  const step4Path = resolve(process.cwd(), 'project/src/careers/portal/steps/Step4Confirmation.tsx');
  const step4Source = readFileSync(step4Path, 'utf8');

  const sectionPath = resolve(process.cwd(), 'project/src/careers/components/ConfirmationJourneySection.tsx');
  const sectionSource = readFileSync(sectionPath, 'utf8');

  const cardPath = resolve(process.cwd(), 'project/src/careers/components/ConfirmedInterviewCard.tsx');
  const cardSource = readFileSync(cardPath, 'utf8');

  const appSuccessPath = resolve(process.cwd(), 'project/src/careers/pages/ApplicationSuccess.tsx');
  const appSuccessSource = readFileSync(appSuccessPath, 'utf8');

  // ── 1. Success Confirmation Elements & Privacy ─────────────────────────────
  await t.test('1. Confirmation UI uses exact heading, supporting copy, animated CheckCircle2, and zero internal HR terms', () => {
    assert.match(
      sectionSource,
      /Application Submitted Successfully/,
      'Must contain exact heading: "Application Submitted Successfully"'
    );
    assert.match(
      sectionSource,
      /Your application has been successfully received by Abhinav Bharat Foundation\./,
      'Must contain exact supporting text'
    );
    assert.match(
      sectionSource,
      /<CheckCircle2\s+className="w-9 h-9 text-emerald-600"/,
      'Must display green check-circle icon with entrance animation'
    );
    assert.match(
      sectionSource,
      /useReducedMotion/,
      'Must respect reduced-motion accessibility preference'
    );

    for (const src of [sectionSource, step4Source, appSuccessSource]) {
      assert.doesNotMatch(src, /HR Application Screening/, 'Must not expose internal "HR Application Screening" text');
      assert.doesNotMatch(src, /Awaiting HR Screening/, 'Must not expose internal "Awaiting HR Screening" text');
      assert.doesNotMatch(src, /\bHR Review\b/i, 'Must not expose internal "HR Review" text');
      assert.doesNotMatch(src, /screening_remarks/, 'Must never reference internal screening_remarks');
    }
  });

  // ── 2. Application Reference Card + Copy Action ────────────────────────────
  await t.test('2. Dark navy reference card displays Application Number with Copy action, Job Title, Project Name, and Timestamp', () => {
    assert.match(sectionSource, /bg-\[#102a43\]/, 'Reference card must use dark navy background (#102a43)');
    assert.match(sectionSource, /Official Application Number/, 'Must label "Official Application Number"');
    assert.match(sectionSource, /font-mono font-extrabold tracking-wider/, 'Application number must be prominent monospace bold');
    assert.match(sectionSource, /Copy Application Number/, 'Must include working Copy Application Number button');
    assert.match(sectionSource, /navigator\.clipboard/, 'Copy button must copy via clipboard API');

    assert.match(sectionSource, /Job Title/, 'Must display Job Title field');
    assert.match(sectionSource, /Submission Date &amp; Time/, 'Must display Submission Date & Time');
    assert.match(sectionSource, /\{projectName && \(/, 'Project Name must render conditionally when projectName is present');
    assert.match(step4Source, /'en-IN'/, 'Must format timestamp in Indian locale (en-IN)');

    // Redundant legacy cards MUST NOT exist
    for (const src of [step4Source, sectionSource]) {
      assert.doesNotMatch(src, /Applicant Profile/i, 'Redundant Applicant Profile card must not exist');
      assert.doesNotMatch(src, /Educational Qualifications/i, 'Redundant Educational Qualifications must not exist');
      assert.doesNotMatch(src, /Preferred Posting Locations/i, 'Redundant Preferred Posting Locations must not exist');
      assert.doesNotMatch(src, /What Happens Next/i, 'Legacy NEXT STEP / What Happens Next card must not exist');
      assert.doesNotMatch(src, /Print \/ Save Acknowledgement/i, 'Redundant Print/Save button must not exist');
    }
  });

  // ── 3. Zero Wizard UI in Confirmation Step ─────────────────────────────────
  await t.test('3. CandidateApplyWizard bypasses all wizard chrome when state.currentStep === "confirmation"', () => {
    assert.match(
      wizardSource,
      /if\s*\(\s*state\.currentStep\s*===\s*'confirmation'\s*\)\s*\{[\s\S]*?return\s*\([\s\S]*?<Step4Confirmation/,
      'Wizard must immediately return clean Step4Confirmation view when currentStep === "confirmation"'
    );
    assert.match(wizardSource, /projectName=\{projectName\}/, 'Wizard must forward parsed projectName to Step4Confirmation');

    const stepperMatches = wizardSource.match(/state\.currentStep === 'confirmation' \? \(/g);
    assert.equal(stepperMatches, null, 'Confirmation step must not be rendered within standard stepper container');
  });

  // ── 4. Vertical Stepper & Scenario A (Fee > 0 and Unpaid) ──────────────────
  await t.test('4. Vertical Selection Journey renders dynamic steps and Scenario A payment gate with Cashfree checkout', () => {
    const cashfreeHelperSource = readFileSync(
      new URL('../../lib/cashfreeCheckout.ts', import.meta.url),
      'utf8'
    );
    assert.match(sectionSource, /Your Selection Journey/, 'Must render "Your Selection Journey" heading');
    assert.match(
      sectionSource,
      /Track the progress of your application through the recruitment process\./,
      'Must render exact Selection Journey supporting text'
    );
    assert.match(step4Source, /buildCandidateConfirmationJourney/, 'Step4Confirmation must derive stepper from backend state');
    assert.match(sectionSource, /Application Processing Fee/, 'Must show Application Processing Fee label when unpaid');
    assert.match(sectionSource, /Payment Pending/, 'Must show Payment Pending badge');
    assert.match(sectionSource, /Proceed to Payment/, 'Must render Proceed to Payment primary action');
    assert.match(sectionSource, /bg-\[#16a34a\]/, 'Primary action CTA must use government emerald green (#16a34a)');
    assert.match(step4Source, /\/api\/v1\/integration\/rms\/payment\/orders/, 'Must call backend order endpoint');
    assert.match(step4Source, /executeRmsOrderCheckout/, 'Must delegate checkout & verification to shared Cashfree helper');
    assert.match(cashfreeHelperSource, /\/api\/v1\/integration\/rms\/payment\/verify/, 'Must call backend verification endpoint');
  });

  // ── 5. Slot Booking CTA & Confirmed Interview Replacement ──────────────────
  await t.test('5. Eligible candidates see "Book Your Interview Slot" CTA and booked candidates see Confirmed Interview Card', () => {
    assert.match(sectionSource, /Book Your Interview Slot/, 'Must render "Book Your Interview Slot" CTA');
    assert.match(step4Source, /listAvailableSlots\(job\.id\)/, 'Must fetch available slots via listAvailableSlots');
    assert.match(step4Source, /bookApplicationToSlot\(applicationId,\s*selectedSlotId\)/, 'Must book slot via bookApplicationToSlot');
    assert.match(cardSource, /Interview Slot Confirmed/, 'ConfirmedInterviewCard must render Interview Slot Confirmed view');
  });

  // ── 6. Navigation Actions ──────────────────────────────────────────────────
  await t.test('6. Primary and secondary navigation actions route cleanly to Candidate Dashboard and My Applications', () => {
    assert.match(step4Source, /navigate\('\/candidate\/dashboard'\)/, 'Must navigate to /candidate/dashboard');
    assert.match(appSuccessSource, /navigate\('\/candidate\/dashboard'\)/, 'ApplicationSuccess must navigate to /candidate/dashboard');
    assert.match(sectionSource, /Go to Candidate Dashboard/, 'Must display "Go to Candidate Dashboard" action');
    assert.match(step4Source, /navigate\('\/candidate\/applications'\)/, 'Must navigate to /candidate/applications');
    assert.match(appSuccessSource, /navigate\('\/candidate\/applications'\)/, 'ApplicationSuccess must navigate to /candidate/applications');
    assert.match(sectionSource, /View My Applications/, 'Must display "View My Applications" action');
  });
});
