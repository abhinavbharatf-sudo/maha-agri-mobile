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

  test('Edge Function whatsapp/index.ts secures OTP randomness, Turnstile siteverify, redacts PII logs, and enforces sendTemplate caller auth', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
    assert.ok(edgeSrc.includes('function generateSecureOtpCode()'));
    assert.ok(edgeSrc.includes('crypto.getRandomValues'));
    assert.ok(edgeSrc.includes('async function verifyTurnstileOnEdge'));
    assert.ok(edgeSrc.includes('challenges.cloudflare.com/turnstile/v0/siteverify'));
    assert.ok(!edgeSrc.includes('JSON.stringify(verifyResult)'));

    const sendIdx = edgeSrc.indexOf('if (payload.action === "sendTemplate")');
    assert.notEqual(sendIdx, -1);
    const nextActionIdx = edgeSrc.indexOf('if (payload.action === "issueLetterSigningOtp")', sendIdx);
    const sendBlock = edgeSrc.slice(sendIdx, nextActionIdx);
    assert.ok(sendBlock.includes('Bearer authentication token required.'));
    assert.ok(sendBlock.includes('supabase.auth.getUser(token)'));
    assert.ok(sendBlock.includes('status: 403'));
  });

  test('Frontend WhatsApp dispatchers pass active session Bearer token for sendTemplate calls and support Turnstile OTP token', () => {
    const wsSvc = readRel('src/services/whatsappService.ts');
    assert.ok(!wsSvc.includes('VITE_WHATSAPP_API_TOKEN'));
    assert.ok(wsSvc.includes('Authorization: `Bearer ${sessionToken}`'));

    const whatapi = readRel('src/services/whatapi.ts');
    assert.ok(whatapi.includes("body.action === 'sendTemplate'"));
    assert.ok(whatapi.includes('Authorization: `Bearer ${authToken}`'));
    assert.ok(whatapi.includes('cfTurnstileToken'));
  });

  test('Frontend auth flows integrate Turnstile Managed + Interaction-only widget', () => {
    const widget = readRel('src/components/security/TurnstileWidget.tsx');
    assert.ok(widget.includes("appearance: 'interaction-only'"));
    assert.ok(widget.includes("size: 'flexible'"));
    assert.ok(widget.includes("theme: 'auto'"));

    const otpModal = readRel('src/careers/components/OTPLoginModal.tsx');
    assert.ok(otpModal.includes('TurnstileWidget'));
    assert.ok(otpModal.includes('action="otp_login"'));

    const authPage = readRel('src/modules/auth/pages/AuthPage.tsx');
    assert.ok(authPage.includes('TurnstileWidget'));
    assert.ok(authPage.includes('action="staff_login"'));
  });

  test('NestJS app.module.ts and main.ts enforce GlobalJwtAuthGuard, RolesGuard, TurnstileGuard, AllExceptionsFilter, strict CORS, headers, and rate limits', () => {
    const appMod = readRel('backend/src/app.module.ts');
    assert.ok(appMod.includes('GlobalJwtAuthGuard'));
    assert.ok(appMod.includes('RolesGuard'));
    assert.ok(appMod.includes('TurnstileGuard'));

    const mainTs = readRel('backend/src/main.ts');
    assert.ok(!mainTs.includes("origin: '*'"));
    assert.ok(mainTs.includes('AllExceptionsFilter'));
    assert.ok(mainTs.includes('securityHeadersMiddleware'));
    assert.ok(mainTs.includes('createRateLimitMiddleware'));
    assert.ok(mainTs.includes('isOriginAllowed'));
  });
});
