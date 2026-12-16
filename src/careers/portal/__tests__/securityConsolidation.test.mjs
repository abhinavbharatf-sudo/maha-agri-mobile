import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readRel = (relPath) => fs.readFileSync(path.resolve(projectRoot, relPath), 'utf8');

describe('Consolidated Security Hardening Contracts', () => {
  test('Demo staff auth and AGRIDOOT simulation require DEV + explicit opt-in flags', () => {
    const provider = readRel('src/modules/auth/providers/SupabaseAuthProvider.ts');
    assert.ok(provider.includes('import.meta.env.DEV === true'));
    assert.ok(provider.includes("import.meta.env.VITE_ENABLE_DEMO_AUTH === 'true'"));

    const agridoot = readRel('src/modules/agridoot/MahaAgridootFieldApp.tsx');
    assert.ok(agridoot.includes("import.meta.env.VITE_ENABLE_AGRIDOOT_DEMO_MODE === 'true'"));
  });

  test('Edge Function whatsapp/index.ts secures OTP randomness, redacts PII logs, and enforces sendTemplate caller auth', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
    assert.ok(edgeSrc.includes('function generateSecureOtpCode()'));
    assert.ok(edgeSrc.includes('crypto.getRandomValues'));
    assert.ok(!edgeSrc.includes('JSON.stringify(verifyResult)'));

    const sendIdx = edgeSrc.indexOf('if (payload.action === "sendTemplate")');
    assert.notEqual(sendIdx, -1);
    const nextActionIdx = edgeSrc.indexOf('if (payload.action === "issueLetterSigningOtp")', sendIdx);
    const sendBlock = edgeSrc.slice(sendIdx, nextActionIdx);
    assert.ok(sendBlock.includes('Bearer authentication token required.'));
    assert.ok(sendBlock.includes('supabase.auth.getUser(token)'));
    assert.ok(sendBlock.includes('status: 403'));
  });

  test('Frontend WhatsApp dispatchers pass active session Bearer token for sendTemplate calls', () => {
    const wsSvc = readRel('src/services/whatsappService.ts');
    assert.ok(!wsSvc.includes('VITE_WHATSAPP_API_TOKEN'));
    assert.ok(wsSvc.includes('Authorization: `Bearer ${sessionToken}`'));

    const whatapi = readRel('src/services/whatapi.ts');
    assert.ok(whatapi.includes("body.action === 'sendTemplate'"));
    assert.ok(whatapi.includes('Authorization: `Bearer ${authToken}`'));
  });

  test('NestJS main.ts removes wildcard CORS and wires security headers + rate limiting', () => {
    const mainTs = readRel('backend/src/main.ts');
    assert.ok(!mainTs.includes("origin: '*'"));
    assert.ok(mainTs.includes('securityHeadersMiddleware'));
    assert.ok(mainTs.includes('createRateLimitMiddleware'));
    assert.ok(mainTs.includes('isOriginAllowed'));
  });
});
