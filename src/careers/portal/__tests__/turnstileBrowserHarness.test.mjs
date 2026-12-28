import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertLocalHarnessAllowed,
  createLocalAuthAndOtpTestController,
  LOCAL_TEST_SECRET,
} from '../../../../scripts/local-turnstile-test-harness.mjs';

test('1. Local browser test harness fails closed in staging, production, and ambiguous environments', () => {
  assert.throws(() => assertLocalHarnessAllowed({ NODE_ENV: 'production', APP_ENV: 'production' }), /prohibited in production/i);
  assert.throws(() => assertLocalHarnessAllowed({ NODE_ENV: 'staging', APP_ENV: 'staging' }), /prohibited in staging/i);
  assert.throws(
    () => assertLocalHarnessAllowed({ NODE_ENV: 'test', SUPABASE_URL: 'https://dmtetjahbxedugszztla.supabase.co' }),
    /prohibited in production/i,
  );
  assert.throws(() => assertLocalHarnessAllowed({}), /requires NODE_ENV=test/i);
  assert.doesNotThrow(() => assertLocalHarnessAllowed({ NODE_ENV: 'test', APP_ENV: 'development' }));
});

test('2. Controlled OTP harness enforces TurnstileGuard, single-use replay rejection, wrong OTP rejection, and zero WhatsApp sends', async (t) => {
  const compiledGuardPath = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'backend', 'dist', 'common', 'turnstile.guard.js');
  if (!fs.existsSync(compiledGuardPath)) {
    t.skip('Compiled backend TurnstileGuard (backend/dist/common/turnstile.guard.js) is not built in frontend-only workspace/CI');
    return;
  }
  const controller = createLocalAuthAndOtpTestController();

  // Missing or invalid Turnstile token must fail closed
  await assert.rejects(
    controller.handleEdgeRequest({ action: 'generateOtp', phone: '+919000099997', cfTurnstileToken: '' }),
    /verification failed/i,
  );
  await assert.rejects(
    controller.handleEdgeRequest({ action: 'generateOtp', phone: '+919000099997', cfTurnstileToken: 'XXXX.DUMMY.TOKEN.FAIL' }),
    /rejected/i,
  );

  // Valid dummy token passes TurnstileGuard with official test secret + generates in-memory OTP
  const token = 'XXXX.DUMMY.TOKEN.PASSED.unit.1';
  const genRes = await controller.handleEdgeRequest({
    action: 'generateOtp',
    phone: '+919000099997',
    cfTurnstileToken: token,
  });
  assert.equal(genRes.status, 200);
  assert.equal(genRes.body.success, true);
  assert.equal(controller.whatsappSendLog.length, 1);
  assert.equal(controller.whatsappSendLog[0].externalSent, false);

  // Replaying the same Turnstile token must be rejected
  await assert.rejects(
    controller.handleEdgeRequest({
      action: 'generateOtp',
      phone: '+919000099997',
      cfTurnstileToken: token,
    }),
    /already been used/i,
  );

  // Wrong OTP must fail
  const otp = controller.getLatestOtpForPhone('9000099997');
  assert.match(otp || '', /^\d{6}$/);
  const wrongRes = await controller.handleEdgeRequest({
    action: 'verifyOtp',
    phone: '+919000099997',
    token: '000000',
  });
  assert.equal(wrongRes.status, 400);
  assert.equal(wrongRes.body.success, false);

  // Valid OTP passes once and is consumed
  const okRes = await controller.handleEdgeRequest({
    action: 'verifyOtp',
    phone: '+919000099997',
    token: otp,
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.verified, true);
  assert.equal(okRes.body.loginEmail, '9000099997@maha-agri.test');

  const secondVerify = await controller.handleEdgeRequest({
    action: 'verifyOtp',
    phone: '+919000099997',
    token: otp,
  });
  assert.equal(secondVerify.status, 400);

  // Unauthenticated sendTemplate must fail 401; authenticated JWT succeeds without external send
  const unauthTpl = await controller.handleEdgeRequest({ action: 'sendTemplate', template: 'welcome' }, '');
  assert.equal(unauthTpl.status, 401);

  const authTpl = await controller.handleEdgeRequest(
    { action: 'sendTemplate', template: 'welcome' },
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.sig',
  );
  assert.equal(authTpl.status, 200);
  assert.equal(controller.welcomeAuditLog[0].externalSent, false);
  assert.equal(LOCAL_TEST_SECRET, '1x0000000000000000000000000000000AA');
});
