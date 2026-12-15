import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { filterVisibleCandidatePayments } from '../../lib/recruitmentLifecycle.ts';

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

test('Candidate portal payment, document, training, and letter read helpers use candidateSupabase session', () => {
  const apiSrc = readRel('src/careers/lib/api.ts');
  assert.ok(apiSrc.includes('async function getPreferredCandidateClient()'));
  for (const fnName of [
    'getMyDocuments',
    'getApplicationPayments',
    'getMyTraining',
    'getMyAppointmentLetter',
    'getMyPayments',
    'getMyAllAppointmentLetters',
  ]) {
    const startIdx = apiSrc.indexOf(`export async function ${fnName}(`);
    assert.ok(startIdx !== -1, `${fnName} must exist in src/careers/lib/api.ts`);
    const bodySlice = apiSrc.slice(startIdx, startIdx + 700);
    assert.ok(
      bodySlice.includes('getPreferredCandidateClient()'),
      `${fnName} must resolve candidateSupabase session via getPreferredCandidateClient() so RLS-protected rows load after login/payment`,
    );
  }
  const getMyPaymentsStart = apiSrc.indexOf('export async function getMyPayments(');
  const getMyPaymentsSlice = apiSrc.slice(getMyPaymentsStart, getMyPaymentsStart + 500);
  assert.ok(
    !getMyPaymentsSlice.includes('is_trashed'),
    'getMyPayments must not filter rms_applications by non-existent is_trashed column',
  );
});

test('Offline/manual reference payment creation is completely removed from frontend and blocked in DB RLS', () => {
  const apiSrc = readRel('src/careers/lib/api.ts');
  const migrationSrc = readRel('supabase/migrations/20261211100000_rms_revoke_candidate_direct_payment_insert.sql');
  assert.ok(!paymentsSrc.includes('Generate Offline Reference'), 'Payments UI must not render Generate Offline Reference');
  assert.ok(!paymentsSrc.includes('handleRegisterIntent'), 'Payments UI must not include offline reference handler');
  assert.ok(!paymentsSrc.includes('initiateApplicationPayment'), 'Payments UI must not import initiateApplicationPayment');
  assert.ok(!apiSrc.includes('initiateApplicationPayment'), 'api.ts must not expose client-side rms_payments insert helper');
  assert.ok(migrationSrc.includes('DROP POLICY IF EXISTS "rms_payments_insert_own" ON public.rms_payments;'));
  assert.ok(migrationSrc.includes('DROP POLICY IF EXISTS "rms_receipts_insert" ON public.rms_payment_receipts;'));
  assert.ok(migrationSrc.includes('REVOKE INSERT ON public.rms_payments FROM anon, authenticated;'));

  const lifecycleSrc = readRel('src/careers/lib/recruitmentLifecycle.ts');
  const myAppsSrc = readRel('src/careers/dashboard/MyApplications.tsx');
  assert.ok(lifecycleSrc.includes('!hasPaidAppFee'), 'Settled payment record must override legacy free snapshot');
  assert.ok(
    myAppsSrc.indexOf("primaryPayment?.status === 'success'") < myAppsSrc.indexOf("app.application_type_snapshot === 'free'"),
    'MyApplications must render settled Payment Successful chip before No Application Fee fallback',
  );
});

test('TC-08 onboarding_fee settlement SQL does not reference non-existent updated_at on rms_appointment_letters', () => {
  const onboardingIdx = serviceSrc.indexOf("if (paymentType === 'onboarding_fee')");
  assert.ok(onboardingIdx !== -1, 'Expected onboarding_fee branch in RmsPaymentService');
  const onboardingSlice = serviceSrc.slice(onboardingIdx, onboardingIdx + 320);
  assert.ok(onboardingSlice.includes('UPDATE public.rms_appointment_letters'));
  assert.ok(onboardingSlice.includes("SET onboarding_payment_status = 'completed'"));
  assert.ok(!onboardingSlice.includes('updated_at'), 'rms_appointment_letters has no updated_at column');
});

test('Candidate Payments filters uncharged initiated/pending order attempts from Payment Transaction History', () => {
  assert.ok(
    paymentsSrc.includes('filterVisibleCandidatePayments(payments)'),
    'Payments.tsx must filter payments via filterVisibleCandidatePayments',
  );
  assert.ok(
    paymentsSrc.includes('visiblePayments.length + pendingApps.length'),
    'Payments.tsx Total Records must count visiblePayments + pendingApps',
  );

  const afterRetrySuccess = filterVisibleCandidatePayments([
    { id: 'pay-2', application_id: 'app-1', payment_type: 'application_fee', status: 'success', amount: 350 },
    { id: 'pay-1', application_id: 'app-1', payment_type: 'application_fee', status: 'initiated', amount: 350 },
  ]);
  assert.equal(afterRetrySuccess.length, 1);
  assert.equal(afterRetrySuccess[0].id, 'pay-2');

  const abandonedOnly = filterVisibleCandidatePayments([
    { id: 'pay-1', application_id: 'app-1', payment_type: 'application_fee', status: 'initiated', amount: 350 },
    { id: 'pay-0', application_id: 'app-1', payment_type: 'application_fee', status: 'pending', amount: 350 },
  ]);
  assert.equal(abandonedOnly.length, 0);

  const withRealFailureAndSuccess = filterVisibleCandidatePayments([
    { id: 'pay-3', application_id: 'app-1', payment_type: 'application_fee', status: 'success', amount: 350 },
    { id: 'pay-2', application_id: 'app-1', payment_type: 'application_fee', status: 'failed', amount: 350 },
    { id: 'pay-1', application_id: 'app-1', payment_type: 'application_fee', status: 'initiated', amount: 350 },
  ]);
  assert.deepEqual(
    withRealFailureAndSuccess.map(p => p.id),
    ['pay-3', 'pay-2'],
  );
});
