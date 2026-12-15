import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const testDirectory = path.resolve(projectRoot, 'src/careers/portal/__tests__');
const testFiles = readdirSync(testDirectory)
  .filter((fileName) => fileName.endsWith('.test.mjs'))
  .sort()
  .map((fileName) => path.resolve(testDirectory, fileName));

if (testFiles.length === 0) {
  console.error(`No Careers unit tests found in ${testDirectory}`);
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: path.resolve(projectRoot, '..'),
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  process.exitCode = result.status ?? 1;
}
