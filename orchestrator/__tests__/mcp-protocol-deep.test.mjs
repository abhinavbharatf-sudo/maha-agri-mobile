import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '../mcp-server.js');

console.log('\n===============================================================');
console.log('   MAHA-AGRI MCP SERVER — DEEP PROTOCOL TEST SUITE');
console.log('===============================================================\n');

async function runProtocolSuite() {
  const server = spawn('node', [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
  });

  let messageQueue = [];
  let pendingResolvers = [];

  server.stdout.setEncoding('utf-8');
  let buffer = '';

  server.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep last incomplete line

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (pendingResolvers.length > 0) {
          const resolver = pendingResolvers.shift();
          resolver(parsed);
        } else {
          messageQueue.push(parsed);
        }
      } catch (err) {
        console.error('[Client] Failed to parse server message:', trimmed, err);
      }
    }
  });

  server.stderr.on('data', errChunk => {
    console.warn('[Server stderr]:', errChunk.toString().trim());
  });

  function sendRpc(msg) {
    return new Promise(resolve => {
      pendingResolvers.push(resolve);
      server.stdin.write(JSON.stringify(msg) + '\n');
    });
  }

  function sendRaw(rawString) {
    return new Promise(resolve => {
      pendingResolvers.push(resolve);
      server.stdin.write(rawString + '\n');
    });
  }

  // -------------------------------------------------------------
  // TEST 1: Initialize Handshake & Protocol Negotiation
  // -------------------------------------------------------------
  console.log('>>> [TEST 1] Testing initialize protocol handshake...');
  const initRes = await sendRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'deep-test-client', version: '1.0.0' },
    },
  });

  assert.strictEqual(initRes.jsonrpc, '2.0');
  assert.strictEqual(initRes.id, 1);
  assert.ok(initRes.result, 'Response must have a result object');
  assert.strictEqual(initRes.result.protocolVersion, '2024-11-05');
  assert.strictEqual(initRes.result.serverInfo.name, 'maha-agri-sdlc-orchestrator');
  console.log(`✔ [PASS] Handshake OK (Protocol: ${initRes.result.protocolVersion}, Server: ${initRes.result.serverInfo.name} v${initRes.result.serverInfo.version})`);

  // -------------------------------------------------------------
  // TEST 2: Ping
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 2] Testing ping...');
  const pingRes = await sendRpc({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.strictEqual(pingRes.jsonrpc, '2.0');
  assert.strictEqual(pingRes.id, 2);
  console.log('✔ [PASS] Ping OK');

  // -------------------------------------------------------------
  // TEST 3: Tools Enumeration (tools/list)
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 3] Testing tools/list enumeration...');
  const listRes = await sendRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.strictEqual(listRes.jsonrpc, '2.0');
  assert.ok(Array.isArray(listRes.result.tools));
  const toolNames = listRes.result.tools.map(t => t.name);
  console.log(`✔ [PASS] tools/list returned ${toolNames.length} tools: ${toolNames.join(', ')}`);
  
  const expectedTools = [
    'submit_development_task',
    'get_task_status',
    'get_task_result',
    'run_verification',
    'get_evidence_package',
    'cancel_task',
  ];
  for (const exp of expectedTools) {
    assert.ok(toolNames.includes(exp), `Expected tool "${exp}" missing from tools/list`);
  }

  // -------------------------------------------------------------
  // TEST 4: Tool Execution — submit_development_task (queued mode)
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 4] Testing tools/call: submit_development_task (autoRun: false)...');
  const submitRes = await sendRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'submit_development_task',
      arguments: {
        title: 'Deep Protocol Validation Task',
        prompt: 'Protocol smoke test verifying MCP input and state handling.',
        autoRun: false,
      },
    },
  });

  assert.strictEqual(submitRes.jsonrpc, '2.0');
  assert.ok(submitRes.result.content && submitRes.result.content[0]);
  const submitPayload = JSON.parse(submitRes.result.content[0].text);
  assert.ok(submitPayload.taskId, 'Expected valid taskId in response');
  assert.strictEqual(submitPayload.state, 'QUEUED');
  const createdTaskId = submitPayload.taskId;
  console.log(`✔ [PASS] Created task: ${createdTaskId} (State: ${submitPayload.state})`);

  // -------------------------------------------------------------
  // TEST 5: Tool Execution — get_task_status
  // -------------------------------------------------------------
  console.log(`\n>>> [TEST 5] Testing tools/call: get_task_status for ${createdTaskId}...`);
  const statusRes = await sendRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'get_task_status',
      arguments: { taskId: createdTaskId },
    },
  });
  const statusPayload = JSON.parse(statusRes.result.content[0].text);
  assert.strictEqual(statusPayload.taskId, createdTaskId);
  assert.strictEqual(statusPayload.state, 'QUEUED');
  assert.strictEqual(statusPayload.title, 'Deep Protocol Validation Task');
  console.log(`✔ [PASS] Status confirmed: State=${statusPayload.state}`);

  // -------------------------------------------------------------
  // TEST 6: Tool Execution — get_evidence_package
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 6] Testing tools/call: get_evidence_package...');
  const evidenceRes = await sendRpc({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'get_evidence_package',
      arguments: {},
    },
  });
  const evidencePayload = JSON.parse(evidenceRes.result.content[0].text);
  assert.ok(evidencePayload.exists !== undefined);
  console.log(`✔ [PASS] Evidence package queried: exists=${evidencePayload.exists}, path=${evidencePayload.path}`);

  // -------------------------------------------------------------
  // TEST 7: Tool Execution — run_verification (scoped typecheck)
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 7] Testing tools/call: run_verification (scope: typecheck)...');
  const verifyRes = await sendRpc({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: {
      name: 'run_verification',
      arguments: { scope: 'typecheck' },
    },
  });
  const verifyPayload = JSON.parse(verifyRes.result.content[0].text);
  assert.strictEqual(verifyPayload.scope, 'typecheck');
  assert.strictEqual(verifyPayload.passed, true);
  console.log(`✔ [PASS] Verification scope typecheck: passed=${verifyPayload.passed}`);

  // -------------------------------------------------------------
  // TEST 8: Tool Execution — cancel_task
  // -------------------------------------------------------------
  console.log(`\n>>> [TEST 8] Testing tools/call: cancel_task for ${createdTaskId}...`);
  const cancelRes = await sendRpc({
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: {
      name: 'cancel_task',
      arguments: {
        taskId: createdTaskId,
        reason: 'Automated test suite cleanup',
      },
    },
  });
  const cancelPayload = JSON.parse(cancelRes.result.content[0].text);
  assert.strictEqual(cancelPayload.taskId, createdTaskId);
  assert.strictEqual(cancelPayload.state, 'ROLLED_BACK');
  console.log(`✔ [PASS] Task cancelled and rolled back: state=${cancelPayload.state}`);

  // -------------------------------------------------------------
  // TEST 9: Tool Execution — get_task_result
  // -------------------------------------------------------------
  console.log(`\n>>> [TEST 9] Testing tools/call: get_task_result for ${createdTaskId}...`);
  const resultRes = await sendRpc({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: {
      name: 'get_task_result',
      arguments: { taskId: createdTaskId },
    },
  });
  const resultPayload = JSON.parse(resultRes.result.content[0].text);
  assert.strictEqual(resultPayload.taskId, createdTaskId);
  assert.strictEqual(resultPayload.state, 'ROLLED_BACK');
  console.log(`✔ [PASS] Task result retrieved: state=${resultPayload.state}`);

  // -------------------------------------------------------------
  // TEST 10: Error Handling — Malformed JSON (-32700)
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 10] Testing error handling: Malformed JSON (-32700)...');
  const malformedRes = await sendRaw('{ "invalid_json": true, ');
  assert.strictEqual(malformedRes.jsonrpc, '2.0');
  assert.strictEqual(malformedRes.error.code, -32700);
  assert.ok(malformedRes.error.message.includes('Parse error'));
  console.log(`✔ [PASS] Returned JSON-RPC error ${malformedRes.error.code}: ${malformedRes.error.message}`);

  // -------------------------------------------------------------
  // TEST 11: Error Handling — Unknown Method (-32601)
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 11] Testing error handling: Unknown Method (-32601)...');
  const unknownMethodRes = await sendRpc({
    jsonrpc: '2.0',
    id: 11,
    method: 'non_existent_method',
    params: {},
  });
  assert.strictEqual(unknownMethodRes.jsonrpc, '2.0');
  assert.strictEqual(unknownMethodRes.id, 11);
  assert.strictEqual(unknownMethodRes.error.code, -32601);
  console.log(`✔ [PASS] Returned JSON-RPC error ${unknownMethodRes.error.code}: ${unknownMethodRes.error.message}`);

  // -------------------------------------------------------------
  // TEST 12: Error Handling — Unknown Tool Name in tools/call
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 12] Testing error handling: Unknown tool name...');
  const unknownToolRes = await sendRpc({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: {
      name: 'arbitrary_fake_tool',
      arguments: {},
    },
  });
  assert.strictEqual(unknownToolRes.jsonrpc, '2.0');
  assert.strictEqual(unknownToolRes.result.isError, true);
  assert.ok(unknownToolRes.result.content[0].text.includes('Unknown tool'));
  console.log(`✔ [PASS] Tool error returned gracefully: ${unknownToolRes.result.content[0].text}`);

  // -------------------------------------------------------------
  // TEST 13: STDIO Clean Shutdown
  // -------------------------------------------------------------
  console.log('\n>>> [TEST 13] Testing clean STDIO process shutdown...');
  server.stdin.end();

  const exitPromise = new Promise(resolve => {
    server.on('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });

  const exitInfo = await exitPromise;
  console.log(`✔ [PASS] Server exited cleanly with code: ${exitInfo.code}`);

  console.log('\n===============================================================');
  console.log('   DEEP MCP PROTOCOL VERIFICATION 100% PASSED (13/13 CHECKS)');
  console.log('===============================================================\n');
}

runProtocolSuite().catch(err => {
  console.error('\n✖ Protocol test failed:', err);
  process.exit(1);
});
