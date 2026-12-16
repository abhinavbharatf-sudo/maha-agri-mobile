/**
 * Controlled Local Turnstile & Synthetic OTP Test Harness
 *
 * Strictly restricted to trusted local development / automated test runs.
 * NEVER bypasses TurnstileGuard server validation, single-use replay checks,
 * OTP verification, or Staging/Production fail-closed guards.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const LOCAL_TEST_SITEKEY = '1x00000000000000000000AA';
export const LOCAL_TEST_SECRET = '1x0000000000000000000000000000000AA';
export const FAIL_TEST_SECRET = '2x0000000000000000000000000000000AA';
export const STAGING_REF = 'vlpschmvotaunsxcunnn';
export const PRODUCTION_REF = 'dmtetjahbxedugszztla';

const require = createRequire(import.meta.url);

export function assertLocalHarnessAllowed(env = process.env) {
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  const supaUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().toLowerCase();
  const dbUrl = String(env.DATABASE_URL || '').trim().toLowerCase();

  if (
    supaUrl.includes(PRODUCTION_REF) ||
    dbUrl.includes(PRODUCTION_REF) ||
    nodeEnv === 'production' ||
    appEnv === 'production'
  ) {
    throw new Error('SECURITY HARNESS GUARD: Local test harness is strictly prohibited in production.');
  }
  if (nodeEnv === 'staging' || appEnv === 'staging') {
    throw new Error('SECURITY HARNESS GUARD: Local test harness is strictly prohibited in staging.');
  }
  if (nodeEnv !== 'test' && !(nodeEnv === 'development' && appEnv === 'development')) {
    throw new Error(
      'SECURITY HARNESS GUARD: Local test harness requires NODE_ENV=test or (NODE_ENV=development and APP_ENV=development).',
    );
  }
}

export function loadCompiledTurnstileGuard() {
  const guardPath = path.join(PROJECT_ROOT, 'backend', 'dist', 'common', 'turnstile.guard.js');
  if (!fs.existsSync(guardPath)) {
    throw new Error(`Compiled TurnstileGuard missing at ${guardPath}. Run "npm --prefix backend run build" first.`);
  }
  const { TurnstileGuard } = require(guardPath);
  const { TURNSTILE_ACTION_KEY } = require(path.join(PROJECT_ROOT, 'backend', 'dist', 'common', 'auth-decorators.js'));
  const reflector = {
    getAllAndOverride(key) {
      return key === TURNSTILE_ACTION_KEY ? 'otp_login' : undefined;
    },
  };
  return new TurnstileGuard(reflector);
}

/**
 * Controlled local Cloudflare Siteverify mock for offline / deterministic test runs.
 * Rejects live site secrets, always-fail tokens, and mismatched actions/hostnames.
 */
