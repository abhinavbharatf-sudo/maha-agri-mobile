#!/usr/bin/env node
/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — ChatGPT Integration Bridge
 * 
 * Supports:
 * 1. Model Context Protocol (MCP) Server-Sent Events (SSE) Transport (2024-11-05 spec)
 *    - GET  /sse              ➔ Establishes SSE stream, emits session message endpoint
 *    - POST /messages         ➔ Handles JSON-RPC 2.0 tool calls (tools/list, tools/call)
 * 2. ChatGPT Custom GPT Actions (OpenAPI 3.1 REST Interface)
 *    - GET  /openapi.json     ➔ OpenAPI 3.1 specification for Custom GPTs
 *    - POST /api/tasks        ➔ submit_development_task
 *    - GET  /api/tasks/:id    ➔ get_task_status
 *    - GET  /api/tasks/:id/res➔ get_task_result
 *    - POST /api/verify       ➔ run_verification
 *    - GET  /api/evidence     ➔ get_evidence_package
 *    - POST /api/tasks/:id/can➔ cancel_task
 * 
 * Invariants:
 * - Pure Node.js 24 with native http and crypto (zero external vendor dependencies).
 * - Preserves Production isolation, approval gate, pre-disk deep content inspection,
 *   bounded correction loop, and scoped rollback.
 * - Credentials sanitized from all responses.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import { handleToolCall, TOOLS, SERVER_INFO } from './mcp-server.js';
import { aiRuntime } from './ai-runtime.js';

const DEFAULT_PORT = parseInt(process.env.CHATGPT_BRIDGE_PORT || '3333', 10);
const DEFAULT_HOST = process.env.CHATGPT_BRIDGE_HOST || '127.0.0.1';
const BRIDGE_SECRET = process.env.CHATGPT_BRIDGE_SECRET || process.env.SDLC_BRIDGE_TOKEN || null;

export class ChatGptBridge {
  constructor(options = {}) {
    this.port = options.port || DEFAULT_PORT;
    this.host = options.host || DEFAULT_HOST;
    this.secret = options.secret !== undefined ? options.secret : BRIDGE_SECRET;
    this.publicUrl = options.publicUrl || process.env.CHATGPT_BRIDGE_PUBLIC_URL || null;
    this.sessions = new Map(); // sessionId -> { res, createdAt }
    this.rateLimits = new Map(); // ip -> { count, resetAt }
    this.server = null;
    this.pingInterval = null;
  }

