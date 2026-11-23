import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export class GitManager {
  constructor(cwd = PROJECT_ROOT) {
    this.cwd = path.resolve(cwd);
    this.snapshots = new Map();
  }

  exec(cmd) {
    try {
      return execSync(cmd, { cwd: this.cwd, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    } catch (err) {
      throw new Error(`Git command failed [${cmd}]: ${err.stderr || err.message}`);
    }
  }

  getCurrentBranch() {
    try {
      return this.exec('git rev-parse --abbrev-ref HEAD');
    } catch {
      return 'master';
    }
  }

  getCurrentCommit() {
    try {
      return this.exec('git rev-parse HEAD');
    } catch {
      return 'HEAD';
    }
  }

  createCheckpoint(taskId) {
    const originalBranch = this.getCurrentBranch();
    const commitHash = this.getCurrentCommit();
    const taskBranch = `task/${taskId.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`;
    const checkpointId = crypto.randomUUID();

    this.snapshots.set(checkpointId, new Map());
    return {
      checkpointId,
      originalBranch,
      taskBranch,
      commitHash,
      createdAt: new Date().toISOString(),
      // Metadata is persisted with the task. File bytes stay in process memory.
      fileStates: {},
    };
  }

  getDiff(targetCommit = 'HEAD') {
    try {
      return this.exec(`git diff ${targetCommit}`);
    } catch {
      return '';
    }
  }

  getChangedFiles(includeUntracked = false) {
    try {
      const flag = includeUntracked ? '' : '-uno';
      const output = this.exec(`git status --porcelain ${flag}`);
      if (!output) return [];
      return output
        .split('\n')
        .map(line => {
          if (!line) return null;
          const match = line.match(/^..\s+(.*)$/);
          return match ? match[1].trim() : line.slice(3).trim();
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  captureFiles(checkpoint, filePaths = []) {
    const snapshotMap = this._getSnapshotMap(checkpoint, true);
    if (!checkpoint?.fileStates || !snapshotMap) {
      throw new Error('MANUAL_INTERVENTION_REQUIRED: Checkpoint snapshot registry is unavailable.');
    }
    for (const filePath of new Set(filePaths)) {
      const normalized = this._normalizeFilePath(filePath);
      if (checkpoint.fileStates[normalized]) {
        if (!snapshotMap.has(normalized)) {
          throw new Error(`MANUAL_INTERVENTION_REQUIRED: Pre-task bytes unavailable for ${normalized}`);
        }
        continue;
      }

      const current = this._readFileState(normalized);
      const snapshot = {
        exists: current.exists,
        bytes: current.bytes,
        mode: current.mode,
        sha256: current.sha256,
      };
      snapshotMap.set(normalized, snapshot);
      checkpoint.fileStates[normalized] = {
        preExists: current.exists,
        preSha256: current.sha256,
        preMode: current.mode,
        expectedExists: current.exists,
        expectedSha256: current.sha256,
        modifiedByTask: false,
      };
    }
    return checkpoint;
  }

  assertFilesUnchanged(checkpoint, filePaths = []) {
    this.captureFiles(checkpoint, filePaths);
    for (const filePath of new Set(filePaths)) {
      const normalized = this._normalizeFilePath(filePath);
      const expected = checkpoint.fileStates[normalized];
      const current = this._readFileState(normalized);
      if (!this._matches(current, expected.expectedExists, expected.expectedSha256)) {
        throw new Error(`MANUAL_INTERVENTION_REQUIRED: File changed outside task ownership: ${normalized}`);
      }
    }
  }

  recordTaskWrites(checkpoint, modifications = []) {
    const finalByPath = new Map();
    for (const modification of modifications) {
      if (!modification || !['write', 'create', 'delete'].includes(modification.action)) continue;
      const normalized = this._normalizeFilePath(modification.filePath);
      if (!checkpoint.fileStates[normalized]) {
        throw new Error(`MANUAL_INTERVENTION_REQUIRED: No pre-write snapshot exists for ${normalized}`);
      }
      finalByPath.set(normalized, modification);
    }

    for (const [normalized, modification] of finalByPath) {
      const state = checkpoint.fileStates[normalized];
      const current = this._readFileState(normalized);
      if (modification.action === 'delete') {
        if (current.exists) {
          throw new Error(`MANUAL_INTERVENTION_REQUIRED: Delete result is ambiguous for ${normalized}`);
        }
        state.expectedExists = false;
        state.expectedSha256 = null;
      } else {
        if (typeof modification.content !== 'string') {
          throw new Error(`Invalid file content supplied for ${normalized}`);
        }
        const expectedHash = this._hash(Buffer.from(modification.content, 'utf8'));
        if (!current.exists || current.sha256 !== expectedHash) {
          throw new Error(`MANUAL_INTERVENTION_REQUIRED: Written bytes do not match task payload for ${normalized}`);
        }
        state.expectedExists = true;
        state.expectedSha256 = expectedHash;
      }
      state.modifiedByTask = !this._matches(
        { exists: state.preExists, sha256: state.preSha256 },
        state.expectedExists,
        state.expectedSha256
      );
    }
    return checkpoint;
  }

  rollback(checkpoint) {
    if (!checkpoint?.checkpointId || !checkpoint.fileStates || typeof checkpoint.fileStates !== 'object') {
      return this._rollbackFailure('Checkpoint has no verifiable pre-task file state; recovery must be performed manually.', [], []);
    }
    const states = checkpoint?.fileStates || {};
    const paths = Object.keys(states);
    const snapshotMap = this._getSnapshotMap(checkpoint, false);
    if (paths.length > 0 && !snapshotMap) {
      return this._rollbackFailure('In-memory pre-task snapshots are unavailable; recovery must be performed manually.', [], []);
    }

    const conflicts = [];
    for (const filePath of paths) {
      const state = states[filePath];
      if (!snapshotMap.has(filePath)) {
        conflicts.push(filePath);
        continue;
      }
      try {
        const current = this._readFileState(filePath);
        if (!this._matches(current, state.expectedExists, state.expectedSha256)) conflicts.push(filePath);
      } catch {
        conflicts.push(filePath);
      }
    }
    if (conflicts.length > 0) {
      return this._rollbackFailure('Current file state conflicts with the task snapshot; no files were restored.', [], conflicts);
    }

    const restored = [];
    try {
      for (const filePath of paths) {
        const state = states[filePath];
        const snapshot = snapshotMap.get(filePath);
        if (this._matches(
          { exists: state.preExists, sha256: state.preSha256 },
          state.expectedExists,
          state.expectedSha256
        )) {
          restored.push(filePath);
          continue;
        }

        const current = this._readFileState(filePath);
        if (!this._matches(current, state.expectedExists, state.expectedSha256)) {
          return this._rollbackFailure('File changed during rollback preflight; manual recovery is required.', restored, [filePath]);
        }

        const fullPath = this._resolveFilePath(filePath);
        if (snapshot.exists) {
          this._restoreFile(fullPath, snapshot, filePath, state);
        } else if (current.exists) {
          fs.unlinkSync(fullPath);
        }

        const after = this._readFileState(filePath);
        if (after.exists !== snapshot.exists || (snapshot.exists && !after.bytes.equals(snapshot.bytes))) {
          return this._rollbackFailure('Byte-level restoration verification failed; manual recovery is required.', restored, [filePath]);
        }
        restored.push(filePath);
      }

      return {
        success: true,
        state: 'ROLLED_BACK',
        rollbackStatus: 'VERIFIED',
        message: 'Every task-owned file matches its exact pre-task byte state.',
        restoredFiles: restored,
        conflicts: [],
      };
    } catch (err) {
      return this._rollbackFailure(`Rollback stopped: ${err.message}`, restored, []);
    }
  }

  releaseCheckpoint(checkpoint) {
    if (checkpoint?.checkpointId) this.snapshots.delete(checkpoint.checkpointId);
  }

  _rollbackFailure(error, restoredFiles, conflicts) {
    console.error(`[GitManager] ${error}`);
    return {
      success: false,
      state: 'MANUAL_INTERVENTION_REQUIRED',
      rollbackStatus: restoredFiles.length > 0 ? 'PARTIAL' : 'BLOCKED',
      error,
      restoredFiles,
      conflicts,
    };
  }

  _getSnapshotMap(checkpoint, create) {
    if (!checkpoint?.checkpointId) return null;
    let snapshotMap = this.snapshots.get(checkpoint.checkpointId);
    if (!snapshotMap && create) {
      snapshotMap = new Map();
      this.snapshots.set(checkpoint.checkpointId, snapshotMap);
    }
    return snapshotMap || null;
  }

  _normalizeFilePath(filePath) {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('Invalid file path for task snapshot.');
    const normalized = filePath.replace(/\\/g, '/');
    if (path.isAbsolute(filePath) || /^[a-zA-Z]:/.test(filePath) || normalized.startsWith('/') || normalized.split('/').includes('..')) {
      throw new Error(`MANUAL_INTERVENTION_REQUIRED: Unsafe task file path: ${filePath}`);
    }
    const absolute = path.resolve(this.cwd, filePath);
    if (!absolute.startsWith(this.cwd + path.sep)) throw new Error(`MANUAL_INTERVENTION_REQUIRED: File path escapes project root: ${filePath}`);
    return path.relative(this.cwd, absolute).split(path.sep).join('/');
  }

  _resolveFilePath(normalized) {
    const fullPath = path.resolve(this.cwd, normalized);
    let parent = this.cwd;
    const parts = path.relative(this.cwd, fullPath).split(path.sep);
    for (const component of parts.slice(0, -1)) {
      parent = path.join(parent, component);
      if (!fs.existsSync(parent)) break;
      if (fs.lstatSync(parent).isSymbolicLink()) throw new Error(`Symbolic link in task path is not allowed: ${normalized}`);
    }
    return fullPath;
  }

  _readFileState(normalized) {
    const fullPath = this._resolveFilePath(normalized);
    if (!fs.existsSync(fullPath)) return { exists: false, bytes: null, mode: null, sha256: null };
    const before = fs.lstatSync(fullPath);
    if (!before.isFile() || before.isSymbolicLink()) throw new Error(`Task target is not a regular file: ${normalized}`);
    const bytes = fs.readFileSync(fullPath);
    const after = fs.lstatSync(fullPath);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error(`File changed while snapshotting: ${normalized}`);
    }
    return { exists: true, bytes, mode: before.mode, sha256: this._hash(bytes) };
  }

  _restoreFile(fullPath, snapshot, normalized, state) {
    let descriptor;
    try {
      const current = this._readFileState(normalized);
      if (!this._matches(current, state.expectedExists, state.expectedSha256)) {
        throw new Error(`File changed while restoring: ${normalized}`);
      }

      if (current.exists) {
        const beforeOpen = fs.lstatSync(fullPath);
        if (!beforeOpen.isFile() || beforeOpen.isSymbolicLink()) {
          throw new Error(`Task target is no longer a regular file: ${normalized}`);
        }
        descriptor = fs.openSync(fullPath, 'r+');
        const opened = fs.fstatSync(descriptor);
        if (opened.dev !== beforeOpen.dev || opened.ino !== beforeOpen.ino) {
          throw new Error(`Task target identity changed while restoring: ${normalized}`);
        }
      } else {
        // wx refuses to replace a file that appeared after the preflight check.
        descriptor = fs.openSync(fullPath, 'wx', snapshot.mode & 0o777);
      }

      fs.writeFileSync(descriptor, snapshot.bytes);
      fs.ftruncateSync(descriptor, snapshot.bytes.length);
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      fs.chmodSync(fullPath, snapshot.mode & 0o777);
      const after = this._readFileState(normalized);
      if (!after.exists || !after.bytes.equals(snapshot.bytes)) {
        throw new Error(`Byte-level restoration verification failed: ${normalized}`);
      }
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
    }
  }

  _matches(actual, exists, sha256) {
    return actual.exists === exists && (!exists || actual.sha256 === sha256);
  }

  _hash(bytes) {
    return crypto.createHash('sha256').update(bytes).digest('hex');
  }
}

export const gitManager = new GitManager();
