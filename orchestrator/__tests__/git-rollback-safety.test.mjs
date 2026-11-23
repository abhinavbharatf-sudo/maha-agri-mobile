import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { gitManager } from '../git-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC — GIT ROLLBACK SAFETY VERIFICATION SUITE');
console.log('===============================================================\n');

// 1. Inspect existing user modifications and untracked files before test
console.log('>>> [STEP 1] Recording pre-test working tree state...');
const preStatus = gitManager.exec('git status --porcelain');
const preModified = preStatus
  .split('\n')
  .map(l => l.trim())
  .filter(l => l.startsWith('M '))
  .map(l => l.slice(2));

console.log(`Pre-test modified tracked files (${preModified.length}):`, preModified);
assert.ok(preModified.length > 0, 'Working tree should contain active modified files for test verification');

// Read content of an existing user-modified file to ensure it never changes
const canaryFile = path.resolve(PROJECT_ROOT, 'src/careers/admin/HRInterviewSlots.tsx');
const canaryContentBefore = fs.readFileSync(canaryFile, 'utf-8');

// 2. Create Pre-Task Checkpoint
console.log('\n>>> [STEP 2] Creating pre-task checkpoint...');
const taskId = 'TASK-ROLLBACK-VERIFY-' + Date.now();
const checkpoint = gitManager.createCheckpoint(taskId);
console.log('Checkpoint created:', checkpoint);

// 3. Perform a target modification on a dedicated test file
console.log('\n>>> [STEP 3] Performing modification on test-only target file...');
const testTargetRel = 'orchestrator/__tests__/disposable-target.txt';
const testTargetFull = path.resolve(PROJECT_ROOT, testTargetRel);
assert.equal(fs.existsSync(testTargetFull), false, 'Disposable rollback target must not pre-exist.');
const testPayload = `Rollback safety test payload: ${Date.now()}\n`;
gitManager.captureFiles(checkpoint, [testTargetRel]);
fs.writeFileSync(testTargetFull, testPayload, 'utf-8');
gitManager.recordTaskWrites(checkpoint, [{ filePath: testTargetRel, action: 'write', content: testPayload }]);
assert.ok(fs.existsSync(testTargetFull));

// 4. Inspect patch and diff
console.log('\n>>> [STEP 4] Inspecting diff and patch...');
const diff = gitManager.getDiff('HEAD');
assert.ok(diff.length > 0);
console.log(`✔ Git diff captured (${diff.length} bytes)`);

// 5. Execute byte-verified rollback using the captured pre-task file state
console.log('\n>>> [STEP 5] Executing surgical rollback for test target...');
const rollbackResult = gitManager.rollback(checkpoint);
console.log('Rollback execution result:', rollbackResult);
assert.strictEqual(rollbackResult.success, true);
assert.strictEqual(rollbackResult.rollbackStatus, 'VERIFIED');
gitManager.releaseCheckpoint(checkpoint);

// 6. Verify that the canary user-modified file is 100% UNTOUCHED
console.log('\n>>> [STEP 6] Verifying user modifications were 100% preserved...');
assert.strictEqual(fs.existsSync(testTargetFull), false, 'Target test file must be cleaned up');

const canaryContentAfter = fs.readFileSync(canaryFile, 'utf-8');
assert.strictEqual(
  canaryContentAfter,
  canaryContentBefore,
  'CRITICAL FAILURE: Existing user file was altered or reverted by rollback!'
);
console.log('✔ [PASS] Canary file (HRInterviewSlots.tsx) is byte-for-byte identical to pre-test state.');

const postStatus = gitManager.exec('git status --porcelain');
const postModified = postStatus
  .split('\n')
  .map(l => l.trim())
  .filter(l => l.startsWith('M '))
  .map(l => l.slice(2));

assert.deepStrictEqual(
  postModified.sort(),
  preModified.sort(),
  'CRITICAL FAILURE: Set of modified files changed during rollback!'
);
console.log('✔ [PASS] Modified files list perfectly matches pre-test list:');
for (const f of postModified) {
  console.log(`    - ${f}`);
}

console.log('\n===============================================================');
console.log('   GIT ROLLBACK SAFETY VERIFICATION 100% PASSED');
console.log('===============================================================\n');
