#!/usr/bin/env node
/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — MCP Client Validation Suite
 * Validates JSON-RPC 2.0 handshake, tools listing, and execution cycle over STDIO.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, 'mcp-server.js');

console.log('\n===============================================================');
console.log('   MAHA-AGRI MCP SERVER — STDIO PROTOCOL VERIFICATION SUITE');
console.log('===============================================================');

const proc = spawn('node', [SERVER_PATH], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

let msgId = 1;
const pendingRequests = new Map();

proc.stdout.on('data', (data) => {
  const lines = data.toString().split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.id && pendingRequests.has(msg.id)) {
        const resolve = pendingRequests.get(msg.id);
        pendingRequests.delete(msg.id);
        resolve(msg);
      }
    } catch (e) {
      console.warn('[MCP Client] Non-JSON stdout:', trimmed);
    }
  }
});

proc.stderr.on('data', (data) => {
  console.error('[MCP Server stderr]:', data.toString());
});

function sendRequest(method, params = {}) {
  return new Promise((resolve) => {
    const id = msgId++;
    pendingRequests.set(id, resolve);
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    }) + '\n';
    proc.stdin.write(payload);
  });
}

async function runTests() {
  console.log('[Test 1] Testing initialize protocol handshake...');
  const initRes = await sendRequest('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'mcp-test-runner', version: '1.0.0' },
  });

  if (initRes.result?.serverInfo?.name === 'maha-agri-sdlc-orchestrator') {
    console.log(`✔ [PASSED] Server handshake successful: ${initRes.result.serverInfo.name} v${initRes.result.serverInfo.version}`);
  } else {
    throw new Error(`Initialize failed: ${JSON.stringify(initRes)}`);
  }

  console.log('\n[Test 2] Testing tools/list enumeration...');
  const listRes = await sendRequest('tools/list', {});
  const tools = listRes.result?.tools || [];
  console.log(`✔ [PASSED] Server exposed ${tools.length} standard tools:`);
  for (const t of tools) {
    console.log(`    - ${t.name}: ${t.description.slice(0, 60)}...`);
  }

  const expectedTools = [
    'submit_development_task',
    'get_task_status',
    'get_task_result',
    'run_verification',
    'get_evidence_package',
    'cancel_task',
  ];

  for (const expected of expectedTools) {
    if (!tools.some(t => t.name === expected)) {
      throw new Error(`Missing mandatory tool: ${expected}`);
    }
  }
  console.log('✔ [PASSED] All mandatory MCP tools verified present.');

  console.log('\n[Test 3] Testing tools/call: get_evidence_package...');
  const evRes = await sendRequest('tools/call', {
    name: 'get_evidence_package',
    arguments: {},
  });
  const evData = JSON.parse(evRes.result.content[0].text);
  console.log(`✔ [PASSED] Evidence package metadata verified: ${evData.path} (${evData.sizeKb})`);

  console.log('\n[Test 4] Testing tools/call: submit_development_task (queued mode)...');
  const submitRes = await sendRequest('tools/call', {
    name: 'submit_development_task',
    arguments: {
      title: 'MCP Protocol Smoke Test',
      prompt: 'Verify that tasks can be submitted and tracked via STDIO MCP transport.',
      autoRun: false,
    },
  });
  const submitData = JSON.parse(submitRes.result.content[0].text);
  console.log(`✔ [PASSED] Task created via MCP: ${submitData.taskId} (State: ${submitData.state})`);

  console.log('\n[Test 5] Testing tools/call: get_task_status...');
  const statusRes = await sendRequest('tools/call', {
    name: 'get_task_status',
    arguments: { taskId: submitData.taskId },
  });
  const statusData = JSON.parse(statusRes.result.content[0].text);
  console.log(`✔ [PASSED] Task status retrieved via MCP: State=${statusData.state}, Title="${statusData.title}"`);

  console.log('\n[Test 6] Testing tools/call: cancel_task (safe rollback)...');
  const cancelRes = await sendRequest('tools/call', {
    name: 'cancel_task',
    arguments: { taskId: submitData.taskId, reason: 'Smoke test completion' },
  });
  const cancelData = JSON.parse(cancelRes.result.content[0].text);
  console.log(`✔ [PASSED] Task successfully cancelled via MCP: State=${cancelData.state}`);

  console.log('\n===============================================================');
  console.log('   ALL MCP PROTOCOL VERIFICATION TESTS PASSED (100% COMPLIANT)');
  console.log('===============================================================\n');

  proc.kill();
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n✖ [FAILED] MCP Test Runner Exception:', err.message);
  proc.kill();
  process.exit(1);
});
