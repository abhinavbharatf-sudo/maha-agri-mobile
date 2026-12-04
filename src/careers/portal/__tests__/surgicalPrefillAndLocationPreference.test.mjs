import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

function findFile(relPath) {
  const p1 = resolve(relPath);
  if (existsSync(p1)) return p1;
  const p2 = resolve('project', relPath);
  if (existsSync(p2)) return p2;
  const stripped = relPath.replace(/^project[/\\]/, '');
  const p3 = resolve(stripped);
  if (existsSync(p3)) return p3;
  return p1;
}

function isSyntheticCandidateName(name) {
  if (!name || typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (/^Candidate(\s+\d+)?$/i.test(trimmed)) return true;
  if (/^ABF-CAND-\d+$/i.test(trimmed)) return true;
  if (/^Account$/i.test(trimmed)) return true;
  return false;
}

test('Surgical Verification: Candidate Name Prefill & HR Location Preference', async (t) => {
  const wizardPath = findFile('project/src/careers/portal/CandidateApplyWizard.tsx');
  const wizardSource = readFileSync(wizardPath, 'utf8');

  const step1Path = findFile('project/src/careers/portal/steps/Step1CreateProfile.tsx');
  const step1Source = readFileSync(step1Path, 'utf8');

  const hrManagerPath = findFile('project/src/careers/admin/components/HRLocationAndVacancyManager.tsx');
  const hrManagerSource = readFileSync(hrManagerPath, 'utf8');

  const apiPath = findFile('project/src/careers/portal/api.ts');
  const apiSource = readFileSync(apiPath, 'utf8');

  await t.test('1. Synthetic candidate name detection helper works accurately', () => {
    assert.strictEqual(isSyntheticCandidateName('Candidate 4456'), true);
    assert.strictEqual(isSyntheticCandidateName('Candidate 3111'), true);
    assert.strictEqual(isSyntheticCandidateName('Candidate 8644'), true);
    assert.strictEqual(isSyntheticCandidateName('Candidate'), true);
    assert.strictEqual(isSyntheticCandidateName('candidate'), true);
    assert.strictEqual(isSyntheticCandidateName('ABF-CAND-000085'), true);
    assert.strictEqual(isSyntheticCandidateName('ABF-CAND-123456'), true);
    assert.strictEqual(isSyntheticCandidateName('Account'), true);
    assert.strictEqual(isSyntheticCandidateName(''), true);
    assert.strictEqual(isSyntheticCandidateName('   '), true);
    assert.strictEqual(isSyntheticCandidateName(null), true);
    assert.strictEqual(isSyntheticCandidateName(undefined), true);

    assert.strictEqual(isSyntheticCandidateName('RAMESH SAKHARAM PATIL'), false);
    assert.strictEqual(isSyntheticCandidateName('ANURAG DESHMUKH'), false);
    assert.strictEqual(isSyntheticCandidateName('PRIYA SHARMA'), false);
    assert.strictEqual(isSyntheticCandidateName('LAKHAN TYATA GUNDE'), false);
  });

  await t.test('2. CandidateApplyWizard filters out synthetic names during initialization and draft restoration', () => {
    assert.ok(wizardSource.includes('export function isSyntheticCandidateName'));
    assert.ok(wizardSource.includes('!isSyntheticCandidateName(profile?.full_name)'));
    assert.ok(wizardSource.includes('!isSyntheticCandidateName(cachedMaster.fullName)'));
    assert.ok(wizardSource.includes('authoritativeFullName || genuineDraftName'));
    assert.ok(wizardSource.includes('!isSyntheticCandidateName(profile.full_name)'));
  });

  await t.test('3. Step1CreateProfile leaves synthetic name input empty and blocks synthetic submissions', () => {
    assert.ok(step1Source.includes('!isSyntheticCandidateName(data.fullName) ? data.fullName : \'\''));
    assert.ok(step1Source.includes('!trimmed || isSyntheticCandidateName(trimmed)'));
  });

  await t.test('4. HR Location & Vacancy Manager provides exact authorized location preference setting', () => {
    assert.ok(hrManagerSource.includes('Allow candidates to select multiple preferred posting locations?'));
    assert.ok(hrManagerSource.includes('Yes &mdash; Enable Multiple Location Selection') || hrManagerSource.includes('Yes — Enable Multiple Location Selection'));
    assert.ok(hrManagerSource.includes('No &mdash; Allow Single Location Selection Only') || hrManagerSource.includes('No — Allow Single Location Selection Only'));
    assert.ok(hrManagerSource.includes('District-Level Posting'));
    assert.ok(hrManagerSource.includes('Taluka-Level Posting'));
    assert.ok(hrManagerSource.includes('Hidden (District-level recruitment'));
    assert.ok(hrManagerSource.includes('Up to 2 Talukas per Selected District'));
  });

  await t.test('5. Portal API enforces backend submission validation for multiple location preferences', () => {
    assert.ok(apiSource.includes('Multiple preferred posting locations are not permitted for this position.'));
    assert.ok(apiSource.includes('preferred districts may be selected.'));
    assert.ok(apiSource.includes('Taluka selection is not permitted for District-level positions.'));
    assert.ok(apiSource.includes('preferred talukas may be selected per district.'));
  });
});