import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AIRuntime, ExecutionMode } from '../ai-runtime.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

const runtime = new AIRuntime({ projectRoot: PROJECT_ROOT });

test('ABF-BRIDGE-FIX-008.1: Valid TypeScript path extraction', () => {
  const result = runtime._fallbackRequirements({
    title: 'PILOT-007: Add helper',
    prompt: 'Inspect src/careers/lib/constants.ts and prepare manifest.',
  });
  assert.ok(result.affectedFiles.includes('src/careers/lib/constants.ts'), 'Must extract constants.ts');
  assert.equal(result.executionMode, ExecutionMode.DETERMINISTIC_TEST);
  assert.ok(result.affectedModules.length > 0, 'Must deduce module');
});

test('ABF-BRIDGE-FIX-008.2: Multiple file paths extraction', () => {
  const result = runtime._fallbackRequirements({
    title: 'Multi file task',
    prompt: 'Review `src/careers/lib/constants.ts` and `src/careers/lib/interviewLifecycle.ts` for consistency.',
  });
  assert.ok(result.affectedFiles.includes('src/careers/lib/constants.ts'), 'Must include constants.ts');
  assert.ok(result.affectedFiles.includes('src/careers/lib/interviewLifecycle.ts'), 'Must include interviewLifecycle.ts');
  assert.equal(result.affectedFiles.length, 2);
});

test('ABF-BRIDGE-FIX-008.3: Windows and POSIX path separators normalization', () => {
  const result = runtime._fallbackRequirements({
    title: 'Windows path test',
    prompt: 'Please check src\\careers\\lib\\constants.ts with backslashes.',
  });
  assert.ok(result.affectedFiles.includes('src/careers/lib/constants.ts'), 'Must normalize backslash to forward slash');
  assert.ok(!result.affectedFiles.some(f => f.includes('\\')), 'No backslashes permitted in manifest');
});

test('ABF-BRIDGE-FIX-008.4: Duplicate path elimination', () => {
  const result = runtime._fallbackRequirements({
    title: 'Duplicate test on src/careers/lib/constants.ts',
    prompt: 'Look at src/careers/lib/constants.ts again in prompt.',
  });
  const occurrences = result.affectedFiles.filter(f => f === 'src/careers/lib/constants.ts');
  assert.equal(occurrences.length, 1, 'Must eliminate duplicate paths');
});

test('ABF-BRIDGE-FIX-008.5: Nonexistent file rejection', () => {
  assert.throws(
    () => {
      runtime._fallbackRequirements({
        title: 'Nonexistent probe',
        prompt: 'Look at src/careers/lib/fake_ghost_file_xyz.ts which does not exist on disk.',
      });
    },
    /EMPTY_AFFECTED_FILES_MANIFEST/,
    'Must reject nonexistent file and throw EMPTY_AFFECTED_FILES_MANIFEST'
  );
});

test('ABF-BRIDGE-FIX-008.6: Absolute path rejection', () => {
  assert.throws(
    () => {
      runtime._fallbackRequirements({
        title: 'Absolute path probe',
        prompt: 'Check C:\\Windows\\System32\\cmd.exe or /etc/passwd or /src/careers/lib/constants.ts',
      });
    },
    /EMPTY_AFFECTED_FILES_MANIFEST/,
    'Must reject absolute paths and throw EMPTY_AFFECTED_FILES_MANIFEST'
  );
});

test('ABF-BRIDGE-FIX-008.7: ../ traversal rejection', () => {
  assert.throws(
    () => {
      runtime._fallbackRequirements({
        title: 'Path traversal probe',
        prompt: 'Attempting src/careers/../../package.json traversal attack.',
      });
    },
    /EMPTY_AFFECTED_FILES_MANIFEST/,
    'Must reject traversal sequences with ..'
  );
});

test('ABF-BRIDGE-FIX-008.8: Outside-workspace path rejection', () => {
  assert.throws(
    () => {
      runtime._fallbackRequirements({
        title: 'Outside workspace probe',
        prompt: 'Examine ../outside-workspace/secret.ts file.',
      });
    },
    /EMPTY_AFFECTED_FILES_MANIFEST/,
    'Must reject outside-workspace paths'
  );
});

test('ABF-BRIDGE-FIX-008.9: Empty manifest behavior fails closed', () => {
  assert.throws(
    () => {
      runtime._fallbackRequirements({
        title: 'Generic task with no files or keywords',
        prompt: 'Do something completely abstract with zero file mentions.',
      });
    },
    /EMPTY_AFFECTED_FILES_MANIFEST/,
    'Must fail closed when manifest is empty'
  );
});

test('ABF-BRIDGE-FIX-008.10: Existing keyword fallback regression preserved', () => {
  const result = runtime._fallbackRequirements({
    title: 'Audit recruitment management system interview slot booking',
    prompt: 'Check interview schedule lifecycle and verify integrity.',
  });
  assert.ok(result.affectedModules.includes('Recruitment Management System (RMS) - Interview Management'));
  assert.ok(result.affectedFiles.includes('src/careers/admin/HRInterviewSlots.tsx'));
  assert.ok(result.affectedFiles.includes('src/careers/lib/interviewLifecycle.ts'));
});
