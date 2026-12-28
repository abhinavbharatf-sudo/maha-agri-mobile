import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const baselinePath = path.join(projectRoot, 'scripts', 'typecheck-baseline.json');

const UNUSED_CODES = new Set(['TS6133', 'TS6196', 'TS6192']);
const writeBaseline = process.argv.includes('--write-baseline');

const tscBin = path.join(
  projectRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
);

const result = spawnSync(tscBin, ['--noEmit', '-p', 'tsconfig.app.json'], {
  cwd: projectRoot,
  encoding: 'utf8',
  shell: process.platform === 'win32',
  maxBuffer: 20 * 1024 * 1024,
});

const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
const errorRegex = /^([^(\r\n]+)\(\d+,\d+\): error (TS\d+):/gm;

const byFile = {};
let total = 0;
let unused = 0;
let nonUnused = 0;

for (const match of combined.matchAll(errorRegex)) {
  const normFile = match[1].trim().replaceAll('\\', '/');
  const code = match[2];
  total += 1;
  if (UNUSED_CODES.has(code)) {
    unused += 1;
  } else {
    nonUnused += 1;
  }
  byFile[normFile] = (byFile[normFile] || 0) + 1;
}

const sortedByFile = Object.fromEntries(
  Object.keys(byFile)
    .sort()
    .map((k) => [k, byFile[k]]),
);

if (writeBaseline) {
  const snapshot = {
    schemaVersion: 1,
    policy: 'advisory-ratchet: existing baseline errors are visible; any NEW error fails CI',
    generatedFrom: 'tsconfig.app.json',
    totals: { total, unused, nonUnused },
    byFile: sortedByFile,
  };
  fs.writeFileSync(baselinePath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  console.log(`Wrote TypeScript baseline: total=${total}, unused=${unused}, nonUnused=${nonUnused} -> ${baselinePath}`);
  process.exit(0);
}

if (!fs.existsSync(baselinePath)) {
  console.error(`ERROR: Missing baseline file: ${baselinePath}`);
  process.exit(1);
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
const baseByFile = baseline.byFile || {};
const regressions = [];
const improvements = [];

const allFiles = new Set([...Object.keys(baseByFile), ...Object.keys(sortedByFile)]);
for (const file of [...allFiles].sort()) {
  const prev = baseByFile[file] || 0;
  const curr = sortedByFile[file] || 0;
  if (curr > prev) {
    regressions.push({ file, prev, curr, delta: curr - prev });
  } else if (curr < prev) {
    improvements.push({ file, prev, curr, delta: curr - prev });
  }
}

const baseTotal = baseline.totals?.total ?? 0;
const lines = [
  '### TypeScript Baseline Check (Advisory Ratchet)',
  `- Baseline total: **${baseTotal}** (unused: ${baseline.totals?.unused ?? 0}, non-unused: ${baseline.totals?.nonUnused ?? 0})`,
  `- Current total:  **${total}** (unused: ${unused}, non-unused: ${nonUnused})`,
  `- Files with new errors (regressions): **${regressions.length}**`,
  `- Files improved: **${improvements.length}**`,
];

if (regressions.length > 0) {
  lines.push('', '#### Regressions (NEW TypeScript errors detected)');
  for (const r of regressions) {
    lines.push(`- \`${r.file}\`: ${r.prev} -> ${r.curr} (+${r.delta})`);
    console.error(`::error file=${r.file}::New TypeScript errors: ${r.prev} -> ${r.curr} (+${r.delta})`);
  }
}

if (improvements.length > 0 && regressions.length === 0) {
  lines.push('', '#### Improvements');
  for (const imp of improvements.slice(0, 15)) {
    lines.push(`- \`${imp.file}\`: ${imp.prev} -> ${imp.curr} (${imp.delta})`);
  }
}

console.log(lines.join('\n'));

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n\n`, 'utf8');
}

if (regressions.length > 0) {
  console.error(`\nFAIL: ${regressions.length} file(s) introduced new TypeScript errors above the baseline.`);
  process.exit(1);
}

console.log(`\n::warning::TypeScript advisory baseline: ${total} pre-existing errors remain (0 new regressions).`);
console.log('PASS: No new TypeScript errors introduced above baseline.');
process.exit(0);
