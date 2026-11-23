import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');

console.log('\n===============================================================');
console.log('   MAHA-AGRI RMS — UNIFIED VERIFICATION RUNNER');
console.log('===============================================================');

function runStep(title, command, workingDir = PROJECT_ROOT) {
  console.log(`\n>>> [STEP] ${title}`);
  console.log(`>>> Executing: ${command}`);
  console.log(`>>> Working Dir: ${workingDir}\n`);
  const startTime = Date.now();
  try {
    execSync(command, {
      cwd: workingDir,
      stdio: 'inherit',
      env: { ...process.env, CI: '1' },
    });
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`\n✔ [PASSED] ${title} (${duration}s)`);
    return true;
  } catch (error) {
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.error(`\n✖ [FAILED] ${title} (${duration}s)`);
    process.exit(error.status || 1);
  }
}

// 1. TypeScript Validation
runStep('TypeScript Type Check', 'npx tsc --noEmit', PROJECT_ROOT);

// 2. Unit and Lifecycle Regression Suite (449 tests)
runStep('Unit & Regression Test Suite', 'node --test project/src/careers/portal/__tests__/*.test.mjs', WORKSPACE_ROOT);

// 3. Production Build Compilation
runStep('Production Build Compilation', 'npm run build', PROJECT_ROOT);

// 4. Playwright End-to-End Browser Tests Across 7 Workspaces
runStep('Playwright E2E Workspaces Test Suite', 'npx playwright test', PROJECT_ROOT);

// 5. Automated Evidence Compilation & ZIP Packaging
runStep('Evidence Compilation & ZIP Packaging', 'node scripts/export_evidence.mjs', PROJECT_ROOT);

console.log('\n===============================================================');
console.log('   ALL VERIFICATION STEPS COMPLETED SUCCESSFULLY (100% PASS)');
console.log('===============================================================\n');
