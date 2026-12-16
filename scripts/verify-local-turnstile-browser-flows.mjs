/**
 * Standalone Automated Local Browser E2E Verification for Turnstile + OTP Flows
 *
 * Verifies in headless Chromium against the live Vite dev server (development mode):
 *   1. /login: Turnstile test widget mount, non-blocking token generation, invalid login reset, TurnstileGuard consumption & replay rejection
 *   2. /careers: Job card -> OTPLoginModal -> VITE_ENABLE_DUMMY_OTP=false verified -> gated Send WhatsApp OTP ->
 *      TurnstileGuard verification -> wrong OTP rejection -> valid synthetic 6-digit OTP verification ->
 *      isolated candidate session established without real credentials, WhatsApp dispatch, or Staging DB mutations
 *   3. Negative security tests: failed token rejection, replay rejection, fail-closed staging/production rejection
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  createLocalAuthAndOtpTestController,
  loadCompiledTurnstileGuard,
  LOCAL_TEST_SECRET,
  LOCAL_TEST_SITEKEY,
  PRODUCTION_REF,
} from './local-turnstile-test-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function resolvePlaywright() {
  const candidates = [
    path.join(PROJECT_ROOT, 'node_modules', 'playwright'),
    path.join(
      process.env.LOCALAPPDATA || '',
      'npm-cache',
      '_npx',
      '7a45358b2a5848bb',
      'node_modules',
      'playwright',
    ),
  ];
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) {
      return require(cand);
    }
  }
  const npxRoot = path.join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx');
  if (fs.existsSync(npxRoot)) {
    for (const dir of fs.readdirSync(npxRoot)) {
      const p = path.join(npxRoot, dir, 'node_modules', 'playwright');
      if (fs.existsSync(p)) {
        return require(p);
      }
    }
  }
  throw new Error('Playwright package not found locally.');
}

function resolveChromiumExecutable() {
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const dirs = fs
      .readdirSync(cacheRoot)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const exe = path.join(cacheRoot, dir, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHttpReady(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const ok = await new Promise((resolve) => {
        const req = http.get(url, (res) => {
          res.resume();
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        });
        req.setTimeout(2000, () => {
          req.destroy(new Error('timeout'));
        });
        req.on('error', (err) => {
          lastErr = err.message;
          resolve(false);
        });
      });
      if (ok) return;
    } catch (err) {
      lastErr = err?.message || String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for dev server at ${url} (${lastErr || 'no response'})`);
}

function makeFakeJwt(payloadObj) {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payloadObj)}.local_synthetic_sig`;
}

const SYNTHETIC_JOB = {
  id: '00000000-0000-4000-8000-000000000101',
  slug: 'sale-executive',
  title: 'Sale Executive',
  department: 'AkashDoot Drones',
  project_name: 'AkashDoot Drones',
  employment_type: 'Full-time',
  experience_range: '0 to 2 Year',
  recruitment_mode: 'Online',
  status: 'published',
  is_trashed: false,
  is_featured: true,
  is_urgent: false,
  sort_order: 100,
  vacancies: 600,
  vacancies_per_taluka: 5,
  application_fee: 350,
  salary_text: '₹30,000 / Month',
  salary_package_note: 'Salary Includes Incentive, T.A. & D.A.',
  age_limit_text: '21–45 Years',
  location_summary: 'Amravati Division, Nagpur Division (11 Districts)',
  location_districts: ['Amravati', 'Nagpur'],
  posting_level: 'Taluka-wise',
  vacancy_level: 'taluka',
  vacancy_allocations: { vacancy_level: 'taluka', updated_at: '2026-12-16T00:00:00Z' },
  description: 'Synthetic local test position for automated browser verification.',
  created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-16T00:00:00Z',
};

const TURNSTILE_CONTROLLED_TEST_API_JS = `
(function () {
  var seq = 0;
  var widgets = {};
  window.turnstile = {
    render: function (container, options) {
      seq += 1;
      var id = 'local-test-widget-' + seq;
      var sitekey = options && options.sitekey ? String(options.sitekey) : '';
      var action = options && options.action ? String(options.action) : 'unknown';
      if (sitekey !== '${LOCAL_TEST_SITEKEY}') {
        if (options && typeof options['error-callback'] === 'function') {
          setTimeout(function () { options['error-callback']('invalid-sitekey-in-local-harness'); }, 10);
        }
        return id;
      }
      var token = 'XXXX.DUMMY.TOKEN.PASSED.' + action + '.' + seq;
      widgets[id] = { container: container, options: options, token: token };
      container.innerHTML = '';
      var badge = document.createElement('div');
      badge.setAttribute('data-turnstile-mock-widget', id);
      badge.setAttribute('data-turnstile-sitekey', sitekey);
      badge.textContent = 'Local Turnstile Test Verification Ready (' + action + ')';
      badge.style.fontSize = '11px';
      badge.style.color = '#065f46';
      var input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'cf-turnstile-response';
      input.value = token;
      container.appendChild(badge);
      container.appendChild(input);
      setTimeout(function () {
        if (widgets[id] && typeof options.callback === 'function') {
          options.callback(token);
        }
      }, 25);
      return id;
    },
    reset: function (id) {
      var w = id ? widgets[id] : Object.values(widgets)[0];
      if (!w) return;
      seq += 1;
      w.token = 'XXXX.DUMMY.TOKEN.PASSED.' + (w.options.action || 'reset') + '.' + seq;
      var input = w.container.querySelector('input[name="cf-turnstile-response"]');
      if (input) input.value = w.token;
      if (typeof w.options.callback === 'function') {
        setTimeout(function () { w.options.callback(w.token); }, 20);
      }
    },
    remove: function (id) {
      if (widgets[id]) {
        if (widgets[id].container) widgets[id].container.innerHTML = '';
        delete widgets[id];
      }
    }
  };
})();
`;

async function main() {
  const { chromium } = resolvePlaywright();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const controller = createLocalAuthAndOtpTestController();

  const viteProcess = spawn(
    process.execPath,
    [path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        VITE_APP_ENV: 'development',
        VITE_ENABLE_DUMMY_OTP: 'false',
        VITE_TURNSTILE_SITE_KEY: LOCAL_TEST_SITEKEY,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let viteStdout = '';
  viteProcess.stdout.on('data', (d) => { viteStdout += d.toString(); });
  viteProcess.stderr.on('data', (d) => { viteStdout += d.toString(); });

  let browser;
  try {
    await waitForHttpReady(baseUrl, 25000);
    await waitForHttpReady(`${baseUrl}/src/main.tsx`, 60000);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-proxy-server'],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    const unexpectedExternalUrls = [];
    let currentCandidateSession = null;

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (req) => {
      if (req.url().startsWith(baseUrl)) {
        pageErrors.push(`requestfailed: ${req.url()} (${req.failure()?.errorText || 'unknown'})`);
      }
    });

    await page.route(/^https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?:[:/]|$)).*/i, async (route) => {
      const req = route.request();
      const url = req.url();

      if (url.includes(PRODUCTION_REF)) {
        unexpectedExternalUrls.push(url);
        await route.abort('blockedbyclient');
        return;
      }

      if (url.startsWith(baseUrl)) {
        await route.continue();
        return;
      }

      // Controlled official-test-key Turnstile widget script (deterministic offline/sandbox compatible)
      if (url.startsWith('https://challenges.cloudflare.com/turnstile/v0/api.js')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/javascript',
          body: TURNSTILE_CONTROLLED_TEST_API_JS,
        });
        return;
      }

      // Intercept Staging Supabase so local automated browser runs make ZERO Staging DB/Auth/WhatsApp calls
      if (url.startsWith('https://vlpschmvotaunsxcunnn.supabase.co/')) {
        const u = new URL(url);
        const p = u.pathname;
        const headers = req.headers();
        const postData = req.postData() || '{}';

        if (p === '/functions/v1/whatsapp') {
          let payload = {};
          try { payload = JSON.parse(postData); } catch {}
          const authHeader = headers.authorization || '';
          const bearer = authHeader.replace(/^Bearer\s+/i, '');
          try {
            const out = await controller.handleEdgeRequest(payload, bearer);
            await route.fulfill({
              status: out.status,
              contentType: 'application/json',
              body: JSON.stringify(out.body),
            });
          } catch (err) {
            await route.fulfill({
              status: 403,
              contentType: 'application/json',
              body: JSON.stringify({ success: false, error: err?.message || 'Bot verification rejected.' }),
            });
          }
          return;
        }

        if (p.startsWith('/auth/v1/token')) {
          let body = {};
          try { body = JSON.parse(postData); } catch {}
          if (String(body.email || '').endsWith('@maha-agri.test') && body.password) {
            const nowSec = Math.floor(Date.now() / 1000);
            const syntheticUser = {
              id: '00000000-0000-4000-8000-000000009997',
              aud: 'authenticated',
              role: 'authenticated',
              email: body.email,
              phone: '919000099997',
              phone_confirmed_at: new Date().toISOString(),
              email_confirmed_at: new Date().toISOString(),
              app_metadata: { provider: 'email' },
              user_metadata: { mobile: '9000099997', is_synthetic_test: true },
              created_at: new Date().toISOString(),
            };
            const jwt = makeFakeJwt({
              sub: syntheticUser.id,
              email: syntheticUser.email,
              phone: syntheticUser.phone,
              role: 'authenticated',
              exp: nowSec + 3600,
            });
            currentCandidateSession = {
              access_token: jwt,
              token_type: 'bearer',
              expires_in: 3600,
              expires_at: nowSec + 3600,
              refresh_token: 'local-synthetic-refresh-token',
              user: syntheticUser,
            };
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(currentCandidateSession),
            });
            return;
          }

          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }),
          });
          return;
        }

        if (p === '/auth/v1/user') {
          if (currentCandidateSession) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(currentCandidateSession.user),
            });
          } else {
            await route.fulfill({
              status: 401,
              contentType: 'application/json',
              body: JSON.stringify({ message: 'No active synthetic session' }),
            });
          }
          return;
        }

        if (p.startsWith('/rest/v1/rpc/rms_auto_update_job_statuses')) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
          return;
        }

        if (p.startsWith('/rest/v1/rms_job_postings')) {
          const single = headers.accept?.includes('vnd.pgrst.object') || u.searchParams.get('slug') === 'eq.sale-executive';
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(single ? SYNTHETIC_JOB : [SYNTHETIC_JOB]),
          });
          return;
        }

        if (p.startsWith('/rest/v1/crm_leads')) {
          const leadRow = {
            id: '00000000-0000-4000-8000-000000005555',
            phone: '+919000099997',
            internal_candidate_id: 'CAND-SYNTH-9997',
            user_id: currentCandidateSession?.user?.id || null,
          };
          const isSingle = (headers.accept || '').includes('vnd.pgrst.object');
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(isSingle ? leadRow : [leadRow]),
          });
          return;
        }

        if (p.startsWith('/rest/v1/rms_candidate_profiles')) {
          const isSingle = (headers.accept || '').includes('vnd.pgrst.object');
          if (isSingle) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                id: '00000000-0000-4000-8000-000000007777',
                user_id: currentCandidateSession?.user?.id || '00000000-0000-4000-8000-000000009997',
                mobile: '9000099997',
                full_name: 'Synthetic Test Candidate',
              }),
            });
          } else {
            await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          }
          return;
        }

        // Generic safe JSON fallback for other read/log tables (e.g. rms_campaigns, rms_recruitment_drives, whatsapp_logs, audit_logs)
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: (headers.accept || '').includes('vnd.pgrst.object') ? 'null' : '[]',
        });
        return;
      }

      if (url.startsWith('https://fonts.googleapis.com/') || url.startsWith('https://fonts.gstatic.com/')) {
        await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
        return;
      }

      unexpectedExternalUrls.push(url);
      await route.abort('blockedbyclient');
    });

    // =========================================================================
    // FLOW 1: /login (Staff Login + Turnstile Rendering + Guard Verification)
    // =========================================================================
    await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const loginContainer = page.locator('[data-turnstile-action="staff_login"]');
    try {
      await loginContainer.waitFor({ state: 'visible', timeout: 45000 });
    } catch (waitErr) {
      const diagUrl = page.url();
      const diagText = await page.locator('body').innerText().catch(() => '');
      throw new Error(`${waitErr.message} | url=${diagUrl} | body=${diagText.slice(0, 400)} | pageErrors=${JSON.stringify(pageErrors)} | consoleErrors=${JSON.stringify(consoleErrors)}`);
    }

    const staffInput = loginContainer.locator('input[name="cf-turnstile-response"]');
    await staffInput.waitFor({ state: 'attached', timeout: 8000 });
    const staffToken1 = await staffInput.inputValue();
    assert.ok(staffToken1.startsWith('XXXX.DUMMY.TOKEN.PASSED.staff_login.'), `Unexpected staff_login token: ${staffToken1}`);

    const sitekeyAttr = await loginContainer.locator('[data-turnstile-sitekey]').getAttribute('data-turnstile-sitekey');
    assert.equal(sitekeyAttr, LOCAL_TEST_SITEKEY, 'Local /login must render official Cloudflare test sitekey');

    // Submit synthetic invalid credentials to confirm gating works and token resets on failure
    await page.getByPlaceholder('Enter 10-digit mobile or admin email').fill('9000099997');
    await page.getByPlaceholder('Enter your password').fill('WrongSyntheticPass!123');
    await page.getByRole('button', { name: 'Secure Sign In' }).click();

    await page.getByText('Invalid Employee ID or Password.').waitFor({ state: 'visible', timeout: 10000 });
    // Validate captured staff_login token with real backend TurnstileGuard + ensure replay fails
    const staffGuardRes = await controller.verifyTurnstileAction(staffToken1, 'staff_login');
    assert.equal(staffGuardRes.success, true);
    await assert.rejects(
      controller.verifyTurnstileAction(staffToken1, 'staff_login'),
      /already been used/i,
    );

    // Confirm widget refreshed with a new token after login error
    await page.waitForTimeout(100);
    const staffToken2 = await staffInput.inputValue();
    assert.ok(staffToken2.startsWith('XXXX.DUMMY.TOKEN.PASSED.'), 'Turnstile should issue fresh token after failed login');
    assert.notEqual(staffToken2, staffToken1, 'Reset Turnstile token must differ from consumed token');

    // =========================================================================
    // FLOW 2: /careers -> OTPLoginModal -> OTP Request -> OTP Verification
    // =========================================================================
    await page.goto(`${baseUrl}/careers`, { waitUntil: 'commit', timeout: 60000 });
    const viewDetailsBtn = page.getByRole('button', { name: 'View Details' }).first();
    await viewDetailsBtn.waitFor({ state: 'visible', timeout: 30000 });
    await viewDetailsBtn.click();

    await page.getByRole('heading', { name: 'Candidate Registration' }).waitFor({ state: 'visible', timeout: 8000 });
    assert.equal(
      await page.getByText('LOCAL TEST MODE').count(),
      0,
      'LOCAL TEST MODE dummy OTP banner must NOT appear when VITE_ENABLE_DUMMY_OTP=false',
    );

    const otpContainer = page.locator('[data-turnstile-action="otp_login"]');
    await otpContainer.waitFor({ state: 'visible', timeout: 8000 });
    const otpTurnstileInput = otpContainer.locator('input[name="cf-turnstile-response"]');
    await otpTurnstileInput.waitFor({ state: 'attached', timeout: 8000 });
    const otpTurnstileToken = await otpTurnstileInput.inputValue();
    assert.ok(otpTurnstileToken.startsWith('XXXX.DUMMY.TOKEN.PASSED.otp_login.'));

    const sendOtpBtn = page.getByRole('button', { name: /Send WhatsApp OTP/i });
    assert.equal(await sendOtpBtn.isDisabled(), true, 'Send WhatsApp OTP must remain disabled before 10 digits');

    const mobileInput = page.getByPlaceholder('Enter 10-digit number');
    await mobileInput.fill('9000099997');
    assert.equal(await sendOtpBtn.isDisabled(), false, 'Send WhatsApp OTP must enable once 10 digits + Turnstile token are ready');

    // Request OTP -> triggers TurnstileGuard verification in local controller (zero WhatAPI send)
    await sendOtpBtn.click();
    await page.getByText('Enter 6-digit OTP').waitFor({ state: 'visible', timeout: 10000 });

    const generatedOtp = controller.getLatestOtpForPhone('9000099997');
    assert.match(generatedOtp || '', /^\d{6}$/, 'Local harness must generate 6-digit synthetic OTP');
    assert.equal(controller.whatsappSendLog.length, 1);
    assert.equal(controller.whatsappSendLog[0].externalSent, false);

    // Negative test: enter wrong OTP 000000
    const otpBoxes = page.locator('form input[maxlength="1"]');
    assert.equal(await otpBoxes.count(), 6);
    for (let i = 0; i < 6; i += 1) {
      await otpBoxes.nth(i).fill('0');
    }
    await page.getByRole('button', { name: /Verify & Login/i }).click();
    await page.getByText(/Invalid OTP/i).waitFor({ state: 'visible', timeout: 8000 });

    // Positive test: enter exact generated synthetic 6-digit OTP
    for (let i = 0; i < 6; i += 1) {
      await otpBoxes.nth(i).fill(generatedOtp[i]);
    }
    await page.getByRole('button', { name: /Verify & Login/i }).click();
    await page.getByText('Login Successful!').waitFor({ state: 'visible', timeout: 10000 });

    // Wait for modal redirect to job details page and check candidate storage token
    await page.waitForURL((u) => u.pathname.includes('/careers/jobs/sale-executive'), { timeout: 10000 });
    const candStorage = await page.evaluate(() => window.localStorage.getItem('maha_candidate_auth_token'));
    assert.ok(candStorage && candStorage.includes('9000099997@maha-agri.test'), 'Candidate synthetic session must persist in isolated storage key');

    // Verify Turnstile replay protection on otp_login token & negative fail-token rejection
    await assert.rejects(
      controller.verifyTurnstileAction(otpTurnstileToken, 'otp_login'),
      /already been used/i,
    );
    await assert.rejects(
      controller.verifyTurnstileAction('XXXX.DUMMY.TOKEN.FAIL', 'otp_login'),
      /rejected/i,
    );

    // Verify zero unexpected external traffic and Staging TurnstileGuard fails closed on dummy credentials
    assert.deepEqual(unexpectedExternalUrls, [], `Unexpected external URLs: ${unexpectedExternalUrls.join(', ')}`);
    const stagingGuard = loadCompiledTurnstileGuard();
    const savedEnv = { ...process.env };
    try {
      process.env.NODE_ENV = 'staging';
      process.env.APP_ENV = 'staging';
      process.env.TURNSTILE_REQUIRED = 'true';
      process.env.TURNSTILE_SECRET_KEY = LOCAL_TEST_SECRET;
      process.env.TURNSTILE_HOSTNAMES = 'abfindiagov.org';
      assert.throws(() => stagingGuard.onModuleInit(), /prohibited in staging/i);

      process.env.TURNSTILE_SECRET_KEY = '0x4AAAAA_REAL_SECRET_PLACEHOLDER';
      await assert.rejects(
        stagingGuard.verifyTurnstileToken('XXXX.DUMMY.TOKEN.PASSED', 'otp_login', '127.0.0.1'),
        /not permitted outside local development/i,
      );
    } finally {
      process.env = savedEnv;
    }

    console.log(JSON.stringify({
      status: 'PASS',
      baseUrl,
      loginFlow: {
        action: 'staff_login',
        sitekey: LOCAL_TEST_SITEKEY,
        initialTokenVerified: true,
        resetAfterFailedLogin: true,
        replayRejected: true,
      },
      careersOtpFlow: {
        action: 'otp_login',
        dummyOtpModeBannerHidden: true,
        sendButtonGatingVerified: true,
        otpRequestVerifiedByTurnstileGuard: true,
        wrongOtpRejected: true,
        validOtpVerified: true,
        navigatedUrl: page.url(),
        externalWhatsAppSent: controller.whatsappSendLog.some((x) => x.externalSent),
        welcomeAuthenticatedByJwt: controller.welcomeAuditLog.every((x) => x.authenticated && !x.externalSent),
        replayRejected: true,
      },
      negativeSecurityChecks: {
        invalidTokenRejected: true,
        stagingFailClosedVerified: true,
        unexpectedExternalUrlsCount: unexpectedExternalUrls.length,
        pageErrorsCount: pageErrors.length,
      },
    }, null, 2));
  } catch (err) {
    console.error('BROWSER FLOW VERIFICATION FAILED:', err);
    if (viteStdout) console.error('Vite output tail:\n', viteStdout.slice(-1500));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (viteProcess && !viteProcess.killed) {
      viteProcess.kill();
    }
  }
}

await main();
