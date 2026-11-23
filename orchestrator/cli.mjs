#!/usr/bin/env node
/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — Operator CLI Interface
 */

import { orchestrator } from './orchestrator.js';
import { taskStore } from './task-store.js';
import { qaAgent } from './agents/qa-agent.js';

const args = process.argv.slice(2);
const command = args[0] || 'help';

function printHeader() {
  console.log('\n===============================================================');
  console.log('   MAHA-AGRI SDLC ORCHESTRATOR — OPERATOR CLI');
  console.log('===============================================================');
}

async function main() {
  switch (command) {
    case 'submit': {
      let title = 'Autonomous Engineering Task';
      let prompt = '';

      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--title' && args[i + 1]) {
          title = args[++i];
        } else if (args[i] === '--prompt' && args[i + 1]) {
          prompt = args[++i];
        }
      }

      if (!prompt) {
        prompt = args.slice(1).filter(a => !a.startsWith('--')).join(' ');
      }

      if (!prompt) {
        console.error('Usage: npm run orchestrator:cli submit --title "..." --prompt "..."');
        process.exit(1);
      }

      printHeader();
      console.log(`Submitting task: "${title}"...`);
      const task = orchestrator.submitTask(title, prompt);
      console.log(`✔ Task Created: ${task.id}`);
      console.log(`Initial State: ${task.state}`);
      console.log(`Run execution with: npm run orchestrator:cli run ${task.id}\n`);
      break;
    }

    case 'run': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli run <taskId>');
        process.exit(1);
      }
      printHeader();
      console.log(`Executing task: ${taskId}...`);
      const result = await orchestrator.runTask(taskId);
      console.log(`\nExecution Finished.`);
      console.log(`Final State: ${result.state}`);
      if (result.error) console.log(`Notice / Blocker: ${result.error}`);
      break;
    }

    case 'status': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli status <taskId>');
        process.exit(1);
      }
      const task = taskStore.getTask(taskId);
      if (!task) {
        console.error(`Task ${taskId} not found.`);
        process.exit(1);
      }
      printHeader();
      console.log(`Task ID:          ${task.id}`);
      console.log(`Title:            ${task.title}`);
      console.log(`State:            ${task.state}`);
      console.log(`Approval Needed:  ${task.approvalRequired ? `YES (${task.approvalReason})` : 'NO'}`);
      console.log(`Approved:         ${task.isApproved ? 'YES' : 'NO'}`);
      console.log(`Created:          ${task.createdAt}`);
      console.log(`Updated:          ${task.updatedAt}`);
      if (task.evidenceZip) console.log(`Evidence ZIP:     ${task.evidenceZip}`);
      break;
    }

    case 'logs': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli logs <taskId>');
        process.exit(1);
      }
      printHeader();
      console.log(`Execution Logs for ${taskId}:\n`);
      console.log(taskStore.getLogs(taskId) || '(No logs recorded yet)');
      break;
    }

    case 'list': {
      printHeader();
      const tasks = taskStore.listTasks();
      console.log(`Found ${tasks.length} total tasks:\n`);
      console.log('ID'.padEnd(28) + 'STATE'.padEnd(18) + 'TITLE');
      console.log('-'.repeat(70));
      for (const t of tasks) {
        console.log(`${t.id.padEnd(28)}${t.state.padEnd(18)}${t.title.slice(0, 24)}`);
      }
      console.log('');
      break;
    }

    case 'approve': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli approve <taskId>');
        process.exit(1);
      }
      printHeader();
      console.log(`Approving gated task: ${taskId}...`);
      const task = await orchestrator.approveTask(taskId);
      console.log(`Task state after approval: ${task.state}`);
      break;
    }

    case 'cancel': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli cancel <taskId>');
        process.exit(1);
      }
      printHeader();
      console.log(`Cancelling task: ${taskId}...`);
      const task = orchestrator.cancelTask(taskId, 'Cancelled via CLI');
      console.log(`Task state: ${task.state}`);
      console.log(`Rollback status: ${task.rollbackStatus || 'NOT_REQUIRED'}`);
      if (task.state === 'MANUAL_INTERVENTION_REQUIRED') process.exitCode = 2;
      break;
    }

    case 'verify': {
      const scope = args[1] || 'all';
      printHeader();
      console.log(`Triggering verification pipeline (scope: ${scope})...\n`);
      if (scope === 'typecheck') {
        const res = qaAgent.runTypeScriptCheck();
        console.log(res.output);
        process.exit(res.success ? 0 : 1);
      } else if (scope === 'unit') {
        const res = qaAgent.runUnitTests();
        console.log(res.output);
        process.exit(res.success ? 0 : 1);
      } else {
        const res = qaAgent.runFullPipeline();
        console.log(`\nOverall Result: ${res.passed ? 'ALL PASSED' : 'FAILED'}`);
        process.exit(res.passed ? 0 : 1);
      }
      break;
    }

    case 'rollback': {
      const taskId = args[1];
      if (!taskId) {
        console.error('Usage: npm run orchestrator:cli rollback <taskId>');
        process.exit(1);
      }
      printHeader();
      console.log(`Cancelling task ${taskId} and verifying rollback...`);
      const task = orchestrator.cancelTask(taskId, 'Rollback requested via CLI');
      console.log(`Task state: ${task.state}`);
      console.log(`Rollback status: ${task.rollbackStatus || 'NOT_REQUIRED'}`);
      if (task.state === 'MANUAL_INTERVENTION_REQUIRED') process.exitCode = 2;
      break;
    }

    default:
      printHeader();
      console.log('Commands:');
      console.log('  submit --title "..." --prompt "..."    Submit a new task');
      console.log('  run <taskId>                           Run autonomous loop for task');
      console.log('  status <taskId>                        Inspect task state and blockers');
      console.log('  logs <taskId>                          View task execution log');
      console.log('  list                                   List all active and past tasks');
      console.log('  approve <taskId>                       Approve gated task');
      console.log('  cancel <taskId>                        Abort task and rollback');
      console.log('  verify [all|typecheck|unit|e2e]        Run QA pipeline');
      console.log('  rollback <taskId>                      Cancel task and verify task-owned rollback');
      break;
  }
}

main().catch(err => {
  console.error('\nFatal CLI Error:', err.message);
  process.exit(1);
});
