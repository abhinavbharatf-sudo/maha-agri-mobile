import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../../../..');
const require = createRequire(import.meta.url);
const ts = require(path.resolve(projectRoot, 'node_modules/typescript'));

function loadSecurityModule() {
  const secPath = path.resolve(projectRoot, 'src/lib/utils/security.ts');
  const source = fs.readFileSync(secPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new vm.Script(`(function(exports, module, URL){ ${transpiled} })`).runInThisContext();
  fn(mod.exports, mod, URL);
  return mod.exports;
}

describe('Application Security Remediation Safeguards', () => {
  const security = loadSecurityModule();

  test('safeExternalHttpUrl blocks javascript:, data:, vbscript:, and protocol-relative URLs', () => {
    assert.strictEqual(security.safeExternalHttpUrl('javascript:alert(1)'), undefined);
    assert.strictEqual(security.safeExternalHttpUrl('DATA:text/html,<script>alert(1)</script>'), undefined);
    assert.strictEqual(security.safeExternalHttpUrl('vbscript:msgbox(1)'), undefined);
    assert.strictEqual(security.safeExternalHttpUrl('//evil.example/phish'), undefined);
    assert.strictEqual(security.safeExternalHttpUrl('  '), undefined);
  });

  test('safeExternalHttpUrl permits valid http/https links and opt-in relative paths', () => {
    assert.strictEqual(
      security.safeExternalHttpUrl('https://meet.google.com/abc-defg-hij'),
      'https://meet.google.com/abc-defg-hij',
    );
    assert.strictEqual(
      security.safeExternalHttpUrl('http://localhost:4000/docs/test.pdf'),
      'http://localhost:4000/docs/test.pdf',
    );
    assert.strictEqual(security.safeExternalHttpUrl('/verify/DOC-123'), undefined);
    assert.strictEqual(
      security.safeExternalHttpUrl('/verify/DOC-123', { allowRelative: true }),
      '/verify/DOC-123',
    );
  });

  test('validateDocumentUpload rejects invalid extensions, bad MIME types, empty/oversized files, and sanitizes traversal names', () => {
    const htmlAttack = security.validateDocumentUpload({
      name: '../../payload.html',
      type: 'text/html',
      size: 200,
    });
    assert.strictEqual(htmlAttack.valid, false);

    const oversized = security.validateDocumentUpload({
      name: 'certificate.pdf',
      type: 'application/pdf',
      size: 10 * 1024 * 1024 + 1,
    });
    assert.strictEqual(oversized.valid, false);

    const empty = security.validateDocumentUpload({
      name: 'certificate.pdf',
      type: 'application/pdf',
      size: 0,
    });
    assert.strictEqual(empty.valid, false);

    const valid = security.validateDocumentUpload({
      name: '../my<cert> final.pdf',
      type: 'application/pdf',
      size: 1024 * 512,
    });
    assert.strictEqual(valid.valid, true);
    assert.strictEqual(valid.safeExtension, 'pdf');
    assert.strictEqual(valid.sanitizedName, 'my_cert__final.pdf');
  });

  test('maskPhoneForLog hides leading digits', () => {
    assert.strictEqual(security.maskPhoneForLog('+919876543210'), '***3210');
    assert.strictEqual(security.maskPhoneForLog('12'), '***');
  });

  test('Hardcoded Admin@123 fallback removed from CRM API and live fallback auth disabled in AuthContext', () => {
    const crmApi = fs.readFileSync(path.resolve(projectRoot, 'src/crm/lib/api.ts'), 'utf8');
    assert.strictEqual(crmApi.includes('Admin@123'), false, 'Hardcoded Admin@123 must not remain in src/crm/lib/api.ts');

    const authCtx = fs.readFileSync(path.resolve(projectRoot, 'src/lib/auth/AuthContext.tsx'), 'utf8');
    assert.match(authCtx, /if\s*\(\s*isLiveSupabaseEnv\s*\)\s*\{[\s\S]*?return\s+false;/);

    const guards = fs.readFileSync(path.resolve(projectRoot, 'src/lib/auth/guards.tsx'), 'utf8');
    assert.match(guards, /hasPermission\(\s*permissions\s*,\s*permission\s*\)/);
  });

  test('CandidateAuthContext removes premature setVerifiedMobile call prior to OTP verification', () => {
    const candAuth = fs.readFileSync(path.resolve(projectRoot, 'src/careers/lib/CandidateAuthContext.tsx'), 'utf8');
    const verifyStart = candAuth.indexOf('const verifyOtp = useCallback');
    const verifyCustomIdx = candAuth.indexOf('verifyCustomOtp(', verifyStart);
    const setMobilePreIdx = candAuth.slice(verifyStart, verifyCustomIdx).indexOf('setVerifiedMobile(');
    assert.strictEqual(setMobilePreIdx, -1, 'setVerifiedMobile must not be called before verifyCustomOtp');
  });
});
