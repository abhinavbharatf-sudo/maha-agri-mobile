import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiRuntime } from '../ai-runtime.js';
import { approvalGatekeeper } from '../approval-gate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

export class DevelopmentAgent {
  constructor(projectRoot = PROJECT_ROOT) {
    this.projectRoot = projectRoot;
  }

  /**
   * Generates implementation code diff or structured file modifications using the configured LLM.
   */
  async generateImplementation(task, context = {}, options = {}) {
    const rawResult = await aiRuntime.generateImplementation(task, context, options);

    if (!rawResult || !Array.isArray(rawResult.files)) {
      throw new Error('AI_MALFORMED_RESPONSE: DevelopmentAgent expected { files: [...] } from model output.');
    }

    // Validate every generated file path against allowlist and traversal checks
    for (const mod of rawResult.files) {
      const validation = approvalGatekeeper.validateFilePath(mod.filePath);
      if (!validation.valid) {
        throw new Error(`Path Validation Failed for "${mod.filePath}": ${validation.violations.join('; ')}`);
      }
    }

    return {
      files: rawResult.files,
      explanation: rawResult.explanation || 'Autonomous code synthesis completed.',
      executionMode: rawResult.executionMode || aiRuntime.getExecutionMode(options),
    };
  }

  /**
   * Applies an approved implementation modification to target files.
   * Enforces that modifications are scoped, audited, and strictly within project boundaries.
   */
  applyChanges(fileModifications = []) {
    const appliedFiles = [];

    for (const mod of fileModifications) {
      const pathValidation = approvalGatekeeper.validateFilePath(mod.filePath);
      if (!pathValidation.valid) {
        throw new Error(`Security Violation on "${mod.filePath}": ${pathValidation.violations.join('; ')}`);
      }

      const fullPath = path.resolve(this.projectRoot, mod.filePath);

      // Verify file is within project boundaries
      if (!fullPath.startsWith(this.projectRoot + path.sep) && fullPath !== this.projectRoot) {
        throw new Error(`Security Violation: Target path ${mod.filePath} escapes project root.`);
      }

      if (mod.action === 'write' || mod.action === 'create') {
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(fullPath, mod.content, 'utf-8');
        appliedFiles.push({ filePath: mod.filePath, action: mod.action });
      } else if (mod.action === 'delete') {
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
          appliedFiles.push({ filePath: mod.filePath, action: 'delete' });
        }
      }
    }

    return {
      success: true,
      appliedCount: appliedFiles.length,
      appliedFiles,
    };
  }
}

export const developmentAgent = new DevelopmentAgent();