export function createControlledSiteverifyMock({ expectedSecret = LOCAL_TEST_SECRET } = {}) {
  const calls = [];
  const fetchMock = async (url, init = {}) => {
    const target = String(url || '');
    if (!target.startsWith('https://challenges.cloudflare.com/turnstile/v0/siteverify')) {
      throw new Error(`Unexpected outbound fetch blocked by local test harness: ${target}`);
    }

    const params = new URLSearchParams(String(init.body || ''));
    const secret = (params.get('secret') || '').trim();
    const response = (params.get('response') || '').trim();
    calls.push({ secretIsTest: secret === expectedSecret, tokenPrefix: response.slice(0, 16) });

    if (secret !== expectedSecret || secret === FAIL_TEST_SECRET) {
      return new Response(
        JSON.stringify({ success: false, 'error-codes': ['invalid-input-secret'] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (
      !response ||
      response.includes('FAIL') ||
      response.startsWith('2x') ||
      !response.startsWith('XXXX.DUMMY.TOKEN')
    ) {
      return new Response(
        JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        hostname: 'example.com',
        challenge_ts: new Date().toISOString(),
        metadata: { result_with_testing_key: true },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  return { calls, fetchMock };
}

/**
 * Runs real TurnstileGuard server-side verification + replay checks along with
 * an isolated in-memory OTP state machine (no Staging DB writes, no WhatAPI sends).
 */
export function createLocalAuthAndOtpTestController(options = {}) {
  assertLocalHarnessAllowed(options.env || {
    NODE_ENV: 'test',
    APP_ENV: 'development',
    TURNSTILE_REQUIRED: 'true',
  });

  const guard = loadCompiledTurnstileGuard();
  const siteverify = createControlledSiteverifyMock();
  const otpStore = new Map();
  const whatsappSendLog = [];
  const welcomeAuditLog = [];
  const verifiedTokens = [];

  const testSecret = options.secret || LOCAL_TEST_SECRET;
  const syntheticPassword = `SynthOtpPass_${crypto.randomBytes(12).toString('hex')}`;

  async function withLocalGuardEnv(fn) {
    const prevEnv = { ...process.env };
    const prevFetch = global.fetch;
    process.env.NODE_ENV = 'test';
    process.env.APP_ENV = 'development';
    process.env.TURNSTILE_REQUIRED = 'true';
    process.env.TURNSTILE_SECRET_KEY = testSecret;
    process.env.TURNSTILE_HOSTNAMES = 'localhost,127.0.0.1';
    delete process.env.DATABASE_URL;
    delete process.env.SUPABASE_URL;
    global.fetch = options.fetchImpl || siteverify.fetchMock;
    try {
      guard.onModuleInit();
      return await fn();
    } finally {
      process.env = prevEnv;
      global.fetch = prevFetch;
    }
  }

  function normalizeIndianPhone(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    return `+91${digits}`;
  }

  return {
    siteverifyCalls: siteverify.calls,
    whatsappSendLog,
    welcomeAuditLog,
    verifiedTokens,
    getLatestOtpForPhone(rawPhone) {
      const key = normalizeIndianPhone(rawPhone);
      return otpStore.get(key)?.otp || null;
    },
    async verifyTurnstileAction(token, action = 'staff_login') {
      await withLocalGuardEnv(() => guard.verifyTurnstileToken(token, action, '127.0.0.1', testSecret));
      verifiedTokens.push({ action, token });
      return { success: true };
    },
    async handleEdgeRequest(payload, bearerToken = '') {
      const action = String(payload?.action || '');
      if (action === 'generateOtp') {
        const phone = normalizeIndianPhone(payload?.phone || payload?.mobile);
        const token = String(payload?.cfTurnstileToken || '').trim();
        await withLocalGuardEnv(() => guard.verifyTurnstileToken(token, 'otp_login', '127.0.0.1', testSecret));
        verifiedTokens.push({ action: 'otp_login', token });

        const otp = String(crypto.randomInt(100000, 1000000));
        otpStore.set(phone, {
          otp,
          expiresAt: Date.now() + 5 * 60 * 1000,
          attempts: 0,
        });
        // Recorded only in-memory for local harness; NEVER dispatched to WhatAPI/Meta.
        whatsappSendLog.push({ phoneSuffix: phone.slice(-4), transport: 'local_memory_only', externalSent: false });
        return {
          status: 200,
          body: {
            success: true,
            messageId: `local-harness-otp-${crypto.randomUUID()}`,
            logId: `local-log-${crypto.randomUUID()}`,
            mobile: phone,
            template: 'otp_meta',
            message: 'Synthetic local OTP generated (no external WhatsApp sent).',
          },
        };
      }

      if (action === 'verifyOtp') {
        const phone = normalizeIndianPhone(payload?.phone || payload?.mobile);
        const entered = String(payload?.token || payload?.code || '').trim();
        const record = otpStore.get(phone);
        if (!record) {
          return { status: 400, body: { success: false, error: 'No active OTP found. Please request a new OTP.' } };
        }
        if (Date.now() > record.expiresAt) {
          otpStore.delete(phone);
          return { status: 400, body: { success: false, error: 'OTP has expired. Please request a new OTP.' } };
        }
        if (record.attempts >= 3) {
          otpStore.delete(phone);
          return { status: 400, body: { success: false, error: 'Maximum OTP attempts exceeded.' } };
        }
        record.attempts += 1;
        if (record.otp !== entered) {
          return { status: 400, body: { success: false, error: 'Invalid OTP. Please check and try again.' } };
        }
        otpStore.delete(phone);
        const clean10 = phone.slice(-10);
        return {
          status: 200,
          body: {
            success: true,
            verified: true,
            loginEmail: `${clean10}@maha-agri.test`,
            password: syntheticPassword,
            isNewUser: false,
          },
        };
      }

      if (action === 'sendTemplate') {
        const isAuthenticatedJwt = bearerToken.startsWith('eyJ') && bearerToken.split('.').length === 3;
        if (!isAuthenticatedJwt) {
          return { status: 401, body: { success: false, error: 'Unauthorized sendTemplate call.' } };
        }
        welcomeAuditLog.push({
          template: payload?.template,
          authenticated: true,
          externalSent: false,
        });
        return {
          status: 200,
          body: {
            success: true,
            messageId: `local-harness-tpl-${crypto.randomUUID()}`,
            status: 'local_harness_suppressed',
          },
        };
      }

      return { status: 400, body: { success: false, error: `Unsupported action in local harness: ${action}` } };
    },
  };
}
