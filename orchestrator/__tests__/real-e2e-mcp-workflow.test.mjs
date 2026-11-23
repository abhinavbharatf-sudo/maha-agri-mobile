import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { gitManager } from '../git-manager.js';
import { orchestrator } from '../orchestrator.js';
import { taskStore } from '../task-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const SERVER_PATH = path.resolve(__dirname, '../mcp-server.js');

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC — REAL END-TO-END MCP DEVELOPMENT WORKFLOW');
console.log('===============================================================\n');

async function runRealWorkflow() {
  // Pre-test working tree snapshot
  const initialModifiedFiles = gitManager.getChangedFiles();
  console.log(`Pre-test modified tracked files (${initialModifiedFiles.length}):`, initialModifiedFiles);

  // 1. Spawn MCP Server over STDIO
  console.log('\n>>> [STEP 1] Starting MCP Server over STDIO...');
  const server = spawn('node', [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
  });

  server.stdout.setEncoding('utf-8');
  let buffer = '';
  let pendingResolvers = [];

  server.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (pendingResolvers.length > 0) {
          const resolver = pendingResolvers.shift();
          resolver(parsed);
        }
      } catch (err) {
        console.error('[Client] Failed to parse message:', trimmed);
      }
    }
  });

  function sendRpc(msg) {
    return new Promise(resolve => {
      pendingResolvers.push(resolve);
      server.stdin.write(JSON.stringify(msg) + '\n');
    });
  }

  // Handshake
  console.log('>>> [STEP 2] Initializing MCP protocol handshake...');
  const initRes = await sendRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'real-e2e-client', version: '1.0.0' },
    },
  });
  assert.strictEqual(initRes.result.protocolVersion, '2024-11-05');
  console.log('✔ Handshake successful.');

  // Verify live task rejection when provider is unavailable
  console.log('\n>>> [STEP 3] Verifying live task halts on unavailable AI provider...');
  const liveSubmitRes = await sendRpc({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'submit_development_task',
      arguments: {
        title: 'Live Task Without Key',
        prompt: 'Attempt real code modifications without API key',
        autoRun: false,
      },
    },
  });
  const liveTaskPayload = JSON.parse(liveSubmitRes.result.content[0].text);
  const liveExecutedTask = await orchestrator.runTask(liveTaskPayload.taskId);
  assert.strictEqual(liveExecutedTask.state, 'BLOCKED');
  assert.ok(liveExecutedTask.error.includes('AI_PROVIDER_UNAVAILABLE'));
  console.log('✔ Live task correctly blocked with AI_PROVIDER_UNAVAILABLE (no silent mock fallback).');

  // Submit Deterministic Test Task via MCP protocol
  console.log('\n>>> [STEP 4] Submitting deterministic development task via MCP tool...');
  const taskTitle = 'Orchestrator Test Math Normalization Utility';
  const taskPrompt = 'Implement a pure test normalization helper inside orchestrator/__tests__/sample-utility.js. Must be self-contained and isolated from application source.';

  const submitRes = await sendRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'submit_development_task',
      arguments: {
        title: taskTitle,
        prompt: taskPrompt,
        autoRun: false,
        mode: 'DETERMINISTIC_TEST',
      },
    },
  });

  const submitPayload = JSON.parse(submitRes.result.content[0].text);
  const taskId = submitPayload.taskId;
  assert.ok(taskId, 'Task ID must be returned by MCP server');
  assert.strictEqual(submitPayload.state, 'QUEUED');
  console.log(`✔ Task submitted via MCP: ${taskId} (State: ${submitPayload.state})`);

  // Define test target file in orchestrator/__tests__/
  const testFileRel = 'orchestrator/__tests__/sample-utility.js';
  const testFileAbs = path.resolve(PROJECT_ROOT, testFileRel);
  assert.strictEqual(fs.existsSync(testFileAbs), false, 'Test target must be absent before task starts');
  const safetyCheckpoint = gitManager.createCheckpoint(`real-e2e-${Date.now()}`);
  gitManager.captureFiles(safetyCheckpoint, [testFileRel]);
  const sampleCode = `/**
 * Test-only utility component for SDLC autonomous validation.
 */
export function normalizeScore(score, maxScore) {
  if (typeof score !== 'number' || typeof maxScore !== 'number') return 0;
  if (maxScore <= 0) return 0;
  return Math.min(100, Math.max(0, (score / maxScore) * 100));
}
`;

  const implementationPayload = {
    files: [
      {
        filePath: testFileRel,
        action: 'write',
        content: sampleCode,
      },
    ],
  };

  // Run Task through SDLC Autonomous Engine
  console.log('\n>>> [STEP 5] Executing autonomous task run (Analysis ➔ Plan ➔ Implement ➔ QA ➔ Review)...');
  const executedTask = await orchestrator.runTask(taskId, implementationPayload, {
    mode: 'DETERMINISTIC_TEST',
  });
  gitManager.recordTaskWrites(safetyCheckpoint, implementationPayload.files);
  console.log(`Execution returned state: ${executedTask.state}`);
  assert.strictEqual(executedTask.state, 'COMPLETED', `Task should complete successfully. Error: ${executedTask.error}`);
  assert.ok(fs.existsSync(testFileAbs), 'Test target file must be created on disk');
  console.log('✔ Test file successfully created by Development Agent.');

  // Query task status via MCP
  console.log('\n>>> [STEP 6] Querying task status via MCP "get_task_status"...');
  const statusRes = await sendRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'get_task_status',
      arguments: { taskId },
    },
  });
  const statusPayload = JSON.parse(statusRes.result.content[0].text);
  assert.strictEqual(statusPayload.taskId, taskId);
  assert.strictEqual(statusPayload.state, 'COMPLETED');
  console.log(`✔ Status via MCP confirmed: state=${statusPayload.state}`);

  // Query task result via MCP
  console.log('\n>>> [STEP 7] Querying task result via MCP "get_task_result"...');
  const resultRes = await sendRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'get_task_result',
      arguments: { taskId },
    },
  });
  const resultPayload = JSON.parse(resultRes.result.content[0].text);
  assert.strictEqual(resultPayload.taskId, taskId);
  assert.strictEqual(resultPayload.state, 'COMPLETED');
  assert.ok(resultPayload.report.includes('**Execution Status:** COMPLETED'));
  console.log('✔ Result and Report successfully retrieved via MCP tool.');

  // Verify Task Artifacts on Disk
  console.log('\n>>> [STEP 8] Inspecting disk artifacts in task directory...');
  const taskDir = taskStore.getTaskDir(taskId);
  const artifacts = fs.readdirSync(taskDir);
  console.log('Artifacts present:', artifacts);
  assert.ok(artifacts.includes('plan.md'));
  assert.ok(artifacts.includes('report.md'));
  assert.ok(artifacts.includes('review.json'));
  assert.ok(artifacts.includes('diff.patch'));
  assert.ok(artifacts.includes('execution.log'));
  assert.ok(artifacts.includes('task.json'));

  // Clean up test file and demonstrate rollback
  console.log('\n>>> [STEP 9] Executing surgical rollback of test target file...');
  const rollbackRes = gitManager.rollback(safetyCheckpoint);
  assert.strictEqual(rollbackRes.success, true);
  assert.strictEqual(rollbackRes.verified, true);
  assert.strictEqual(fs.existsSync(testFileAbs), false);
  gitManager.releaseCheckpoint(safetyCheckpoint);
  console.log('✔ Test file removed, working tree cleanly restored.');

  // Verify original working tree is 100% UNCHANGED
  console.log('\n>>> [STEP 10] Verifying original working tree integrity...');
  const postModifiedFiles = gitManager.getChangedFiles();
  assert.deepStrictEqual(
    postModifiedFiles.sort(),
    initialModifiedFiles.sort(),
    'Original working tree modified files must be 100% identical to pre-test state'
  );
  console.log('✔ Working tree integrity confirmed: zero collateral changes.');

  // Clean shutdown MCP server
  server.stdin.end();
  await new Promise(resolve => server.on('exit', resolve));
  console.log('✔ MCP Server process shut down cleanly.');

  console.log('\n===============================================================');
  console.log('   REAL END-TO-END MCP DEVELOPMENT WORKFLOW 100% VERIFIED');
  console.log('===============================================================\n');
}

runRealWorkflow().catch(err => {
  console.error('\n✖ Real E2E Workflow Test Failed:', err);
  process.exit(1);
});
