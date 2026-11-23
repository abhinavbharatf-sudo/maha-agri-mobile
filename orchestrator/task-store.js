import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TaskState } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const ORCHESTRATOR_DIR = path.resolve(PROJECT_ROOT, 'artifacts/orchestrator');
const TASKS_DIR = path.resolve(ORCHESTRATOR_DIR, 'tasks');

if (!fs.existsSync(TASKS_DIR)) {
  fs.mkdirSync(TASKS_DIR, { recursive: true });
}

export class TaskStore {
  constructor(baseDir = TASKS_DIR) {
    this.baseDir = baseDir;
  }

  getTaskDir(taskId) {
    const dir = path.resolve(this.baseDir, taskId);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  createTask(title, prompt, options = {}) {
    const now = new Date();
    const dateStr = now.toISOString().replace(/[-:T.]/g, '').slice(0, 14);
    const rand = Math.floor(1000 + Math.random() * 9000);
    const taskId = options.customId || `TASK-${dateStr}-${rand}`;

    const task = {
      id: taskId,
      title: title || 'Untitled Task',
      prompt: prompt || '',
      state: TaskState.QUEUED,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      affectedModules: [],
      affectedFiles: [],
      acceptanceCriteria: [],
      risks: [],
      approvalRequired: false,
      approvalReason: null,
      isApproved: false,
      gitCheckpoint: null,
      plan: null,
      testResults: null,
      reviewResults: null,
      error: null,
      evidenceZip: null,
      options,
    };

    const taskDir = this.getTaskDir(taskId);
    fs.writeFileSync(path.join(taskDir, 'task.json'), JSON.stringify(task, null, 2), 'utf-8');
    this.appendLog(taskId, `Task created with state: ${TaskState.QUEUED}`);

    return task;
  }

  getTask(taskId) {
    const taskFile = path.join(this.getTaskDir(taskId), 'task.json');
    if (!fs.existsSync(taskFile)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(taskFile, 'utf-8');
      return JSON.parse(raw);
    } catch (err) {
      console.error(`[TaskStore] Error reading task ${taskId}:`, err.message);
      return null;
    }
  }

  updateTask(taskId, updates) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }

    const updatedTask = {
      ...task,
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    const taskDir = this.getTaskDir(taskId);
    fs.writeFileSync(path.join(taskDir, 'task.json'), JSON.stringify(updatedTask, null, 2), 'utf-8');

    if (updates.state && updates.state !== task.state) {
      this.appendLog(taskId, `State transition: ${task.state} ➔ ${updates.state}`);
    }

    return updatedTask;
  }

  appendLog(taskId, message) {
    const taskDir = this.getTaskDir(taskId);
    const logFile = path.join(taskDir, 'execution.log');
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] ${message}\n`;
    fs.appendFileSync(logFile, line, 'utf-8');
  }

  getLogs(taskId) {
    const logFile = path.join(this.getTaskDir(taskId), 'execution.log');
    if (!fs.existsSync(logFile)) return '';
    return fs.readFileSync(logFile, 'utf-8');
  }

  saveArtifact(taskId, filename, content) {
    const taskDir = this.getTaskDir(taskId);
    const filePath = path.join(taskDir, filename);
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  listTasks() {
    if (!fs.existsSync(this.baseDir)) return [];
    const entries = fs.readdirSync(this.baseDir, { withFileTypes: true });
    const tasks = [];
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const task = this.getTask(ent.name);
        if (task) tasks.push(task);
      }
    }
    return tasks.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
}

export const taskStore = new TaskStore();
