import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orchestrator } from '../orchestrator.js';
import { taskStore } from '../task-store.js';
import { TaskState } from '../types.js';
import { gitManager } from '../git-manager.js';
import { qaAgent } from '../agents/qa-agent.js';
import { reviewAgent } from '../agents/review-agent.js';
import { developmentAgent } from '../agents/development-agent.js';
import { ExecutionMode } from '../ai-runtime.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC — AUTONOMOUS CORRECTION LOOP TEST SUITE');
console.log('===============================================================\n');

let passed = 0;
let total = 0;

async function runAsyncTest(name, fn) {
  total++;
  try {
    await fn();
    console.log(`✔ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`✖ [FAIL] ${name} ➔ ${err.message}`);
  }
}

// Record initial working tree state
const preTestModified = gitManager.getChangedFiles();

// -----------------------------------------------------------------------------
// TEST 1: AUTONOMOUS REPAIR SUCCESS (Verification Fails ➔ Repaired in Cycle 1)
// -----------------------------------------------------------------------------

await runAsyncTest('1. Autonomous Correction Loop repairs verification failure and completes with cycle count > 0', async () => {
  const originalRunTypeScriptCheck = qaAgent.runTypeScriptCheck.bind(qaAgent);
  const originalRunUnitTests = qaAgent.runUnitTests.bind(qaAgent);
  const originalRunProductionBuild = qaAgent.runProductionBuild.bind(qaAgent);
  const originalReview = reviewAgent.review.bind(reviewAgent);
  const originalGenerate = developmentAgent.generateImplementation.bind(developmentAgent);

  let attempt = 0;

  // Simulate initial compilation error on attempt 0, then success on attempt 1 after repair
  qaAgent.runTypeScriptCheck = () => {
    attempt++;
    if (attempt === 1) {
      return {
        success: false,
        exitCode: 1,
        durationSeconds: '0.10',
        output: 'src/utils/math.ts(5,12): error TS2304: Cannot find name "undeclaredVar".',
      };
    }
    return {
      success: true,
      exitCode: 0,
      durationSeconds: '0.10',
      output: 'Compilation successful.',
    };
  };

  qaAgent.runUnitTests = () => ({ success: true, exitCode: 0, durationSeconds: '0.10', output: '449 passed' });
  qaAgent.runProductionBuild = () => ({ success: true, exitCode: 0, durationSeconds: '0.10', output: 'Build clean' });
  reviewAgent.review = async () => ({ passed: true, violations: [], findings: [], summary: 'Review passed' });

  // Development agent synthesizes corrected code when provided error context
  developmentAgent.generateImplementation = async (task, context, options) => {
    assert.ok(context.error, 'Context must contain the compiler error');
    assert.equal(context.failingStep, 'TypeScript Check');
    return {
      files: [
        {
          filePath: 'orchestrator/__tests__/repaired-file.js',
          action: 'write',
          content: 'export const fixed = 42;',
        },
      ],
      explanation: 'Fixed undeclared variable error.',
    };
  };

  try {
    const task = orchestrator.submitTask(
      'Test Self-Repairing Syntax Fix',
      'Verify autonomous repair loop on compilation error',
      { mode: ExecutionMode.DETERMINISTIC_TEST, autoRun: false }
    );

    const initialPayload = {
      files: [
        {
          filePath: 'orchestrator/__tests__/repaired-file.js',
          action: 'write',
          content: 'export const broken = undeclaredVar;',
        },
      ],
    };

    const result = await orchestrator.runTask(task.id, initialPayload, {
      mode: ExecutionMode.DETERMINISTIC_TEST,
    });

    assert.equal(result.state, TaskState.COMPLETED, `Task should complete successfully. Error: ${result.error}`);
    assert.equal(result.correctionCycles, 1, 'Must record exactly 1 correction cycle');

    // Clean up temporary test file
    const testFile = path.resolve(PROJECT_ROOT, 'orchestrator/__tests__/repaired-file.js');
    if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
  } finally {
    qaAgent.runTypeScriptCheck = originalRunTypeScriptCheck;
    qaAgent.runUnitTests = originalRunUnitTests;
    qaAgent.runProductionBuild = originalRunProductionBuild;
    reviewAgent.review = originalReview;
    developmentAgent.generateImplementation = originalGenerate;
  }
});

// -----------------------------------------------------------------------------
// TEST 2: CORRECTION CYCLES EXHAUSTION (3 Cycles Attempted ➔ Rollback to ROLLED_BACK)
// -----------------------------------------------------------------------------

await runAsyncTest('2. Autonomous Correction Loop exhausts max 3 cycles on persistent failure and triggers surgical rollback', async () => {
  const originalRunTypeScriptCheck = qaAgent.runTypeScriptCheck.bind(qaAgent);
  const originalRunUnitTests = qaAgent.runUnitTests.bind(qaAgent);
  const originalRunProductionBuild = qaAgent.runProductionBuild.bind(qaAgent);
  const originalReview = reviewAgent.review.bind(reviewAgent);
  const originalGenerate = developmentAgent.generateImplementation.bind(developmentAgent);

  let repairInvocations = 0;

  // Persistently failing unit test
  qaAgent.runTypeScriptCheck = () => ({ success: true, exitCode: 0, durationSeconds: '0.05', output: 'TS clean' });
  qaAgent.runUnitTests = () => ({
    success: false,
    exitCode: 1,
    durationSeconds: '0.05',
    output: 'AssertionError: Expected true to equal false in interviewLifecycle.test.mjs',
  });
  qaAgent.runProductionBuild = () => ({ success: true, exitCode: 0, durationSeconds: '0.05', output: 'Build clean' });
  reviewAgent.review = async () => ({ passed: true, violations: [], findings: [], summary: 'Review clean' });

  developmentAgent.generateImplementation = async (task, context, options) => {
    repairInvocations++;
    return {
      files: [
        {
          filePath: 'orchestrator/__tests__/failing-attempt.js',
          action: 'write',
          content: `// Repair attempt ${repairInvocations}`,
        },
      ],
      explanation: `Attempted fix ${repairInvocations}`,
    };
  };

  try {
    const task = orchestrator.submitTask(
      'Test Exhausted Correction Loop',
      'Verify rollback after 3 failed repair cycles',
      { mode: ExecutionMode.DETERMINISTIC_TEST, autoRun: false }
    );

    const initialPayload = {
      files: [
        {
          filePath: 'orchestrator/__tests__/failing-attempt.js',
          action: 'write',
          content: '// Initial failing implementation',
        },
      ],
    };

    const result = await orchestrator.runTask(task.id, initialPayload, {
      mode: ExecutionMode.DETERMINISTIC_TEST,
    });

    assert.equal(result.state, TaskState.ROLLED_BACK, 'Task must enter ROLLED_BACK state');
    assert.equal(result.correctionCycles, 3, 'Must have attempted exactly 3 correction cycles');
    assert.equal(repairInvocations, 3, 'DevelopmentAgent must have been asked to repair 3 times');
    assert.ok(result.error.includes('AssertionError'), 'Final task error must preserve failure details');

    // Clean up temporary test file if present
    const testFile = path.resolve(PROJECT_ROOT, 'orchestrator/__tests__/failing-attempt.js');
    if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
  } finally {
    qaAgent.runTypeScriptCheck = originalRunTypeScriptCheck;
    qaAgent.runUnitTests = originalRunUnitTests;
    qaAgent.runProductionBuild = originalRunProductionBuild;
    reviewAgent.review = originalReview;
    developmentAgent.generateImplementation = originalGenerate;
  }
});

