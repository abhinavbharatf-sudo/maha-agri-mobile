import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvalGatekeeper } from '../approval-gate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');

export class QaAgent {
  constructor(projectRoot = PROJECT_ROOT, workspaceRoot = WORKSPACE_ROOT) {
    this.projectRoot = projectRoot;
    this.workspaceRoot = workspaceRoot;
  }

  runCommand(cmd, cwd = this.projectRoot) {
    const start = Date.now();

    // Verify command against security allowlist
    if (!approvalGatekeeper.isCommandAllowed(cmd)) {
      return {
        success: false,
        exitCode: 126,
        durationSeconds: '0.00',
        output: `Security Violation: Command "${cmd}" is not on the SDLC allowed command whitelist.`,
      };
    }

    try {
      const output = execSync(cmd, {
        cwd,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 10 * 1024 * 1024, // 10MB buffer to prevent pipe deadlock
        env: { ...process.env, CI: '1' },
      });
      return {
        success: true,
        exitCode: 0,
        durationSeconds: ((Date.now() - start) / 1000).toFixed(2),
        output: output.trim(),
      };
    } catch (err) {
      return {
        success: false,
        exitCode: err.status || 1,
        durationSeconds: ((Date.now() - start) / 1000).toFixed(2),
        output: (err.stdout || '') + '\n' + (err.stderr || '') + '\n' + err.message,
      };
    }
  }

  runTypeScriptCheck() {
    return this.runCommand('node node_modules/typescript/bin/tsc --noEmit --project tsconfig.json', this.projectRoot);
  }

  runUnitTests() {
    return this.runCommand('node --test project/src/careers/portal/__tests__/*.test.mjs', this.workspaceRoot);
  }

  runProductionBuild() {
    return this.runCommand('npm run build', this.projectRoot);
  }

  runPlaywrightTests() {
    return this.runCommand('npx playwright test', this.projectRoot);
  }

  runFullPipeline() {
    const results = {
      typeCheck: this.runTypeScriptCheck(),
      unitTests: null,
      productionBuild: null,
      playwrightE2E: null,
      passed: false,
    };

    if (!results.typeCheck.success) {
      return results;
    }

    results.unitTests = this.runUnitTests();
    if (!results.unitTests.success) {
      return results;
    }

    results.productionBuild = this.runProductionBuild();
    if (!results.productionBuild.success) {
      return results;
    }

    results.playwrightE2E = this.runPlaywrightTests();
    results.passed = results.playwrightE2E.success;

    return results;
  }
}

export const qaAgent = new QaAgent();
