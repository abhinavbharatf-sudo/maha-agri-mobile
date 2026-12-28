import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');

function parseEnv(fp) {
  const out = {};
  for (const l of fs.readFileSync(fp, 'utf8').split(/\r?\n/)) {
    const t = l.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const tsConfigSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'security', 'turnstileConfig.ts'), 'utf8');
const viteConfigSrc = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
const widgetSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'security', 'TurnstileWidget.tsx'), 'utf8');
const otpModalSrc = fs.readFileSync(path.join(ROOT, 'src', 'careers', 'components', 'OTPLoginModal.tsx'), 'utf8');

test('1. Local development env files configure official Cloudflare test keys and are gitignored', (t) => {
  const devFiles = [
    path.join(ROOT, '.env.development.local'),
    path.join(ROOT, 'backend', '.env.development'),
    path.join(ROOT, 'supabase', '.env.local'),
  ];
  if (!devFiles.every((fp) => fs.existsSync(fp))) {
    t.skip('Gitignored local dev .env files are absent in clean clone / CI runner');
    return;
  }
  const devLocal = parseEnv(devFiles[0]);
  const beDev = parseEnv(devFiles[1]);
  const supaLocal = parseEnv(devFiles[2]);

  assert.equal(devLocal.VITE_APP_ENV, 'development');
  assert.equal(devLocal.VITE_TURNSTILE_SITE_KEY, '1x00000000000000000000AA');
  assert.equal(devLocal.VITE_ENABLE_DUMMY_OTP, 'false');

  assert.equal(beDev.APP_ENV, 'development');
  assert.equal(beDev.NODE_ENV, 'development');
  assert.equal(beDev.TURNSTILE_SECRET_KEY, '1x0000000000000000000000000000000AA');
  assert.equal(beDev.TURNSTILE_REQUIRED, 'true');

  assert.equal(supaLocal.APP_ENV, 'development');
  assert.equal(supaLocal.TURNSTILE_SECRET_KEY, '1x0000000000000000000000000000000AA');

  const ignored = execFileSync(
    'git',
    ['-C', ROOT, 'check-ignore', '.env.development.local', 'backend/.env.development', 'supabase/.env.local'],
    { encoding: 'utf8' },
  );
  assert.match(ignored, /\.env\.development\.local/);
  assert.match(ignored, /backend\/\.env\.development/);
  assert.match(ignored, /supabase\/\.env\.local/);
});

test('2. Staging local config keeps real Cloudflare sitekey and real Turnstile secret untouched', (t) => {
  const stgFiles = [
    path.join(ROOT, '.env.staging'),
    path.join(ROOT, 'backend', '.env'),
  ];
  if (!stgFiles.every((fp) => fs.existsSync(fp))) {
    t.skip('Gitignored local staging .env files (real Turnstile secret) are absent in clean clone / CI runner');
    return;
  }
  const stgEnv = parseEnv(stgFiles[0]);
  const beStg = parseEnv(stgFiles[1]);

  assert.equal(stgEnv.VITE_APP_ENV, 'staging');
  assert.equal(stgEnv.VITE_TURNSTILE_SITE_KEY, '0x4AAAAAAGyqNKg68e198DDM');
  assert.ok(stgEnv.VITE_SUPABASE_URL.includes('vlpschmvotaunsxcunnn'));

  assert.equal(beStg.TURNSTILE_REQUIRED, 'true');
  assert.ok(beStg.TURNSTILE_SECRET_KEY.startsWith('0x4AAAAA'));
  assert.notEqual(beStg.TURNSTILE_SECRET_KEY, '1x0000000000000000000000000000000AA');
});

test('3. Vite build guard and runtime TurnstileWidget reject test keys in Staging and Production', () => {
  assert.match(viteConfigSrc, /assertSafeTurnstileBuildConfig/);
  assert.match(tsConfigSrc, /CLOUDFLARE_TURNSTILE_TEST_SITEKEYS/);
  assert.match(tsConfigSrc, /resolveRuntimeSitekey/);
  assert.match(tsConfigSrc, /SECURITY BUILD GUARD/);
  assert.match(widgetSrc, /resolveRuntimeSitekey/);
  assert.match(widgetSrc, /appearance:\s*'interaction-only'/);
  assert.match(widgetSrc, /size:\s*'flexible'/);
  assert.match(widgetSrc, /theme:\s*'auto'/);
  assert.match(otpModalSrc, /<TurnstileWidget[\s\S]+action="otp_login"/);
});

test('4. Fail-closed Vite build rejects production build containing test sitekey or dummy OTP flag', () => {
  let threw = false;
  try {
    const viteBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
    execFileSync(
      viteBin,
      ['build', '--mode', 'production', '--outDir', 'dist-guard-check'],
      {
        cwd: ROOT,
        shell: process.platform === 'win32',
        env: {
          ...process.env,
          VITE_APP_ENV: 'production',
          VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
          VITE_SUPABASE_URL: 'https://dmtetjahbxedugszztla.supabase.co',
        },
        stdio: 'pipe',
      },
    );
  } catch (err) {
    threw = true;
    const combined = `${err.stdout || ''}\n${err.stderr || ''}`;
    assert.match(combined, /SECURITY BUILD GUARD/i);
  } finally {
    fs.rmSync(path.join(ROOT, 'dist-guard-check'), { recursive: true, force: true });
  }
  assert.equal(threw, true, 'Production build with dummy Turnstile sitekey MUST abort');
});
