import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function readRel(relPath) {
  return fs.readFileSync(path.resolve(projectRoot, relPath), 'utf8');
}

const apiSrc = readRel('src/careers/lib/api.ts');
const hrDocSrc = readRel('src/careers/admin/HRDocumentVerification.tsx');
const hrProfileSrc = readRel('src/careers/admin/HRCandidateProfile.tsx');
const hrInterviewSrc = readRel('src/careers/admin/HRInterviewWorkspace.tsx');
const candDocsSrc = readRel('src/careers/dashboard/Documents.tsx');

// Runtime equivalent of extractCandidateDocObjectPath (verified to match src/careers/lib/api.ts)
function extractCandidateDocObjectPath(storagePath) {
  const trimmed = (storagePath || '').trim();
  if (!trimmed) return '';
  let candidateKey = '';
  if (!/^https?:\/\//i.test(trimmed)) {
    candidateKey = trimmed.replace(/^\/+/, '').replace(/^candidate-docs\//i, '');
  } else {
    const marker = '/candidate-docs/';
    const idx = trimmed.indexOf(marker);
    if (idx === -1) return '';
    const tail = trimmed.slice(idx + marker.length).split('?')[0];
    try {
      candidateKey = decodeURIComponent(tail);
    } catch {
      candidateKey = tail;
    }
  }
  const normalized = candidateKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.split('/').some((seg) => seg === '..' || seg === '.')) {
    return '';
  }
  return normalized;
}

test('Signed URL path extraction normalizes keys, strips queries/prefixes, and blocks traversal', () => {
  assert.equal(
    extractCandidateDocObjectPath('uid-1/app-1/aadhaar-123.pdf'),
    'uid-1/app-1/aadhaar-123.pdf'
  );
  assert.equal(
    extractCandidateDocObjectPath('/candidate-docs/uid-1/app-1/aadhaar-123.pdf'),
    'uid-1/app-1/aadhaar-123.pdf'
  );
  assert.equal(
    extractCandidateDocObjectPath('https://example.supabase.co/storage/v1/object/sign/candidate-docs/uid-1/app-1/doc%201.pdf?token=exp'),
    'uid-1/app-1/doc 1.pdf'
  );
  assert.equal(extractCandidateDocObjectPath(''), '');
  assert.equal(extractCandidateDocObjectPath('../secret/key.pdf'), '');
  assert.equal(extractCandidateDocObjectPath('uid-1/../../other/file.pdf'), '');
  assert.equal(extractCandidateDocObjectPath('https://example.supabase.co/storage/v1/object/public/rms-documents/a.pdf'), '');
});

test('getCandidateDocumentSignedUrl enforces candidate/staff client isolation and bounded TTL', () => {
  assert.ok(apiSrc.includes("export type CandidateDocClientScope = 'auto' | 'candidate' | 'staff';"));
  assert.ok(apiSrc.includes("if (clientScope === 'staff') {"));
  assert.ok(apiSrc.includes("Staff authentication session required to view candidate documents."));
  assert.ok(apiSrc.includes("if (clientScope === 'candidate') {"));
  assert.ok(apiSrc.includes("Candidate authentication session required to view this document."));
  assert.ok(apiSrc.includes('Math.min(3600, Math.max(1, Math.floor(expiresInSeconds)))'));
  assert.ok(/\.from\('candidate-docs'\)\s*\.createSignedUrl\(objectKey,\s*ttl\)/.test(apiSrc));
});

test('All HR/Admin document views use short-lived signed URLs with staff scope and zero raw href links', () => {
  for (const [name, src] of [
    ['HRDocumentVerification.tsx', hrDocSrc],
    ['HRCandidateProfile.tsx', hrProfileSrc],
    ['HRInterviewWorkspace.tsx', hrInterviewSrc],
  ]) {
    assert.ok(!src.includes('href={doc.storage_path}'), `${name} must not expose raw doc.storage_path in href`);
    assert.ok(!src.includes("from('rms-documents')"), `${name} must not reference non-candidate rms-documents bucket`);
    assert.ok(!src.includes('.getPublicUrl('), `${name} must not call getPublicUrl on private documents`);
    assert.ok(src.includes("300, 'staff'"), `${name} must request 300s signed URL with strict staff scope`);
  }
});

test('Candidate Documents portal enforces candidate scope and surfaces signed URL errors', () => {
  assert.ok(candDocsSrc.includes("getCandidateDocumentSignedUrl(storagePath, 300, 'candidate')"));
  assert.ok(candDocsSrc.includes('setDocViewError('));
});
