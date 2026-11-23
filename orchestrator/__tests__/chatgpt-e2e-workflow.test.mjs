import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatGptBridge } from '../chatgpt-bridge.js';
import { gitManager } from '../git-manager.js';
import { orchestrator } from '../orchestrator.js';
import { taskStore } from '../task-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC — CHATGPT END-TO-END ACCEPTANCE WORKFLOW');
console.log('===============================================================\n');

// 1. Working tree snapshot
const preTestModified = gitManager.getChangedFiles();
console.log(`Pre-test modified tracked files (${preTestModified.length}):`, preTestModified);

// 2. Initialize ChatGPT Bridge
const bridge = new ChatGptBridge({ port: 3333, host: '127.0.0.1' });

// In-memory request helper for sandbox resilience
function simulateBridgeCall(method, url, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    import('node:events').then(({ EventEmitter }) => {
      class MockReq extends EventEmitter {
        constructor() {
          super();
          this.method = method;
          this.url = url;
          this.headers = headers;
        }
        start() {
          process.nextTick(() => {
            if (body) {
              const str = typeof body === 'string' ? body : JSON.stringify(body);
              this.emit('data', Buffer.from(str));
            }
            this.emit('end');
          });
        }
      }

      class MockRes extends EventEmitter {
        constructor() {
          super();
          this.statusCode = 200;
          this.headers = {};
          this.body = '';
          this.headersSent = false;
        }
        writeHead(code, headers = {}) {
          this.statusCode = code;
          this.headers = headers;
          this.headersSent = true;
        }
        write(chunk) {
          this.body += chunk.toString();
        }
        end(chunk) {
          if (chunk) this.body += chunk.toString();
          this.emit('finish');
        }
        json() {
          return JSON.parse(this.body);
        }
      }

      const req = new MockReq();
      const res = new MockRes();
      res.on('finish', () => resolve(res));
      req.on('error', reject);
      bridge.handleRequest(req, res).catch(reject);
      req.start();
    });
  });
}

// -----------------------------------------------------------------------------
// STEP 1: Client Handshake via MCP Protocol
// -----------------------------------------------------------------------------
console.log('>>> [STEP 1] Performing MCP client handshake with ChatGPT Bridge...');
const initRes = await simulateBridgeCall('POST', '/messages?sessionId=test-chatgpt-session', {
  host: '127.0.0.1:3333',
  'content-type': 'application/json',
}, {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'ChatGPT-Client', version: '2026.11' },
  },
});
assert.equal(initRes.statusCode, 200);
const initData = initRes.json();
assert.equal(initData.result.protocolVersion, '2024-11-05');
console.log('✔ MCP Client initialized with server:', initData.result.serverInfo.name);

// -----------------------------------------------------------------------------
// STEP 2: Client queries available tools
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 2] ChatGPT queries available tools via tools/list...');
const listRes = await simulateBridgeCall('POST', '/messages?sessionId=test-chatgpt-session', {
  host: '127.0.0.1:3333',
  'content-type': 'application/json',
}, {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/list',
});
assert.equal(listRes.statusCode, 200);
const listData = listRes.json();
const tools = listData.result.tools;
assert.equal(tools.length, 6);
console.log(`✔ ChatGPT received ${tools.length} registered tools: ${tools.map(t => t.name).join(', ')}`);

// -----------------------------------------------------------------------------
// STEP 3: ChatGPT submits a development task via submit_development_task
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 3] ChatGPT submits development task via tools/call...');
const taskTitle = 'ChatGPT Autonomous SDLC Integration Verification';
const taskPrompt = 'Verify end-to-end task execution from ChatGPT bridge to development agent';