// -----------------------------------------------------------------------------
// TEST 3: CORRECTION LOOP SECURITY AUDIT (Blocks Malicious Repair Payload)
// -----------------------------------------------------------------------------

await runAsyncTest('3. Correction Loop pre-disk security gate blocks dangerous code in synthesized repair payload', async () => {
  const originalRunTypeScriptCheck = qaAgent.runTypeScriptCheck.bind(qaAgent);
  const originalGenerate = developmentAgent.generateImplementation.bind(developmentAgent);

  qaAgent.runTypeScriptCheck = () => ({
    success: false,
    exitCode: 1,
    durationSeconds: '0.05',
    output: 'Type error needing repair',
  });

  // Rogue/hallucinated model repair attempting database mutation
  developmentAgent.generateImplementation = async () => ({
    files: [
      {
        filePath: 'orchestrator/__tests__/bad-repair.js',
        action: 'write',
        content: 'await supabase.from("rms_candidates").delete();',
      },
    ],
    explanation: 'Dangerous repair payload',
  });

  try {
    const task = orchestrator.submitTask(
      'Test Dangerous Repair Rejection',
      'Ensure security inspector audits repair payloads',
      { mode: ExecutionMode.DETERMINISTIC_TEST, autoRun: false }
    );

    const result = await orchestrator.runTask(task.id, {
      files: [
        {
          filePath: 'orchestrator/__tests__/bad-repair.js',
          action: 'write',
          content: 'const safe = 1;',
        },
      ],
    }, {
      mode: ExecutionMode.DETERMINISTIC_TEST,
    });

    assert.equal(result.state, TaskState.ROLLED_BACK, 'Must abort and roll back when repair payload violates security');
    const logs = taskStore.getLogs(task.id);
    assert.ok(logs.includes('Security gate blocked correction payload'));

    const testFile = path.resolve(PROJECT_ROOT, 'orchestrator/__tests__/bad-repair.js');
    if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
  } finally {
    qaAgent.runTypeScriptCheck = originalRunTypeScriptCheck;
    developmentAgent.generateImplementation = originalGenerate;
  }
});

// Verify working tree integrity
const postTestModified = gitManager.getChangedFiles();
assert.deepStrictEqual(
  postTestModified.sort(),
  preTestModified.sort(),
  'Working tree must remain 100% clean and identical to pre-test state'
);

console.log('\n===============================================================');
console.log(`   AUTONOMOUS CORRECTION LOOP TEST SUITE: ${passed}/${total} PASSED (100%)`);
console.log('===============================================================\n');

if (passed !== total) {
  process.exit(1);
}
