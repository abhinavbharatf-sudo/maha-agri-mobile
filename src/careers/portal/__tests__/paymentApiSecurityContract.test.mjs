import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function readRel(relPath) {
  return fs.readFileSync(path.resolve(projectRoot, relPath), 'utf8');
}

const controllerSrc = readRel('backend/src/modules/integration/controllers/rms-payment.controller.ts');
const serviceSrc = readRel('backend/src/modules/integration/services/rms-payment.service.ts');
const guardSrc = readRel('backend/src/modules/integration/guards/supabase-jwt-auth.guard.ts');
const paymentsSrc = readRel('src/careers/dashboard/Payments.tsx');
const step4Src = readRel('src/careers/portal/steps/Step4Confirmation.tsx');
const lettersSrc = readRel('src/careers/dashboard/AppointmentLetters.tsx');

test('RMS Payment Controller enforces per-route JWT guard on /orders and /verify while keeping /webhooks HMAC-only', () => {
  const normalizedController = controllerSrc.replace(/\r\n/g, '\n');
  assert.ok(normalizedController.includes("@Post('orders')\n  @UseGuards(SupabaseJwtAuthGuard)"));
  assert.ok(normalizedController.includes("@Post('verify')\n  @UseGuards(SupabaseJwtAuthGuard)"));
  // Ensure class-level @UseGuards does not block Razorpay webhooks
  const controllerDeclIdx = controllerSrc.indexOf("@Controller('api/v1/integration/rms/payment')");
  const exportClassIdx = controllerSrc.indexOf('export class RmsPaymentController');
  const classHeader = controllerSrc.slice(controllerDeclIdx, exportClassIdx);
  assert.ok(!classHeader.includes('@UseGuards('), 'Controller class-level @UseGuards would block Razorpay webhook callbacks');
  assert.ok(controllerSrc.includes('authUserId: user?.sub || user?.id'));
});

test('SupabaseJwtAuthGuard validates HS256 timingSafeEqual signatures and exp claim without bypass', () => {
  assert.ok(guardSrc.includes("if (header.alg !== 'HS256')"));
  assert.ok(guardSrc.includes('crypto.timingSafeEqual(providedSig, expectedSig)'));
  assert.ok(guardSrc.includes('nowSec >= payload.exp'));
  assert.ok(guardSrc.includes('!payload.sub'));
});

test('RmsPaymentService rejects sandbox fallbacks, sig_test bypasses, supports Cashfree HMAC/PG verify, and enforces ownership', () => {
  const cashfreeAdapterSrc = readRel('backend/src/modules/integration/adapters/payment/cashfree-payment.adapter.ts');
  const checkoutHelperSrc = readRel('src/careers/lib/cashfreeCheckout.ts');
  assert.ok(!serviceSrc.includes('sandbox_secret_key'));
  assert.ok(!serviceSrc.includes('rzp_test_sandbox_key'));
  assert.ok(!serviceSrc.includes('RAZORPAY_SANDBOX_BYPASS'));
  assert.ok(!serviceSrc.includes("startsWith('sig_test')"));
  assert.ok(!serviceSrc.includes('authoritativeFee = 500'));
  assert.ok(serviceSrc.includes('crypto.timingSafeEqual'));
  assert.ok(serviceSrc.includes('row.candidate_user_id !== params.authUserId'));
  assert.ok(serviceSrc.includes('allowVariableAmount: true'));
  assert.ok(serviceSrc.includes("x-webhook-signature"));
  assert.ok(cashfreeAdapterSrc.includes('FIXED_EDP_FEE_INR = 2068'));
  assert.ok(cashfreeAdapterSrc.includes('params.allowVariableAmount === true'));
  assert.ok(checkoutHelperSrc.includes('getCandidatePaymentAuthHeaders'));
  assert.ok(checkoutHelperSrc.includes('!authHeaders.Authorization'));
});

test('All Careers frontend payment callers attach JWT Authorization Bearer headers via getCandidatePaymentAuthHeaders', () => {
  for (const [name, src] of [
    ['Payments.tsx', paymentsSrc],
    ['Step4Confirmation.tsx', step4Src],
    ['AppointmentLetters.tsx', lettersSrc],
  ]) {
    assert.ok(src.includes('getCandidatePaymentAuthHeaders'), `${name} must use getCandidatePaymentAuthHeaders()`);
    assert.ok(src.includes('!authHeaders.Authorization'), `${name} must fail closed when auth session is missing`);
  }
  assert.ok(paymentsSrc.includes("app.status === 'onboarding_pending' ? 'onboarding_fee' : 'application_fee'"));
});