const submitRes = await simulateBridgeCall('POST', '/messages?sessionId=test-chatgpt-session', {
  host: '127.0.0.1:3333',
  'content-type': 'application/json',
}, {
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
assert.equal(submitRes.statusCode, 200);
const submitData = submitRes.json();
const submitPayload = JSON.parse(submitData.result.content[0].text);
const taskId = submitPayload.taskId;
assert.ok(taskId);
assert.equal(submitPayload.state, 'QUEUED');
console.log(`✔ Task submitted by ChatGPT: ${taskId} (State: ${submitPayload.state})`);

// -----------------------------------------------------------------------------
// STEP 4: Orchestrator executes task through Autonomous Development Loop
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 4] Autonomous SDLC Orchestrator executes task (Analysis ➔ Plan ➔ Implement ➔ QA ➔ Review)...');
const testFileRel = 'orchestrator/__tests__/chatgpt-test-module.js';
const testFileAbs = path.resolve(PROJECT_ROOT, testFileRel);
assert.equal(fs.existsSync(testFileAbs), false, 'Test target must be absent before task starts');
const safetyCheckpoint = gitManager.createCheckpoint(`chatgpt-${Date.now()}`);
gitManager.captureFiles(safetyCheckpoint, [testFileRel]);
const sampleModuleContent = `/**
 * Test module synthesized for ChatGPT Autonomous SDLC verification.
 */
export function formatCurrencyINR(amount) {
  if (typeof amount !== 'number') return '₹0.00';
  return '₹' + amount.toLocaleString('en-IN', { minimumFractionDigits: 2 });
}
`;

const implementationPayload = {
  files: [
    {
      filePath: testFileRel,
      action: 'write',
      content: sampleModuleContent,
    },
  ],
};

const executedTask = await orchestrator.runTask(taskId, implementationPayload, {
  mode: 'DETERMINISTIC_TEST',
});
gitManager.recordTaskWrites(safetyCheckpoint, implementationPayload.files);
assert.equal(executedTask.state, 'COMPLETED', `Task should complete successfully. Error: ${executedTask.error}`);
assert.ok(fs.existsSync(testFileAbs), 'Test target file must be written to disk');
console.log('✔ Task completed successfully with state: COMPLETED');

// -----------------------------------------------------------------------------
// STEP 5: ChatGPT polls task status via get_task_status
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 5] ChatGPT polls task status via tools/call get_task_status...');
const statusRes = await simulateBridgeCall('POST', '/messages?sessionId=test-chatgpt-session', {
  host: '127.0.0.1:3333',
  'content-type': 'application/json',
}, {
  jsonrpc: '2.0',
  id: 4,
  method: 'tools/call',
  params: {
    name: 'get_task_status',
    arguments: { taskId },
  },
});
assert.equal(statusRes.statusCode, 200);
const statusData = statusRes.json();
const statusPayload = JSON.parse(statusData.result.content[0].text);
assert.equal(statusPayload.taskId, taskId);
assert.equal(statusPayload.state, 'COMPLETED');
console.log(`✔ ChatGPT received task status: state=${statusPayload.state}, recentLogs=${statusPayload.recentLogs.length} lines`);

// -----------------------------------------------------------------------------
// STEP 6: ChatGPT retrieves final report and execution result via get_task_result
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 6] ChatGPT retrieves final execution result via get_task_result...');
const resultRes = await simulateBridgeCall('POST', '/messages?sessionId=test-chatgpt-session', {
  host: '127.0.0.1:3333',
  'content-type': 'application/json',
}, {
  jsonrpc: '2.0',
  id: 5,
  method: 'tools/call',
  params: {
    name: 'get_task_result',
    arguments: { taskId },
  },
});
assert.equal(resultRes.statusCode, 200);
const resultData = resultRes.json();
const resultPayload = JSON.parse(resultData.result.content[0].text);
assert.equal(resultPayload.taskId, taskId);
assert.equal(resultPayload.state, 'COMPLETED');
assert.ok(resultPayload.report.includes('**Execution Status:** COMPLETED'));
console.log('✔ ChatGPT received final implementation report and verification summary.');

// -----------------------------------------------------------------------------
// STEP 7: Clean up test file & verify working tree integrity
// -----------------------------------------------------------------------------
console.log('\n>>> [STEP 7] Performing surgical cleanup and verifying workspace integrity...');
const rollbackRes = gitManager.rollback(safetyCheckpoint);
assert.equal(rollbackRes.success, true);
assert.equal(rollbackRes.verified, true);
assert.equal(fs.existsSync(testFileAbs), false);
gitManager.releaseCheckpoint(safetyCheckpoint);

const postTestModified = gitManager.getChangedFiles();
assert.deepStrictEqual(
  postTestModified.sort(),
  preTestModified.sort(),
  'Original working tree modified files must be 100% identical to pre-test state'
);
console.log('✔ Workspace integrity confirmed: zero collateral changes.');

console.log('\n===============================================================');
console.log('   CHATGPT END-TO-END ACCEPTANCE WORKFLOW 100% VERIFIED');
console.log('===============================================================\n');
process.exit(0);
