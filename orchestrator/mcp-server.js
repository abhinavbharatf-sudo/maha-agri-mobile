#!/usr/bin/env node
/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — Standard Model Context Protocol (MCP) Server
 * Transport: Standard Input/Output (STDIO)
 * Protocol: JSON-RPC 2.0 / Model Context Protocol (v2024-11-05)
 */

import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { orchestrator } from './orchestrator.js';
import { taskStore } from './task-store.js';
import { qaAgent } from './agents/qa-agent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const EVIDENCE_ZIP = path.resolve(PROJECT_ROOT, 'artifacts/interview-management/MAHA_AGRI_RMS_AUTOMATED_EVIDENCE.zip');

export const SERVER_INFO = {
  name: 'maha-agri-sdlc-orchestrator',
  version: '1.0.0',
};

export const TOOLS = [
  {
    name: 'submit_development_task',
    description: 'Submits a structured software development or QA task to the MAHA-AGRI autonomous SDLC orchestrator.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise title of the engineering task' },
        prompt: { type: 'string', description: 'Detailed functional and technical requirements' },
        priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'], default: 'NORMAL' },
        autoRun: { type: 'boolean', description: 'Whether to immediately trigger the autonomous loop', default: true },
        mode: { type: 'string', enum: ['LIVE_LLM', 'LOCAL_LLM', 'DETERMINISTIC_TEST'], description: 'Explicit execution mode' },
        allowFallback: { type: 'boolean', description: 'Allow deterministic fallback for test simulations only', default: false },
      },
      required: ['title', 'prompt'],
    },
  },
  {
    name: 'get_task_status',
    description: 'Retrieves the live lifecycle state, progress logs, and blockers for a specific task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Unique identifier of the task (e.g. TASK-20261117-XXXX)' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'get_task_result',
    description: 'Retrieves final implementation summaries, modified files diff, test results, and independent review findings.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Unique identifier of the task' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'run_verification',
    description: 'Triggers the unified verification pipeline (TypeScript check, unit regressions, build, Playwright E2E browser tests).',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['all', 'typecheck', 'unit', 'e2e'], default: 'all' },
      },
    },
  },
  {
    name: 'get_evidence_package',
    description: 'Returns the file path and metadata of the generated evidence package archive (screenshots, test traces, summaries).',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Optional task identifier' },
      },
    },
  },
  {
    name: 'cancel_task',
    description: 'Safely halts an active task, triggers an automatic git rollback, and marks the task as ROLLED_BACK.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Unique identifier of the task to abort' },
        reason: { type: 'string', description: 'Operational justification for cancellation' },
      },
      required: ['taskId'],
    },
  },
];

// Helper to send formatted JSON-RPC response
function sendResponse(id, result, output = process.stdout) {
  const message = {
    jsonrpc: '2.0',
    id,
    result,
  };
  output.write(JSON.stringify(message) + '\n');
}

