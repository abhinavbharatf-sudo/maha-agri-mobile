import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function readRel(relPath) {
  return fs.readFileSync(path.resolve(projectRoot, relPath), 'utf8');
}

const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
const aptLettersSrc = readRel('src/careers/dashboard/AppointmentLetters.tsx');
const libApiSrc = readRel('src/careers/lib/api.ts');

test('Edge Function whatsapp/issueLetterSigningOtp enforces Bearer auth, UUID validation, and service_role RPC', () => {
  assert.ok(edgeSrc.includes('if (payload.action === "issueLetterSigningOtp")'));
  assert.ok(edgeSrc.includes('/^Bearer\\s+(.+)$/i'));
  assert.ok(edgeSrc.includes('status: 401'));
  assert.ok(edgeSrc.includes('supabase.auth.getUser(token)'));
  assert.ok(edgeSrc.includes('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLetterId)'));
  assert.ok(edgeSrc.includes('supabase.rpc("rms_issue_letter_signing_otp"'));
  assert.ok(edgeSrc.includes('p_caller_user_id: user.id'));
});

test('Edge Function whatsapp/issueLetterSigningOtp fails closed (502) on delivery error and never leaks plaintext OTP', () => {
  const idx = edgeSrc.indexOf('if (payload.action === "issueLetterSigningOtp")');
  const nextActionIdx = edgeSrc.indexOf('if (payload.action === "deliveryWebhook")', idx);
  const handlerBlock = nextActionIdx !== -1 ? edgeSrc.slice(idx, nextActionIdx) : edgeSrc.slice(idx);
  assert.ok(handlerBlock.includes('status: 502'));
  assert.ok(handlerBlock.includes('WHATSAPP_DELIVERY_FAILED'));
  assert.ok(!handlerBlock.includes('delivery_error'), 'Must not return HTTP 200 success when WhatsApp delivery fails');
  assert.ok(handlerBlock.includes('masked_mobile: maskedMobile'));

  const responseMarker = '// Never return plaintext OTP in HTTP response';
  const respIdx = handlerBlock.indexOf(responseMarker);
  assert.ok(respIdx !== -1);
  const respSlice = handlerBlock.slice(respIdx);
  assert.ok(!respSlice.includes('otp_code'), 'HTTP response payload must never include plaintext otp_code');
});

test('AppointmentLetters client enforces server challengeId, OTP expiry check, and removes sessionStorage OTP', () => {
  assert.ok(aptLettersSrc.includes("action: 'issueLetterSigningOtp'"));
  assert.ok(aptLettersSrc.includes('letter_id: signingLetter.id'));
  assert.ok(aptLettersSrc.includes('if (!challengeId)'));
  assert.ok(aptLettersSrc.includes('otpExpiresAt && new Date(otpExpiresAt).getTime() <= Date.now()'));
  assert.ok(!aptLettersSrc.includes('maha_sign_otp'));
  assert.ok(!aptLettersSrc.includes('sessionStorage'));
  assert.ok(libApiSrc.includes('p_challenge_id: challengeId || null'));
});

test('Edge Function verifyOtp issues synthetic @maha-agri.test loginEmail safely without overwriting non-synthetic emails', () => {
  assert.ok(edgeSrc.includes('defaultSyntheticEmail'));
  assert.ok(edgeSrc.includes('isSyntheticAuthEmail'));
  assert.ok(edgeSrc.includes('canUseSyntheticEmail'));
  assert.ok(edgeSrc.includes('email_confirm: true'));
  assert.ok(edgeSrc.includes('phone_confirm: true'));
  assert.ok(edgeSrc.includes('loginEmail,'));

  const authCtxSrc = readRel('src/careers/lib/CandidateAuthContext.tsx');
  assert.ok(authCtxSrc.includes('verifyRes.loginEmail'));
  assert.ok(authCtxSrc.includes("sess.user.email.endsWith('@maha-agri.test')"));
});
