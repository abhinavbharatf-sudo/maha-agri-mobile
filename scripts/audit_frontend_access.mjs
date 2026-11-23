import fs from 'fs';
import path from 'path';

function scanDir(dir, results = []) {
  const files = fs.readdirSync(dir);
  for (const f of files) {
    const full = path.join(dir, f);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      scanDir(full, results);
    } else if (f.endsWith('.ts') || f.endsWith('.tsx') || f.endsWith('.js') || f.endsWith('.mjs')) {
      const content = fs.readFileSync(full, 'utf8');
      
      // Match .from('...')
      const fromRegex = /\.from(?:<[^>]+>)?\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*(?:as\s+never)?\)/g;
      let match;
      while ((match = fromRegex.exec(content)) !== null) {
        const tableName = match[1];
        // Look ahead 200 chars to detect operations: select, insert, update, delete, upsert
        const lookahead = content.slice(match.index, match.index + 250);
        const ops = [];
        if (/\.select\b/.test(lookahead)) ops.push('SELECT');
        if (/\.insert\b/.test(lookahead)) ops.push('INSERT');
        if (/\.update\b/.test(lookahead)) ops.push('UPDATE');
        if (/\.delete\b/.test(lookahead)) ops.push('DELETE');
        if (/\.upsert\b/.test(lookahead)) ops.push('UPSERT');
        
        results.push({
          type: 'from',
          name: tableName,
          ops: ops.length > 0 ? ops : ['UNKNOWN'],
          file: path.relative(process.cwd(), full).replace(/\\/g, '/')
        });
      }

      // Match .rpc('...')
      const rpcRegex = /\.rpc(?:<[^>]+>)?\(\s*['"]([a-zA-Z0-9_-]+)['"]/g;
      while ((match = rpcRegex.exec(content)) !== null) {
        results.push({
          type: 'rpc',
          name: match[1],
          file: path.relative(process.cwd(), full).replace(/\\/g, '/')
        });
      }

      // Match .storage.from('...')
      const storageRegex = /\.storage\.from\(\s*['"]([a-zA-Z0-9_-]+)['"]/g;
      while ((match = storageRegex.exec(content)) !== null) {
        results.push({
          type: 'storage',
          name: match[1],
          file: path.relative(process.cwd(), full).replace(/\\/g, '/')
        });
      }
    }
  }
  return results;
}

const entries = scanDir('project/src');

const tables = {};
const rpcs = {};
const storages = {};

for (const e of entries) {
  if (e.type === 'from') {
    if (!tables[e.name]) tables[e.name] = { files: new Set(), ops: new Set() };
    tables[e.name].files.add(e.file);
    for (const op of e.ops) tables[e.name].ops.add(op);
  } else if (e.type === 'rpc') {
    if (!rpcs[e.name]) rpcs[e.name] = new Set();
    rpcs[e.name].add(e.file);
  } else if (e.type === 'storage') {
    if (!storages[e.name]) storages[e.name] = new Set();
    storages[e.name].add(e.file);
  }
}

console.log('================================================================================');
console.log('1. FRONTEND SUPABASE TABLE QUERIES (.from)');
console.log('================================================================================');
for (const [tbl, info] of Object.entries(tables).sort((a,b) => a[0].localeCompare(b[0]))) {
  console.log(`\nTable: [${tbl}]`);
  console.log(`  Operations: ${Array.from(info.ops).join(', ')}`);
  console.log(`  Accessed in (${info.files.size} files):`);
  for (const f of info.files) console.log(`    - ${f}`);
}

console.log('\n================================================================================');
console.log('2. FRONTEND RPC INVOCATIONS (.rpc)');
console.log('================================================================================');
for (const [rpcName, files] of Object.entries(rpcs).sort((a,b) => a[0].localeCompare(b[0]))) {
  console.log(`\nRPC: [${rpcName}]`);
  console.log(`  Invoked in (${files.size} files):`);
  for (const f of files) console.log(`    - ${f}`);
}

console.log('\n================================================================================');
console.log('3. FRONTEND STORAGE BUCKET ACCESS (.storage.from)');
console.log('================================================================================');
for (const [bucket, files] of Object.entries(storages).sort((a,b) => a[0].localeCompare(b[0]))) {
  console.log(`\nBucket: [${bucket}]`);
  console.log(`  Accessed in (${files.size} files):`);
  for (const f of files) console.log(`    - ${f}`);
}