// Helper to send JSON-RPC error
function sendError(id, code, message, output = process.stdout) {
  const response = {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
  output.write(JSON.stringify(response) + '\n');
}

// Tool call handler
export async function handleToolCall(name, args, dependencies = {}) {
  const orchestratorInstance = dependencies.orchestratorInstance || orchestrator;
  const taskStoreInstance = dependencies.taskStoreInstance || taskStore;
  const qaAgentInstance = dependencies.qaAgentInstance || qaAgent;
  switch (name) {
    case 'submit_development_task': {
      const task = orchestratorInstance.submitTask(args.title, args.prompt, {
        priority: args.priority,
        mode: args.mode,
        allowFallback: args.allowFallback,
      });
      if (args.autoRun !== false) {
        void orchestratorInstance.runTask(task.id);
      }
      return {
        taskId: task.id,
        state: task.state,
        createdAt: task.createdAt,
        message: `Task successfully submitted with ID: ${task.id}`,
      };
    }

    case 'get_task_status': {
      const task = taskStoreInstance.getTask(args.taskId);
      if (!task) throw new Error(`Task ${args.taskId} not found.`);
      const logs = taskStoreInstance.getLogs(args.taskId);
      return {
        taskId: task.id,
        title: task.title,
        state: task.state,
        approvalRequired: task.approvalRequired,
        approvalReason: task.approvalReason,
        isApproved: task.isApproved,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        recentLogs: logs.split('\n').filter(Boolean).slice(-10),
      };
    }

    case 'get_task_result': {
      const task = taskStoreInstance.getTask(args.taskId);
      if (!task) throw new Error(`Task ${args.taskId} not found.`);
      const taskDir = taskStoreInstance.getTaskDir(args.taskId);
      const reportFile = path.join(taskDir, 'report.md');
      const reportContent = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, 'utf-8') : null;

      return {
        taskId: task.id,
        state: task.state,
        affectedModules: task.affectedModules,
        testResults: task.testResults,
        reviewResults: task.reviewResults,
        evidenceZip: task.evidenceZip,
        report: reportContent,
      };
    }

    case 'run_verification': {
      const scope = args.scope || 'all';
      if (scope === 'typecheck') {
        const res = qaAgentInstance.runTypeScriptCheck();
        return { scope, passed: res.success, output: res.output };
      } else if (scope === 'unit') {
        const res = qaAgentInstance.runUnitTests();
        return { scope, passed: res.success, output: res.output };
      } else if (scope === 'e2e') {
        const res = qaAgentInstance.runPlaywrightTests();
        return { scope, passed: res.success, output: res.output };
      } else {
        const res = qaAgentInstance.runFullPipeline();
        return { scope: 'all', passed: res.passed, results: res };
      }
    }

    case 'get_evidence_package': {
      if (!fs.existsSync(EVIDENCE_ZIP)) {
        return { exists: false, message: 'Evidence ZIP package not found. Run verification first.' };
      }
      const stats = fs.statSync(EVIDENCE_ZIP);
      return {
        exists: true,
        path: EVIDENCE_ZIP,
        sizeKb: (stats.size / 1024).toFixed(1) + ' KB',
        updatedAt: stats.mtime.toISOString(),
      };
    }

    case 'cancel_task': {
      const task = orchestratorInstance.cancelTask(args.taskId, args.reason);
      return {
        taskId: task.id,
        state: task.state,
        rollbackStatus: task.rollbackStatus || 'NOT_REQUIRED',
        rollbackResult: task.rollbackResult || null,
        message: task.rollbackStatus === 'VERIFIED'
          ? `Task ${task.id} was cancelled and byte-level rollback verified.`
          : task.state === 'MANUAL_INTERVENTION_REQUIRED'
            ? `Task ${task.id} cancellation requires manual recovery; rollback was not verified.`
            : `Task ${task.id} was cancelled; no file rollback was required.`,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function processLine(line, output, dependencies) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let request;
  try {
    request = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, 'Parse error: Invalid JSON', output);
    return;
  }

  const { id, method, params } = request;

  try {
    switch (method) {
      case 'initialize':
        sendResponse(id, {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions: 'MAHA-AGRI Autonomous SDLC Orchestrator standard interface.',
        }, output);
        break;

      case 'notifications/initialized':
        // Client acknowledgment notification, no response required
        break;

      case 'ping':
        sendResponse(id, {}, output);
        break;

      case 'tools/list':
        sendResponse(id, { tools: TOOLS }, output);
        break;

      case 'tools/call': {
        const { name, arguments: args } = params || {};
        try {
          const result = await handleToolCall(name, args || {}, dependencies);
          sendResponse(id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
              },
            ],
          }, output);
        } catch (err) {
          sendResponse(id, {
            isError: true,
            content: [
              {
                type: 'text',
                text: `Error executing tool "${name}": ${err.message}`,
              },
            ],
          }, output);
        }
        break;
      }

      default:
        if (id !== undefined && id !== null) {
          sendError(id, -32601, `Method not found: ${method}`, output);
        }
        break;
    }
  } catch (err) {
    sendError(id, -32603, `Internal error: ${err.message}`, output);
  }
}

export function startMcpServer({ input = process.stdin, output = process.stdout, dependencies = {} } = {}) {
  const rl = readline.createInterface({ input, terminal: false });
  const inFlight = new Set();
  let inputClosed = false;

  return new Promise(resolve => {
    const finishIfIdle = () => {
      if (inputClosed && inFlight.size === 0) resolve();
    };

    rl.on('line', line => {
      const operation = processLine(line, output, dependencies);
      inFlight.add(operation);
      operation.finally(() => {
        inFlight.delete(operation);
        finishIfIdle();
      });
    });

    rl.on('close', () => {
      inputClosed = true;
      finishIfIdle();
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startMcpServer().catch(err => {
    console.error('[MCP Server] Fatal error:', err);
    process.exitCode = 1;
  });
}
