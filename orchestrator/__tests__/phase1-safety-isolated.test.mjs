import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ApprovalGatekeeper } from '../approval-gate.js';
import { GitManager } from '../git-manager.js';
import { SdlcOrchestrator } from '../orchestrator.js';
import { startMcpServer } from '../mcp-server.js';
import { TaskState } from '../types.js';

const TEST_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(TEST_DIRECTORY, '.phase1-isolated-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function makeFileFixture(root, filePath, initialContent) {
  const absolutePath = path.join(root, filePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, initialContent);
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'phase1-test@example.invalid'], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Phase 1 Test'], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['add', '--', filePath], { cwd: root, stdio: 'pipe' });
  execFileSync('git', ['commit', '-q', '-m', 'isolated baseline'], { cwd: root, stdio: 'pipe' });
  return absolutePath;
}

function mockTaskStore(task) {
  let current = structuredClone(task);
  return {
    getTask: () => structuredClone(current),
    updateTask: (_taskId, updates) => {
      current = { ...current, ...structuredClone(updates) };
      return structuredClone(current);
    },
    appendLog: () => {},
    current: () => structuredClone(current),
  };
}

function makeTaskFixture(root, taskId = 'isolated-cancel') {
  const filePath = 'src/task-target.txt';
  const absolutePath = makeFileFixture(root, filePath, 'committed baseline\n');
  const preTaskBytes = Buffer.from('pre-existing user modification\n');
  fs.writeFileSync(absolutePath, preTaskBytes);
  const manager = new GitManager(root);
  const checkpoint = manager.createCheckpoint(taskId);
  manager.captureFiles(checkpoint, [filePath]);
  const taskBytes = 'task-owned update\n';
  fs.writeFileSync(absolutePath, taskBytes);
  manager.recordTaskWrites(checkpoint, [{ filePath, action: 'write', content: taskBytes }]);
  const store = mockTaskStore({ id: taskId, state: TaskState.IMPLEMENTING, gitCheckpoint: checkpoint });
  return { absolutePath, checkpoint, filePath, manager, preTaskBytes, store, taskId };
}

test('rollback restores a pre-existing modified tracked file byte-for-byte', t => {
  const root = makeRoot(t);
  const relativePath = 'src/tracked.txt';
  const absolutePath = makeFileFixture(root, relativePath, 'committed\n');
  const preTaskBytes = Buffer.from('user modification before task\n');
  fs.writeFileSync(absolutePath, preTaskBytes);

  const manager = new GitManager(root);
  const checkpoint = manager.createCheckpoint('tracked-collision');
  manager.captureFiles(checkpoint, [relativePath]);
  manager.assertFilesUnchanged(checkpoint, [relativePath]);
  const taskBytes = 'task rewrite\n';
  fs.writeFileSync(absolutePath, taskBytes);
  manager.recordTaskWrites(checkpoint, [{ filePath: relativePath, action: 'write', content: taskBytes }]);

  const result = manager.rollback(checkpoint);
  assert.equal(result.success, true);
  assert.equal(result.rollbackStatus, 'VERIFIED');
  assert.deepEqual(fs.readFileSync(absolutePath), preTaskBytes);
});

test('rollback preserves a pre-existing untracked file after a task overwrite', t => {
  const root = makeRoot(t);
  const relativePath = 'src/untracked.txt';
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  const preTaskBytes = Buffer.from('untracked user content\n');
  fs.writeFileSync(absolutePath, preTaskBytes);

  const manager = new GitManager(root);
  const checkpoint = manager.createCheckpoint('untracked-collision');
  manager.captureFiles(checkpoint, [relativePath]);
  const taskBytes = 'task overwrite\n';
  fs.writeFileSync(absolutePath, taskBytes);
  manager.recordTaskWrites(checkpoint, [{ filePath: relativePath, action: 'write', content: taskBytes }]);

  const result = manager.rollback(checkpoint);
  assert.equal(result.success, true);
  assert.deepEqual(fs.readFileSync(absolutePath), preTaskBytes);
});

test('rollback deletes a new file created by the task only after ownership verification', t => {
  const root = makeRoot(t);
  const relativePath = 'src/new-task-file.txt';
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });

  const manager = new GitManager(root);
  const checkpoint = manager.createCheckpoint('new-file');
  manager.captureFiles(checkpoint, [relativePath]);
  const taskBytes = 'created by task\n';
  fs.writeFileSync(absolutePath, taskBytes);
  manager.recordTaskWrites(checkpoint, [{ filePath: relativePath, action: 'create', content: taskBytes }]);

  const result = manager.rollback(checkpoint);
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(absolutePath), false);
});

