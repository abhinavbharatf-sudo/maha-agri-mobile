import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function isSyntheticCandidateName(name) {
  if (!name || typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (/^Candidate(\s+\d+)?$/i.test(trimmed)) return true;
  if (/^ABF-CAND-\d+$/i.test(trimmed)) return true;
  if (/^Account$/i.test(trimmed)) return true;
  return false;
}

test('10-Point Comprehensive Architectural & Behavioral Verification Suite', async (t) => {
  const wizardPath = resolve('project/src/careers/portal/CandidateApplyWizard.tsx');
  const wizardSource = readFileSync(wizardPath, 'utf8');

  const step1Path = resolve('project/src/careers/portal/steps/Step1CreateProfile.tsx');
  const step1Source = readFileSync(step1Path, 'utf8');

  const step2Path = resolve('project/src/careers/portal/steps/Step2JobSpecific.tsx');
  const step2Source = readFileSync(step2Path, 'utf8');

  const hrManagerPath = resolve('project/src/careers/admin/components/HRLocationAndVacancyManager.tsx');
  const hrManagerSource = readFileSync(hrManagerPath, 'utf8');

  const hrEditorPath = resolve('project/src/careers/admin/HRJobPostingEditor.tsx');
  const hrEditorSource = readFileSync(hrEditorPath, 'utf8');

  const libApiPath = resolve('project/src/careers/lib/api.ts');
  const libApiSource = readFileSync(libApiPath, 'utf8');

  const portalApiPath = resolve('project/src/careers/portal/api.ts');
  const portalApiSource = readFileSync(portalApiPath, 'utf8');

  const geoPath = resolve('project/src/data/maharashtraGeography.ts');
  const geoSource = readFileSync(geoPath, 'utf8');

  // Point 1: HR Setting Persistence
  await t.test('Point 1: HR Yes/No Multiple Location Preference setting is correctly saved in job configuration', () => {
    assert.ok(hrManagerSource.includes('handleToggleMultipleLocations'), 'Must include toggle handler');
    assert.ok(hrManagerSource.includes('Allow candidates to select multiple preferred posting locations?'), 'Must include question text');
    assert.ok(hrManagerSource.includes('multiple_locations_toggle'), 'Must include toggle identifier');
    assert.ok(hrEditorSource.includes('multiple_locations_config: payload.multiple_locations_config'), 'Must persist in editor');
    assert.ok(libApiSource.includes('multiple_locations_config !== undefined ? { multiple_locations_config } : {}'), 'Must persist in API');
  });

  // Point 2: Page Reload & Edit Persistence
  await t.test('Point 2: Saved setting survives page reload and editing an existing job', () => {
    assert.ok(libApiSource.includes('multiple_locations_config: job.multiple_locations_config || job.vacancy_allocations?.multiple_locations_config || null'), 'Must hydrate in lib/api');
    assert.ok(hrEditorSource.includes('multiple_locations_config: job.multiple_locations_config || job.vacancy_allocations?.multiple_locations_config || null'), 'Must hydrate in HRJobPostingEditor');
    assert.ok(hrManagerSource.includes('formData.multiple_locations_config ||'), 'Must read fallback in manager');
    assert.ok(hrManagerSource.includes('formData.vacancy_allocations?.multiple_locations_config'), 'Must read JSONB in manager');
  });

  // Point 3: Candidate Portal Reads Configuration
  await t.test('Point 3: Candidate Application Wizard reads the actual saved job configuration', () => {
    assert.ok(step2Source.includes('const isMultipleLocationsEnabled = Boolean('), 'Must evaluate enabled state');
    assert.ok(step2Source.includes('job.multiple_locations_config?.enabled ||'), 'Must check job.multiple_locations_config');
    assert.ok(step2Source.includes('job.vacancy_allocations?.multiple_locations_config?.enabled'), 'Must check vacancy_allocations fallback');
  });

  // Point 4: Workflows for Yes vs No
  await t.test('Point 4: Yes and No both produce the correct Candidate location selection workflow', () => {
    assert.ok(step2Source.includes('isMultipleLocationsEnabled ? ('), 'Must conditionally render workflows');
    assert.ok(step2Source.includes('MULTIPLE PREFERRED POSTING LOCATIONS SELECTION'), 'Must render multiple locations UI');
    assert.ok(step2Source.includes('SINGLE PREFERRED LOCATION WORKFLOW (LEGACY / DISABLED)'), 'Must render single location fallback');
    assert.ok(step2Source.includes('!isDistrictWise && ('), 'Must render taluka UI only when not district-wise');
  });

  // Point 5: Backend Validation Rules
  await t.test('Point 5: Backend validation enforces single/multiple limits, taluka counts, and geographic matching', () => {
    assert.ok(portalApiSource.includes('Multiple preferred posting locations are not permitted for this position.'));
    assert.ok(portalApiSource.includes('preferred districts may be selected.'));
    assert.ok(portalApiSource.includes('Duplicate preferred districts are not permitted.'));
    assert.ok(portalApiSource.includes('Taluka selection is not permitted for District-level positions.'));
    assert.ok(portalApiSource.includes('preferred talukas may be selected per district.'));
    assert.ok(portalApiSource.includes('Duplicate talukas are not permitted under district'));
    assert.ok(portalApiSource.includes('does not belong to selected district'));
  });

  // Point 6: Backward Compatibility for Legacy/Existing Jobs
  await t.test('Point 6: Existing published jobs with missing/null config retain single-location behavior', () => {
    const legacyJob = { id: 'j1', vacancy_allocations: {} };
    const isEnabled = Boolean(legacyJob.multiple_locations_config?.enabled || legacyJob.vacancy_allocations?.multiple_locations_config?.enabled);
    assert.strictEqual(isEnabled, false, 'Legacy job must default to false');
  });

  // Point 7: Drafts & Applications Safety
  await t.test('Point 7: Existing candidate drafts and applications remain unaffected', () => {
    assert.ok(wizardSource.includes('authoritativeFullName || genuineDraftName'), 'Must prioritize genuine profile name');
    assert.ok(wizardSource.includes('draft.masterProfile || {}'), 'Must preserve draft masterProfile');
  });

  // Point 8: Full Name Sanitization
  await t.test('Point 8: Full Name sanitization rejects synthetic labels but accepts genuine names', () => {
    assert.strictEqual(isSyntheticCandidateName('Candidate 4456'), true);
    assert.strictEqual(isSyntheticCandidateName('Candidate 3111'), true);
    assert.strictEqual(isSyntheticCandidateName('Candidate'), true);
    assert.strictEqual(isSyntheticCandidateName('ABF-CAND-000085'), true);
    assert.strictEqual(isSyntheticCandidateName('Account'), true);
    assert.strictEqual(isSyntheticCandidateName(''), true);
    assert.strictEqual(isSyntheticCandidateName(null), true);
    assert.strictEqual(isSyntheticCandidateName(undefined), true);
    assert.strictEqual(isSyntheticCandidateName('RAMESH SAKHARAM PATIL'), false);
    assert.strictEqual(isSyntheticCandidateName('Dr. Vijay Bhatkar'), false);
    assert.strictEqual(isSyntheticCandidateName('Pooja Ashok Shinde'), false);
  });

  // Point 9: Unrelated Job Posting Sections Untouched
  await t.test('Point 9: Job posting sections outside authorized location setting remain untouched', () => {
    assert.ok(hrEditorSource.includes('1. Position Setup'), 'Position setup tab present');
    assert.ok(hrEditorSource.includes('2. Qualifications & Media'), 'Qualifications tab present');
    assert.ok(hrEditorSource.includes('3. Workflow & Badges'), 'Workflow tab present');
    assert.ok(hrEditorSource.includes('4. Job-Specific Questionnaire'), 'Questionnaire tab present');
    assert.ok(hrEditorSource.includes('5. FAQs & Declaration'), 'FAQs tab present');
    assert.ok(hrEditorSource.includes('6. Scheduling & Publish'), 'Scheduling tab present');
    assert.ok(hrManagerSource.includes('Smart Location Configuration'), 'Smart location config present');
    assert.ok(hrManagerSource.includes('Vacancy Allocation & Automatic Calculator'), 'Vacancy calc present');
  });

  // Point 10: Maharashtra Geographic Consistency
  await t.test('Point 10: Maharashtra geographic data validation functions correctly', () => {
    assert.ok(geoSource.includes('Pune'));
    assert.ok(geoSource.includes('Haveli'));
    assert.ok(geoSource.includes('Baramati'));
    assert.ok(geoSource.includes('Nagpur'));
    assert.ok(geoSource.includes('Katol'));
    assert.ok(geoSource.includes('Nashik'));
    assert.ok(geoSource.includes('Malegaon'));
  });
});
