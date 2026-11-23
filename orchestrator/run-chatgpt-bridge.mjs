#!/usr/bin/env node
/**
 * MAHA-AGRI SDLC Orchestrator — ChatGPT Public Bridge Runner
 * 
 * 1. Starts ChatGptBridge on local port (default 3333).
 * 2. Spawns Windows native OpenSSH reverse tunnel via localhost.run.
 * 3. Discovers and exposes the public TLS-terminated HTTPS endpoint.
 * 4. Writes connection metadata to artifacts/chatgpt-connection-info.json.
 * 5. Maintains connection with auto-reconnect and graceful shutdown.
 */

import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatGptBridge } from './chatgpt-bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const artifactsDir = path.resolve(projectRoot, 'artifacts');

function loadEnvLocal() {
  const envCandidates = [
    path.resolve(projectRoot, '.env.local'),
    path.resolve(projectRoot, '..', '..', 'project', '.env.local'),
    path.resolve(__dirname, '..', '.env.local'),
  ];
  for (const envFile of envCandidates) {
    if (fs.existsSync(envFile)) {
      try {
        const content = fs.readFileSync(envFile, 'utf-8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eq = trimmed.indexOf('=');
          if (eq > 0) {
            const k = trimmed.slice(0, eq).trim();
            const v = trimmed.slice(eq + 1).trim();
            if (!process.env[k]) {
              process.env[k] = v;
            }
          }
        }
      } catch {}
    }
  }
}

loadEnvLocal();

function resolveSecret() {
  if (process.env.CHATGPT_BRIDGE_SECRET && process.env.CHATGPT_BRIDGE_SECRET.trim()) {
    return process.env.CHATGPT_BRIDGE_SECRET.trim();
  }
  if (process.env.SDLC_BRIDGE_TOKEN && process.env.SDLC_BRIDGE_TOKEN.trim()) {
    return process.env.SDLC_BRIDGE_TOKEN.trim();
  }
  if (process.platform === 'win32') {
    try {
      const userEnv = execSync('powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable(\'CHATGPT_BRIDGE_SECRET\', \'User\')"', { encoding: 'utf-8' }).trim();
      if (userEnv) return userEnv;
    } catch {}
  }
  throw new Error('FATAL: CHATGPT_BRIDGE_SECRET environment variable is missing. Refusing to start without a protected credential.');
}

const PORT = parseInt(process.env.CHATGPT_BRIDGE_PORT || '3333', 10);
const HOST = process.env.CHATGPT_BRIDGE_HOST || '0.0.0.0';
const SECRET = resolveSecret();

const bridge = new ChatGptBridge({
  port: PORT,
  host: HOST,
  secret: SECRET,
});

let sshProcess = null;
let publicUrl = null;

function saveConnectionInfo(url) {
  if (!fs.existsSync(artifactsDir)) {
    fs.mkdirSync(artifactsDir, { recursive: true });
  }

  const info = {
    status: 'ONLINE',
    connectedAt: new Date().toISOString(),
    localPort: PORT,
    publicHttpsUrl: url,
    endpoints: {
      health: `${url}/health`,
      openApiSpec: `${url}/openapi.json`,
      mcpSse: `${url}/sse`,
      mcpMessages: `${url}/messages`,
      restTasks: `${url}/api/tasks`,
      restVerify: `${url}/api/verify`,
      restEvidence: `${url}/api/evidence`,
    },
    security: {
      authType: 'Bearer',
      storageLocation: 'PROTECTED_ENVIRONMENT_VARIABLE: CHATGPT_BRIDGE_SECRET',
      token: '[PROTECTED_ENVIRONMENT_VARIABLE]',
    },
    mcpConfiguration: {
      name: 'maha-agri-sdlc-orchestrator',
      transport: 'sse',
      url: `${url}/sse`,
      headers: {
        Authorization: 'Bearer [PROTECTED_ENVIRONMENT_VARIABLE: CHATGPT_BRIDGE_SECRET]',
      },
    },
    chatGptActionConfiguration: {
      schemaUrl: `${url}/openapi.json`,
      authType: 'Bearer',
      apiToken: '[PROTECTED_ENVIRONMENT_VARIABLE: CHATGPT_BRIDGE_SECRET]',
    },
  };

  const infoPath = path.join(artifactsDir, 'chatgpt-connection-info.json');
  fs.writeFileSync(infoPath, JSON.stringify(info, null, 2), 'utf-8');
  console.log(`[Bridge Runner] Connection info recorded: ${infoPath}`);
}

function handleTunnelOutput(text) {
  const match = text.match(/(https:\/\/[a-z0-9_\.-]+\.lhr\.life)/i) ||
                text.match(/([a-z0-9_\.-]+\.app\.lhr\.life)/i);

  if (match && !publicUrl) {
    publicUrl = match[1].startsWith('http') ? match[1] : `https://${match[1]}`;
    bridge.publicUrl = publicUrl;
    console.log(`\n===============================================================`);
    console.log(`   CHATGPT EXECUTION BRIDGE — PUBLIC HTTPS ONLINE`);
    console.log(`===============================================================`);
    console.log(`  Public HTTPS URL:   ${publicUrl}`);
    console.log(`  OpenAPI 3.1 Spec:   ${publicUrl}/openapi.json`);
    console.log(`  MCP SSE Endpoint:   ${publicUrl}/sse`);
    console.log(`  MCP Messages:       ${publicUrl}/messages`);
    console.log(`  Bearer Token:       [PROTECTED_IN_ENVIRONMENT_VARIABLE: CHATGPT_BRIDGE_SECRET]`);
    console.log(`===============================================================\n`);
    saveConnectionInfo(publicUrl);
  }
}

function startSshTunnel() {
  console.log(`[Bridge Runner] Spawning SSH reverse tunnel to localhost.run...`);

  if (process.platform === 'win32') {
    sshProcess = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `ssh -T -R 80:127.0.0.1:${PORT} -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes nokey@localhost.run`
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    sshProcess = spawn('ssh', [
      '-T', '-R', `80:127.0.0.1:${PORT}`,
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ServerAliveCountMax=3',
      '-o', 'ExitOnForwardFailure=yes',
      'nokey@localhost.run',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
  }

  sshProcess.stdout.on('data', (chunk) => {
    const text = chunk.toString();
    console.log(`[Tunnel stdout] ${text.trim()}`);
    handleTunnelOutput(text);
  });

  sshProcess.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    console.error(`[Tunnel stderr] ${text.trim()}`);
    handleTunnelOutput(text);
  });

  sshProcess.on('exit', (code, signal) => {
    console.warn(`[Tunnel] SSH process exited with code ${code}, signal ${signal}`);
    publicUrl = null;
    bridge.publicUrl = null;
  });

  sshProcess.on('error', (err) => {
    console.error(`[Tunnel] Failed to spawn SSH process:`, err);
  });
}

async function main() {
  try {
    await bridge.start(PORT, HOST);
    startSshTunnel();
  } catch (err) {
    console.error('[Bridge Runner] Initialization failed:', err);
    process.exit(1);
  }
}

// Graceful cleanup
process.on('SIGINT', async () => {
  console.log('\n[Bridge Runner] Stopping services...');
  if (sshProcess) {
    try { sshProcess.kill(); } catch {}
  }
  await bridge.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  if (sshProcess) {
    try { sshProcess.kill(); } catch {}
  }
  await bridge.stop();
  process.exit(0);
});

main();