test('rollback refuses a file with concurrent external changes and preserves those bytes', t => {
  const root = makeRoot(t);
  const relativePath = 'src/concurrent.txt';
  const absolutePath = makeFileFixture(root, relativePath, 'committed\n');
  const manager = new GitManager(root);
  const checkpoint = manager.createCheckpoint('concurrent-change');
  manager.captureFiles(checkpoint, [relativePath]);

  const taskBytes = 'task output\n';
  fs.writeFileSync(absolutePath, taskBytes);
  manager.recordTaskWrites(checkpoint, [{ filePath: relativePath, action: 'write', content: taskBytes }]);
  const concurrentBytes = Buffer.from('concurrent external content\n');
  fs.writeFileSync(absolutePath, concurrentBytes);

  const result = manager.rollback(checkpoint);
  assert.equal(result.success, false);
  assert.equal(result.state, 'MANUAL_INTERVENTION_REQUIRED');
  assert.equal(result.rollbackStatus, 'BLOCKED');
  assert.deepEqual(fs.readFileSync(absolutePath), concurrentBytes);
});

test('cancellation reports verified rollback when task-owned changes are restored', t => {
  const root = makeRoot(t);
  const fixture = makeTaskFixture(root, 'cancel-success');
  const orchestrator = new SdlcOrchestrator(fixture.store, fixture.manager);

  const result = orchestrator.cancelTask(fixture.taskId, 'isolated success case');
  assert.equal(result.state, TaskState.ROLLED_BACK);
  assert.equal(result.rollbackStatus, 'VERIFIED');
  assert.deepEqual(fs.readFileSync(fixture.absolutePath), fixture.preTaskBytes);
});

test('cancellation reports manual intervention when rollback is blocked', t => {
  const root = makeRoot(t);
  const fixture = makeTaskFixture(root, 'cancel-blocked');
  const concurrentBytes = Buffer.from('external change after task write\n');
  fs.writeFileSync(fixture.absolutePath, concurrentBytes);
  const orchestrator = new SdlcOrchestrator(fixture.store, fixture.manager);

  const result = orchestrator.cancelTask(fixture.taskId, 'isolated conflict case');
  assert.equal(result.state, TaskState.MANUAL_INTERVENTION_REQUIRED);
  assert.equal(result.rollbackStatus, 'BLOCKED');
  assert.deepEqual(fs.readFileSync(fixture.absolutePath), concurrentBytes);
});

test('MCP cancellation emits only JSON-RPC on stdout', async t => {
  const root = makeRoot(t);
  const fixture = makeTaskFixture(root, 'mcp-cancel');
  const orchestrator = new SdlcOrchestrator(fixture.store, fixture.manager);
  const input = new PassThrough();
  const writes = [];
  const originalWrite = process.stdout.write;

  process.stdout.write = function captureStdout(chunk, encoding, callback) {
    writes.push(Buffer.isBuffer(chunk) ? chunk.toString() : String(chunk));
    if (typeof encoding === 'function') encoding();
    else if (typeof callback === 'function') callback();
    return true;
  };

  try {
    const serverDone = startMcpServer({
      input,
      output: process.stdout,
      dependencies: { orchestratorInstance: orchestrator },
    });
    input.end(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'cancel_task', arguments: { taskId: fixture.taskId } },
    })}\n`);
    await serverDone;
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.equal(writes.length, 1, 'Cancellation must produce one protocol response and no stdout diagnostics.');
  const response = JSON.parse(writes[0]);
  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.id, 7);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.state, TaskState.ROLLED_BACK);
  assert.equal(payload.rollbackStatus, 'VERIFIED');
});

test('approval fails closed when SDLC_APPROVAL_SECRET is missing', t => {
  const root = makeRoot(t);
  const gate = new ApprovalGatekeeper(root, null);
  const fakeApproval = {
    id: 'missing-secret',
    isApproved: true,
    approvedBy: 'operator',
    approvalScope: 'task',
    approvedAt: new Date(0).toISOString(),
    approvalSignature: 'placeholder',
  };

  assert.equal(gate.verifyApproval(fakeApproval), false);
  assert.throws(
    () => gate.generateApprovalSignature('missing-secret', 'operator', 'task', fakeApproval.approvedAt),
    /SDLC_APPROVAL_SECRET is not configured/
  );
});
