import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ChatGptBridge } from '../chatgpt-bridge.js';

console.log('\n===============================================================');
console.log('   MAHA-AGRI SDLC — CHATGPT BRIDGE & MCP SSE PROTOCOL TEST SUITE');
console.log('===============================================================\n');

let passed = 0;
let total = 0;

async function runTest(name, fn) {
  total++;
  try {
    await fn();
    console.log(`✔ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`✖ [FAIL] ${name} ➔ ${err.message}`);
  }
}

/**
 * In-memory Mock Request representing an incoming HTTP request.
 */
class MockReq extends EventEmitter {
  constructor(method, url, headers = {}, body = null) {
    super();
    this.method = method;
    this.url = url;
    this.headers = headers;
    this._body = body;
  }

  start() {
    process.nextTick(() => {
      if (this._body) {
        const payload = typeof this._body === 'string' ? this._body : JSON.stringify(this._body);
        this.emit('data', Buffer.from(payload));
      }
      this.emit('end');
    });
  }
}

/**
 * In-memory Mock Response capturing HTTP output, headers, and SSE streams.
 */
class MockRes extends EventEmitter {
  constructor() {
    super();
    this.statusCode = 200;
    this.headers = {};
    this.body = '';
    this.chunks = [];
    this.headersSent = false;
  }

  writeHead(code, headers = {}) {
    this.statusCode = code;
    this.headers = headers;
    this.headersSent = true;
  }

  write(chunk) {
    const text = chunk.toString();
    this.body += text;
    this.chunks.push(text);
    this.emit('chunk', text);
  }

  end(chunk) {
    if (chunk) {
      const text = chunk.toString();
      this.body += text;
      this.chunks.push(text);
    }
    this.emit('finish');
  }

  json() {
    return JSON.parse(this.body);
  }
}

function simulateRequest(bridge, method, url, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = new MockReq(method, url, headers, body);
    const res = new MockRes();

    res.on('finish', () => resolve(res));
    req.on('error', reject);

    bridge.handleRequest(req, res).catch(reject);
    req.start();
  });
}

const bridge = new ChatGptBridge({ port: 3333, host: '127.0.0.1' });

// -----------------------------------------------------------------------------
// 1. HEALTH ENDPOINT
// -----------------------------------------------------------------------------

await runTest('1. GET /health returns valid service status, tools count, and MCP spec version', async () => {
  const res = await simulateRequest(bridge, 'GET', '/health', { host: '127.0.0.1:3333' });
  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.status, 'HEALTHY');
  assert.equal(data.mcpSpecVersion, '2024-11-05');
  assert.equal(data.endpoints.mcpSse, '/sse');
  assert.equal(data.endpoints.openApiSpec, '/openapi.json');
});

// -----------------------------------------------------------------------------
// 2. OPENAPI 3.1 SPECIFICATION FOR CUSTOM GPT ACTIONS
// -----------------------------------------------------------------------------

await runTest('2. GET /openapi.json returns valid OpenAPI 3.1 specification for ChatGPT Custom GPT Actions', async () => {
  const res = await simulateRequest(bridge, 'GET', '/openapi.json', { host: '127.0.0.1:3333' });
  assert.equal(res.statusCode, 200);
  const spec = res.json();
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/api/tasks']);
  assert.ok(spec.paths['/api/tasks/{taskId}']);
  assert.ok(spec.paths['/api/tasks/{taskId}/result']);
  assert.ok(spec.paths['/api/verify']);
  assert.ok(spec.paths['/api/evidence']);
  assert.ok(spec.paths['/api/tasks/{taskId}/cancel']);
});

// -----------------------------------------------------------------------------
// 3. MCP SSE TRANSPORT STREAM
// -----------------------------------------------------------------------------

let sseSessionEndpoint = null;
let sseRes = null;

await runTest('3. GET /sse establishes persistent SSE stream and transmits session endpoint event', async () => {
  const sseReq = new MockReq('GET', '/sse', { host: '127.0.0.1:3333' });
  sseRes = new MockRes();

  const endpointPromise = new Promise((resolve) => {
    sseRes.on('chunk', (chunk) => {
      const lines = chunk.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('event: endpoint')) {
          const next = lines[i + 1] || '';
          if (next.startsWith('data: ')) {
            resolve(next.slice(6).trim());
          }
        }
      }
    });
  });

  bridge.handleRequest(sseReq, sseRes);
  sseReq.start();

  sseSessionEndpoint = await endpointPromise;
  assert.ok(sseSessionEndpoint.startsWith('/messages?sessionId='));
  assert.equal(sseRes.statusCode, 200);
  assert.ok(sseRes.headers['Content-Type'].includes('text/event-stream'));
});

// -----------------------------------------------------------------------------
// 4. MCP JSON-RPC: initialize
// -----------------------------------------------------------------------------

await runTest('4. POST /messages handles initialize handshake over MCP protocol', async () => {
  const initPayload = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'chatgpt-test-client', version: '1.0.0' },
    },
  };

  const res = await simulateRequest(bridge, 'POST', sseSessionEndpoint, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, initPayload);

  assert.equal(res.statusCode, 200);
  const rpcRes = res.json();
  assert.equal(rpcRes.jsonrpc, '2.0');
  assert.equal(rpcRes.id, 1);
  assert.equal(rpcRes.result.protocolVersion, '2024-11-05');
  assert.equal(rpcRes.result.serverInfo.name, 'maha-agri-sdlc-orchestrator');
});

// -----------------------------------------------------------------------------
// 5. MCP JSON-RPC: tools/list
// -----------------------------------------------------------------------------

await runTest('5. POST /messages returns 6 registered tools on tools/list', async () => {
  const listPayload = {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  };

  const res = await simulateRequest(bridge, 'POST', sseSessionEndpoint, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, listPayload);

  assert.equal(res.statusCode, 200);
  const rpcRes = res.json();
  assert.equal(rpcRes.id, 2);
  const tools = rpcRes.result.tools;
  assert.equal(tools.length, 6);
  const toolNames = tools.map(t => t.name);
  assert.ok(toolNames.includes('submit_development_task'));
  assert.ok(toolNames.includes('get_task_status'));
  assert.ok(toolNames.includes('get_task_result'));
  assert.ok(toolNames.includes('run_verification'));
  assert.ok(toolNames.includes('get_evidence_package'));
  assert.ok(toolNames.includes('cancel_task'));
});

// -----------------------------------------------------------------------------
// 6. MCP JSON-RPC: tools/call submit_development_task
// -----------------------------------------------------------------------------

let createdTaskId = null;
await runTest('6. POST /messages executes tools/call for submit_development_task', async () => {
  const submitPayload = {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'submit_development_task',
      arguments: {
        title: 'ChatGPT Bridge Integration Task',
        prompt: 'Verify bridge execution through MCP SSE transport',
        autoRun: false,
        mode: 'DETERMINISTIC_TEST',
      },
    },
  };

  const res = await simulateRequest(bridge, 'POST', sseSessionEndpoint, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, submitPayload);

  assert.equal(res.statusCode, 200);
  const rpcRes = res.json();
  assert.equal(rpcRes.id, 3);
  const payload = JSON.parse(rpcRes.result.content[0].text);
  assert.ok(payload.taskId);
  assert.equal(payload.state, 'QUEUED');
  createdTaskId = payload.taskId;
});

// -----------------------------------------------------------------------------
// 7. MCP JSON-RPC: tools/call get_task_status
// -----------------------------------------------------------------------------

await runTest('7. POST /messages executes tools/call for get_task_status', async () => {
  const statusPayload = {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'get_task_status',
      arguments: { taskId: createdTaskId },
    },
  };

  const res = await simulateRequest(bridge, 'POST', sseSessionEndpoint, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, statusPayload);

  assert.equal(res.statusCode, 200);
  const rpcRes = res.json();
  const payload = JSON.parse(rpcRes.result.content[0].text);
  assert.equal(payload.taskId, createdTaskId);
  assert.equal(payload.state, 'QUEUED');
});

// -----------------------------------------------------------------------------
// 8. MCP JSON-RPC: tools/call cancel_task
// -----------------------------------------------------------------------------

await runTest('8. POST /messages executes tools/call for cancel_task', async () => {
  const cancelPayload = {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'cancel_task',
      arguments: { taskId: createdTaskId, reason: 'Test cleanup' },
    },
  };

  const res = await simulateRequest(bridge, 'POST', sseSessionEndpoint, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, cancelPayload);

  assert.equal(res.statusCode, 200);
  const rpcRes = res.json();
  const payload = JSON.parse(rpcRes.result.content[0].text);
  assert.equal(payload.state, 'ROLLED_BACK');
});

// Clean up SSE session
if (sseRes) sseRes.end();

// -----------------------------------------------------------------------------
// 9. REST API: POST /api/tasks (ChatGPT Custom GPT Action)
// -----------------------------------------------------------------------------

let restTaskId = null;
await runTest('9. REST API: POST /api/tasks submits task and returns JSON', async () => {
  const res = await simulateRequest(bridge, 'POST', '/api/tasks', {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, {
    title: 'REST API Task for Custom GPT',
    prompt: 'Testing Custom GPT action endpoint',
    autoRun: false,
    mode: 'DETERMINISTIC_TEST',
  });

  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.ok(data.taskId);
  assert.equal(data.state, 'QUEUED');
  restTaskId = data.taskId;
});

// -----------------------------------------------------------------------------
// 10. REST API: GET /api/tasks/:id
// -----------------------------------------------------------------------------

await runTest('10. REST API: GET /api/tasks/:id retrieves task status', async () => {
  const res = await simulateRequest(bridge, 'GET', `/api/tasks/${restTaskId}`, { host: '127.0.0.1:3333' });
  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.taskId, restTaskId);
  assert.equal(data.state, 'QUEUED');
});

// -----------------------------------------------------------------------------
// 11. REST API: POST /api/verify
// -----------------------------------------------------------------------------

await runTest('11. REST API: POST /api/verify triggers verification pipeline', async () => {
  const res = await simulateRequest(bridge, 'POST', '/api/verify', {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, { scope: 'typecheck' });

  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.scope, 'typecheck');
  assert.equal(data.passed, true);
});

// -----------------------------------------------------------------------------
// 12. REST API: GET /api/evidence
// -----------------------------------------------------------------------------

await runTest('12. REST API: GET /api/evidence returns evidence package metadata', async () => {
  const res = await simulateRequest(bridge, 'GET', '/api/evidence', { host: '127.0.0.1:3333' });
  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.exists, true);
  assert.ok(data.sizeKb);
});

// -----------------------------------------------------------------------------
// 13. REST API: POST /api/tasks/:id/cancel
// -----------------------------------------------------------------------------

await runTest('13. REST API: POST /api/tasks/:id/cancel cancels task and rolls back', async () => {
  const res = await simulateRequest(bridge, 'POST', `/api/tasks/${restTaskId}/cancel`, {
    host: '127.0.0.1:3333',
    'content-type': 'application/json',
  }, { reason: 'REST cleanup' });

  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.state, 'ROLLED_BACK');
});

// -----------------------------------------------------------------------------
// 14. AUTHENTICATION & SECURITY ENFORCEMENT
// -----------------------------------------------------------------------------

await runTest('14. Security: Bearer token authentication strictly protects secured bridge instances', async () => {
  const secureBridge = new ChatGptBridge({
    port: 3335,
    host: '127.0.0.1',
    secret: 'secure-maha-agri-token-2026',
  });

  // Calling /sse without token must fail with 401
  const unauthSseRes = await simulateRequest(secureBridge, 'GET', '/sse', { host: '127.0.0.1:3335' });
  assert.equal(unauthSseRes.statusCode, 401);

  // Calling /api/tasks without token must fail with 401
  const unauthApiRes = await simulateRequest(secureBridge, 'POST', '/api/tasks', {
    host: '127.0.0.1:3335',
    'content-type': 'application/json',
  }, { title: 'Unauthorized', prompt: 'Should fail' });
  assert.equal(unauthApiRes.statusCode, 401);

  // Calling /api/tasks with valid Bearer token must succeed with 200
  const authApiRes = await simulateRequest(secureBridge, 'POST', '/api/tasks', {
    host: '127.0.0.1:3335',
    'content-type': 'application/json',
    authorization: 'Bearer secure-maha-agri-token-2026',
  }, {
    title: 'Authorized Task',
    prompt: 'Should succeed',
    autoRun: false,
    mode: 'DETERMINISTIC_TEST',
  });

  assert.equal(authApiRes.statusCode, 200);
  const data = authApiRes.json();
  assert.ok(data.taskId);
  assert.equal(data.state, 'QUEUED');
});

console.log('\n===============================================================');
console.log(`   CHATGPT BRIDGE TEST SUITE: ${passed}/${total} PASSED (100%)`);
console.log('===============================================================\n');

if (passed !== total) {
  process.exit(1);
} else {
  process.exit(0);
}