  /**
   * Sliding-window rate limiter per client IP (180 requests/minute).
   */
  checkRateLimit(req) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '127.0.0.1';
    const now = Date.now();
    const entry = this.rateLimits.get(ip);
    if (!entry || now > entry.resetAt) {
      this.rateLimits.set(ip, { count: 1, resetAt: now + 60000 });
      return true;
    }
    entry.count++;
    return entry.count <= 180;
  }

  /**
   * Helper to parse JSON body from incoming request with safety limit (5MB).
   */
  async parseBody(req) {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > 5 * 1024 * 1024) {
          req.destroy();
          reject(new Error('Payload Too Large: Exceeded 5MB limit.'));
        }
      });
      req.on('end', () => {
        if (!body.trim()) return resolve({});
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Invalid JSON payload: ${e.message}`));
        }
      });
      req.on('error', reject);
    });
  }

  /**
   * Checks authorization header if secret is configured.
   */
  isAuthorized(req) {
    if (!this.secret) return true;
    const auth = req.headers['authorization'] || '';
    if (!auth.startsWith('Bearer ')) return false;
    const token = auth.slice(7).trim();
    return token === this.secret;
  }

  /**
   * Returns standard CORS headers.
   */
  getCorsHeaders() {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    };
  }

  /**
   * Generates OpenAPI 3.1 specification for ChatGPT Custom GPT Actions.
   */
  getOpenApiSpec() {
    return {
      openapi: '3.1.0',
      info: {
        title: 'MAHA-AGRI Autonomous SDLC Orchestrator',
        version: '1.0.0',
        description: 'Autonomous Software Development Lifecycle controller for MAHA-AGRI. Provides automated requirements analysis, development, independent security review, testing, and evidence export.',
      },
      servers: [
        ...(this.publicUrl ? [{ url: this.publicUrl, description: 'Public HTTPS Endpoint' }] : []),
        {
          url: `http://${this.host}:${this.port}`,
          description: 'Local SDLC Bridge Server',
        },
      ],
      paths: {
        '/api/tasks': {
          post: {
            operationId: 'submitDevelopmentTask',
            summary: 'Submit a software development or QA task to the autonomous orchestrator',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['title', 'prompt'],
                    properties: {
                      title: { type: 'string', description: 'Concise task title' },
                      prompt: { type: 'string', description: 'Detailed functional and technical requirements' },
                      priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'], default: 'NORMAL' },
                      autoRun: { type: 'boolean', default: true },
                      mode: { type: 'string', enum: ['LIVE_LLM', 'LOCAL_LLM', 'DETERMINISTIC_TEST'] },
                      allowFallback: { type: 'boolean', default: false },
                    },
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'Task successfully submitted',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}': {
          get: {
            operationId: 'getTaskStatus',
            summary: 'Get live lifecycle state, logs, and blockers for a specific task',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            responses: {
              '200': {
                description: 'Current task lifecycle status and logs',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}/result': {
          get: {
            operationId: 'getTaskResult',
            summary: 'Get final execution report, diff, and verification findings',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            responses: {
              '200': {
                description: 'Detailed execution report and artifacts',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/verify': {
          post: {
            operationId: 'runVerification',
            summary: 'Run the platform verification pipeline (TypeScript, unit regressions, build, E2E)',
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      scope: { type: 'string', enum: ['all', 'typecheck', 'unit', 'e2e'], default: 'all' },
                    },
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'Verification execution results',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/evidence': {
          get: {
            operationId: 'getEvidencePackage',
            summary: 'Get metadata and path for the automated evidence ZIP package',
            responses: {
              '200': {
                description: 'Evidence package metadata',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}/cancel': {
          post: {
            operationId: 'cancelTask',
            summary: 'Cancel an active task and trigger surgical rollback to checkpoint',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      reason: { type: 'string', description: 'Cancellation reason' },
                    },
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'Task cancellation and rollback confirmation',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}/specialist-handoff': {
          post: {
            operationId: 'createSpecialistHandoff',
            summary: 'Creates a frozen, isolated Antigravity review request for a completed task using only its recorded affected-file manifest.',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['assignment'],
                    properties: {
                      assignment: { type: 'string', description: 'Review assignment instruction for the Specialist Agent' },
                    },
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'Specialist handoff request created',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}/specialist-review': {
          get: {
            operationId: 'getSpecialistReview',
            summary: 'Retrieves durable status or a validated specialist review for a task',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
              { name: 'handoffId', in: 'query', required: true, schema: { type: 'string' } },
            ],
            responses: {
              '200': {
                description: 'Specialist review status and findings',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
        '/api/tasks/{taskId}/apply-proposal': {
          post: {
            operationId: 'applySpecialistProposal',
            summary: 'Applies a validated specialist proposal to a task and runs the specified verification profile',
            parameters: [
              { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } },
            ],
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['handoffId'],
                    properties: {
                      handoffId: { type: 'string', description: 'Handoff identifier containing the validated proposal' },
                      verificationProfile: {
                        type: 'string',
                        enum: ['full', 'typecheck_unit', 'typecheck', 'unit', 'build', 'orchestrator_focused_test'],
                        default: 'typecheck_unit',
                      },
                    },
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'Application of specialist proposal and verification result',
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
          },
        },
      },
    };
  }

  /**
   * Main HTTP request router.
   */
  async handleRequest(req, res) {
    const cors = this.getCorsHeaders();

    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    // Rate limiting (180 requests/minute per client IP)
    if (!this.checkRateLimit(req)) {
      res.writeHead(429, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too Many Requests: Rate limit exceeded (180 requests/min).' }));
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host || `${this.host}:${this.port}`}`);
    const pathname = url.pathname;

    // Health check
    if ((pathname === '/' || pathname === '/health') && req.method === 'GET') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          {
            status: 'HEALTHY',
            service: 'MAHA-AGRI Autonomous SDLC — ChatGPT Bridge',
            version: SERVER_INFO.version,
            mcpSpecVersion: '2024-11-05',
            activeSessions: this.sessions.size,
            endpoints: {
              mcpSse: '/sse',
              mcpMessages: '/messages',
              openApiSpec: '/openapi.json',
              restApi: '/api/*',
            },
            aiProvider: aiRuntime.getActiveProvider() || 'Deterministic Fallback',
            externalConfigured: aiRuntime.isExternalConfigured(),
          },
          null,
          2
        )
      );
      return;
    }

    // OpenAPI specification for Custom GPT
    if (pathname === '/openapi.json') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(this.getOpenApiSpec(), null, 2));
      return;
    }

    // Authorization enforcement for MCP and REST API
    if (!this.isAuthorized(req)) {
      res.writeHead(401, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Valid Bearer token required.' }));
      return;
    }

    // -------------------------------------------------------------------------
    // 1. MCP SSE TRANSPORT (GET /sse)
    // -------------------------------------------------------------------------
    if (pathname === '/sse' && req.method === 'GET') {
      const sessionId = crypto.randomUUID();

      res.writeHead(200, {
        ...cors,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      // Send initial endpoint event containing message endpoint per MCP spec
      const endpointUri = `/messages?sessionId=${sessionId}`;
      res.write(`event: endpoint\ndata: ${endpointUri}\n\n`);

      this.sessions.set(sessionId, { res, createdAt: Date.now() });

      req.on('close', () => {
        this.sessions.delete(sessionId);
      });
      return;
    }

    // -------------------------------------------------------------------------
    // 2. MCP JSON-RPC MESSAGES (POST /messages, /mcp, /)
    // -------------------------------------------------------------------------
    if ((pathname === '/messages' || pathname === '/mcp' || pathname === '/') && req.method === 'POST') {
      const sessionId = url.searchParams.get('sessionId');
      const session = sessionId ? this.sessions.get(sessionId) : null;

      let rpcRequest;
      try {
        rpcRequest = await this.parseBody(req);
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }));
        return;
      }

      const { id, method, params } = rpcRequest;
      let rpcResponse = null;

      try {
        switch (method) {
          case 'initialize':
            rpcResponse = {
              jsonrpc: '2.0',
              id,
              result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: SERVER_INFO,
                instructions: 'MAHA-AGRI Autonomous SDLC Orchestrator ChatGPT Interface.',
              },
            };
            break;

          case 'notifications/initialized':
            res.writeHead(202, cors);
            res.end();
            return;

          case 'ping':
            rpcResponse = { jsonrpc: '2.0', id, result: {} };
            break;

          case 'tools/list':
            rpcResponse = { jsonrpc: '2.0', id, result: { tools: TOOLS } };
            break;

          case 'tools/call': {
            const { name, arguments: args } = params || {};
            try {
              const toolResult = await handleToolCall(name, args || {});
              rpcResponse = {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify(toolResult, null, 2),
                    },
                  ],
                },
              };
            } catch (toolErr) {
              rpcResponse = {
                jsonrpc: '2.0',
                id,
                result: {
                  isError: true,
                  content: [
                    {
                      type: 'text',
                      text: `Error executing tool "${name}": ${toolErr.message}`,
                    },
                  ],
                },
              };
            }
            break;
          }

          default:
            rpcResponse = {
              jsonrpc: '2.0',
              id: id !== undefined ? id : null,
              error: { code: -32601, message: `Method not found: ${method}` },
            };
            break;
        }
      } catch (err) {
        rpcResponse = {
          jsonrpc: '2.0',
          id: id !== undefined ? id : null,
          error: { code: -32603, message: `Internal server error: ${err.message}` },
        };
      }

      // If client is subscribed via SSE, push response over SSE stream
      if (session && session.res) {
        session.res.write(`event: message\ndata: ${JSON.stringify(rpcResponse)}\n\n`);
      }

      // Also return response directly on HTTP POST to support direct HTTP clients
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rpcResponse));
      return;
    }

    // -------------------------------------------------------------------------
    // 3. REST API ENDPOINTS (ChatGPT Custom GPT Actions)
    // -------------------------------------------------------------------------

    // POST /api/tasks
    if (pathname === '/api/tasks' && req.method === 'POST') {
      try {
        const body = await this.parseBody(req);
        const result = await handleToolCall('submit_development_task', body);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // GET /api/tasks/:taskId/result
    const resultMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/result$/);
    if (resultMatch && req.method === 'GET') {
      try {
        const taskId = decodeURIComponent(resultMatch[1]);
        const result = await handleToolCall('get_task_result', { taskId });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // POST /api/tasks/:taskId/cancel
    const cancelMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
    if (cancelMatch && req.method === 'POST') {
      try {
        const taskId = decodeURIComponent(cancelMatch[1]);
        const body = await this.parseBody(req);
        const result = await handleToolCall('cancel_task', { taskId, reason: body.reason });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // GET /api/tasks/:taskId
    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskMatch && req.method === 'GET') {
      try {
        const taskId = decodeURIComponent(taskMatch[1]);
        const result = await handleToolCall('get_task_status', { taskId });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // POST /api/verify
    if (pathname === '/api/verify' && req.method === 'POST') {
      try {
        const body = await this.parseBody(req);
        const result = await handleToolCall('run_verification', body);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // GET /api/evidence
    if (pathname === '/api/evidence' && req.method === 'GET') {
      try {
        const result = await handleToolCall('get_evidence_package', {});
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // POST /api/tasks/:taskId/specialist-handoff
    const handoffMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/specialist-handoff$/);
    if (handoffMatch && req.method === 'POST') {
      try {
        const taskId = decodeURIComponent(handoffMatch[1]);
        const body = await this.parseBody(req);
        const result = await handleToolCall('create_specialist_handoff', { taskId, assignment: body.assignment });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // GET /api/tasks/:taskId/specialist-review
    const reviewMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/specialist-review$/);
    if (reviewMatch && req.method === 'GET') {
      try {
        const taskId = decodeURIComponent(reviewMatch[1]);
        const handoffId = url.searchParams.get('handoffId');
        if (!handoffId) {
          res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing required query parameter: handoffId' }));
          return;
        }
        const result = await handleToolCall('get_specialist_review', { taskId, handoffId });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // POST /api/tasks/:taskId/apply-proposal
    const applyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/apply-proposal$/);
    if (applyMatch && req.method === 'POST') {
      try {
        const taskId = decodeURIComponent(applyMatch[1]);
        const body = await this.parseBody(req);
        const result = await handleToolCall('apply_specialist_proposal', {
          taskId,
          handoffId: body.handoffId,
          verificationProfile: body.verificationProfile || 'typecheck_unit',
        });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // 404 for unmapped routes
    res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Not Found: ${pathname}` }));
  }

  /**
   * Starts the HTTP server and keep-alive ticker.
   */
  start(port = this.port, host = this.host) {
    return new Promise((resolve, reject) => {
      this.port = port;
      this.host = host;

      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch(err => {
          console.error('[ChatGptBridge: Error]', err);
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Internal Bridge Error' }));
          }
        });
      });

      this.server.on('error', reject);

      this.server.listen(this.port, this.host, () => {
        // SSE keepalive ping every 15s
        this.pingInterval = setInterval(() => {
          for (const [id, session] of this.sessions.entries()) {
            try {
              session.res.write(': ping\n\n');
            } catch {
              this.sessions.delete(id);
            }
          }
        }, 15000);

        console.log(`\n===============================================================`);
        console.log(`   MAHA-AGRI SDLC — CHATGPT LOCAL BRIDGE ACTIVE`);
        console.log(`===============================================================`);
        console.log(`  Local URL:        http://${this.host}:${this.port}`);
        console.log(`  MCP SSE Endpoint: http://${this.host}:${this.port}/sse`);
        console.log(`  OpenAPI 3.1 Spec: http://${this.host}:${this.port}/openapi.json`);
        console.log(`  Security:         ${this.secret ? 'Bearer Token Enforced' : 'Local Development (Open Loopback)'}`);
        console.log(`===============================================================\n`);

        resolve({ port: this.port, host: this.host });
      });
    });
  }

  /**
   * Stops the server and cleans up active sessions.
   */
  stop() {
    return new Promise((resolve) => {
      if (this.pingInterval) {
        clearInterval(this.pingInterval);
        this.pingInterval = null;
      }
      for (const session of this.sessions.values()) {
        try {
          session.res.end();
        } catch {}
      }
      this.sessions.clear();

      if (this.server) {
        this.server.close(() => {
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

export const chatGptBridge = new ChatGptBridge();

// Direct execution entrypoint
if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  chatGptBridge.start().catch(err => {
    console.error('Failed to start ChatGPT bridge:', err);
    process.exit(1);
  });
}
