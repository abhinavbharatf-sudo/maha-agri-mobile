#!/usr/bin/env node
/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — End-to-End Acceptance Demonstration
 * Executes a complete, non-destructive development task through the autonomous orchestrator,
 * demonstrating requirements analysis, human approval gate, git checkpoints, verification, and code review.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orchestrator } from './orchestrator.js';
import { taskStore } from './task-store.js';
import { gitManager } from './git-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC ORCHESTRATOR — END-TO-END ACCEPTANCE DEMO');
console.log('===============================================================');

async function runDemonstration() {
  const taskId = 'TASK-DEMO-20261117-001';
  const taskTitle = 'RMS Diagnostics Health Marker Integration';
  const taskPrompt = 'Analyze RMS interview management lifecycle and integrate non-destructive diagnostics version constant. Note: Verify strict staging boundary and confirm production environment remains quarantined.';

  console.log(`\n>>> [STEP 1] Submitting Task: "${taskTitle}"...`);
  const initialTask = orchestrator.submitTask(taskTitle, taskPrompt, { customId: taskId });
  console.log(`✔ Task Created: ${initialTask.id} (State: ${initialTask.state})`);

  // Target file for test-only, non-destructive change
  const targetFile = 'orchestrator/__tests__/sdlc-diagnostic-marker.ts';
  const targetAbs = path.resolve(PROJECT_ROOT, targetFile);
  if (fs.existsSync(targetAbs)) throw new Error(`Demo target already exists; refusing to overwrite: ${targetFile}`);
  const checkpoint = gitManager.createCheckpoint(taskId);
  gitManager.captureFiles(checkpoint, [targetFile]);

  const implementationPayload = {
    files: [
      {
        filePath: targetFile,
        action: 'create',
        content: 'export const SDLC_ORCHESTRATOR_DIAGNOSTIC_VERSION = "1.0.0-verified";\n',
      },
    ],
  };

  console.log('\n>>> [STEP 2] Running Initial Analysis & Approval Gate Evaluation...');
  let currentTask = await orchestrator.runTask(taskId, implementationPayload);

  if (currentTask.state === 'AWAITING_APPROVAL') {
    console.log(`\n🛡 [Human Approval Gate Triggered]`);
    console.log(`Reason: ${currentTask.approvalReason}`);
    console.log(`Simulating Authorized Lead Operator Approval...`);
    currentTask = await orchestrator.approveTask(taskId, 'Authorized Lead Operator');
  }

  console.log('\n===============================================================');
  console.log(`   EXECUTION RESULT: ${currentTask.state}`);
  console.log('===============================================================');

  if (currentTask.state !== 'COMPLETED') {
    throw new Error(`Demonstration failed with state ${currentTask.state}: ${currentTask.error}`);
  }
  gitManager.recordTaskWrites(checkpoint, implementationPayload.files);

  // Inspect generated artifacts
  const taskDir = taskStore.getTaskDir(taskId);
  console.log('\n>>> [STEP 3] Verifying Generated Task Artifacts:');
  const artifacts = fs.readdirSync(taskDir);
  for (const art of artifacts) {
    const stats = fs.statSync(path.join(taskDir, art));
    console.log(`    - ${art.padEnd(20)} (${(stats.size / 1024).toFixed(1)} KB)`);
  }

  console.log('\n>>> [STEP 4] Reviewing Report Summary:');
  const reportPath = path.join(taskDir, 'report.md');
  if (fs.existsSync(reportPath)) {
    console.log(fs.readFileSync(reportPath, 'utf-8'));
  }

  console.log('\n>>> [STEP 5] Demonstrating Safe Cleanup / Rollback...');
  const rollback = gitManager.rollback(checkpoint);
  if (!rollback.success || !rollback.verified) throw new Error(`${rollback.status}: ${rollback.message}`);
  gitManager.releaseCheckpoint(checkpoint);
  console.log('✔ Disposable demo target restored and byte-verified.');

  console.log('\n===============================================================');
  console.log('   ACCEPTANCE DEMONSTRATION 100% COMPLETE AND VERIFIED');
  console.log('===============================================================\n');
}

runDemonstration().catch(err => {
  console.error('\n✖ Demonstration Error:', err);
  process.exit(1);
});
