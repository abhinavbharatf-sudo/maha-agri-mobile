/**
 * Centralized Cloudflare Turnstile environment & security policy helpers.
 *
 * Strictly enforces separation between:
 *  - Local development/automated testing (official Cloudflare test sitekeys on localhost/127.0.0.1)
 *  - Staging (real Cloudflare Turnstile widget + mandatory Siteverify)
 *  - Production (fail-closed build & runtime guard blocking all test keys, dev flags, and localhost)
 */

export const CLOUDFLARE_TURNSTILE_TEST_SITEKEYS = [
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '3x00000000000000000000FF',
] as const;

export const CLOUDFLARE_TURNSTILE_TEST_SECRETS = [
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
] as const;

export type TurnstileRuntimeMode = 'development' | 'staging' | 'production';

const PRODUCTION_REF = 'dmtetjahbxedugszztla';
const STAGING_REF = 'vlpschmvotaunsxcunnn';

export function isTurnstileTestSitekey(sitekey: string): boolean {
  const clean = (sitekey || '').trim();
  if (!clean) return false;
  return (
    (CLOUDFLARE_TURNSTILE_TEST_SITEKEYS as readonly string[]).includes(clean) ||
    /^[123]x0{10,}[A-Za-z0-9_-]*$/.test(clean)
  );
}

export function isTurnstileTestSecret(secret: string): boolean {
  const clean = (secret || '').trim();
  if (!clean) return false;
  return (
    (CLOUDFLARE_TURNSTILE_TEST_SECRETS as readonly string[]).includes(clean) ||
    /^[123]x0{15,}[A-Za-z0-9_-]*$/.test(clean)
  );
}

export function isDummyTurnstileToken(token: string): boolean {
  return /^XXXX\.DUMMY\.TOKEN/i.test((token || '').trim());
}

export function isLocalDevelopmentHostname(hostname: string): boolean {
  const clean = (hostname || '').trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1';
}

export function resolveTurnstileRuntimeMode(input: {
  mode?: string;
  appEnv?: string;
  viteDev?: boolean;
  viteProd?: boolean;
  supabaseUrl?: string;
  hostname?: string;
}): TurnstileRuntimeMode {
  const mode = (input.mode || '').trim().toLowerCase();
  const appEnv = (input.appEnv || '').trim().toLowerCase();
  const supabaseUrl = (input.supabaseUrl || '').trim().toLowerCase();
  const hostname = (input.hostname || '').trim().toLowerCase();

  // Fail closed for Production DB ref or explicit production mode/env
  if (
    mode === 'production' ||
    appEnv === 'production' ||
    supabaseUrl.includes(PRODUCTION_REF) ||
    input.viteProd === true
  ) {
    if ((mode === 'staging' || appEnv === 'staging') && !supabaseUrl.includes(PRODUCTION_REF)) {
      return 'staging';
    }
    return 'production';
  }

  if (mode === 'staging' || appEnv === 'staging') {
    return 'staging';
  }

  // Only permit development mode when build/server is genuinely DEV and explicitly marked development/test
  if (
    input.viteDev === true &&
    (mode === 'development' || mode === 'test' || !mode) &&
    (appEnv === 'development' || appEnv === 'test' || !appEnv) &&
    (!hostname || isLocalDevelopmentHostname(hostname))
  ) {
    return 'development';
  }

  // Fallback for Vite SSR/node callers with explicit development flags
  if (
    input.viteDev !== false &&
    appEnv === 'development' &&
    (!mode || mode === 'development') &&
    (!hostname || isLocalDevelopmentHostname(hostname))
  ) {
    return 'development';
  }

  // Ambiguous non-dev context targeting Staging ref treats as staging; otherwise fail closed as production
  if (supabaseUrl.includes(STAGING_REF)) {
    return 'staging';
  }

  return 'production';
}

export function resolveRuntimeSitekey(input: {
  rawSitekey?: string;
  mode?: string;
  appEnv?: string;
  viteDev?: boolean;
  viteProd?: boolean;
  supabaseUrl?: string;
  hostname?: string;
}): string {
  const sitekey = (input.rawSitekey || '').trim();
  if (!sitekey) return '';

  const runtimeMode = resolveTurnstileRuntimeMode(input);
  if (runtimeMode !== 'development' && isTurnstileTestSitekey(sitekey)) {
    return '';
  }

  return sitekey;
}

export function assertSafeTurnstileBuildConfig(input: {
  mode: string;
  env: Record<string, string | undefined>;
}): void {
  const mode = (input.mode || '').trim().toLowerCase();
  const env = input.env || {};
  const appEnv = (env.VITE_APP_ENV || '').trim().toLowerCase();
  const supabaseUrl = (env.VITE_SUPABASE_URL || '').trim().toLowerCase();
  const sitekey = (env.VITE_TURNSTILE_SITE_KEY || '').trim();

  // Never expose server secrets in frontend VITE_* variables in any mode
  const forbiddenViteKeys = [
    'VITE_TURNSTILE_SECRET',
    'VITE_TURNSTILE_SECRET_KEY',
    'VITE_SUPABASE_SERVICE_ROLE_KEY',
    'VITE_DATABASE_URL',
    'VITE_STAGING_DATABASE_URL',
  ];
  for (const k of forbiddenViteKeys) {
    if (env[k]) {
      throw new Error(`SECURITY BUILD GUARD: Server secret "${k}" must never be prefixed with VITE_.`);
    }
  }
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('VITE_') && v && isTurnstileTestSecret(v)) {
      throw new Error(`SECURITY BUILD GUARD: Turnstile secret pattern detected in frontend env "${k}".`);
    }
  }

  const isStagingBuild = mode === 'staging' || appEnv === 'staging' || supabaseUrl.includes(STAGING_REF);
  const isProductionBuild =
    mode === 'production' || appEnv === 'production' || supabaseUrl.includes(PRODUCTION_REF);

  if (mode === 'development' && appEnv === 'development' && !supabaseUrl.includes(PRODUCTION_REF)) {
    return;
  }

  if (isProductionBuild || isStagingBuild) {
    if (env.VITE_ENABLE_DUMMY_OTP === 'true' || env.VITE_ENABLE_DEMO_AUTH === 'true') {
      throw new Error(
        `SECURITY BUILD GUARD: Development auth/OTP bypass flags are strictly prohibited in ${mode || appEnv} builds.`,
      );
    }

    if (sitekey && isTurnstileTestSitekey(sitekey)) {
      throw new Error(
        `SECURITY BUILD GUARD: Cloudflare Turnstile test sitekey ("${sitekey}") is prohibited in ${mode || appEnv} builds.`,
      );
    }

    if (isProductionBuild && !sitekey) {
      throw new Error(
        'SECURITY BUILD GUARD: Real VITE_TURNSTILE_SITE_KEY is mandatory for production builds.',
      );
    }
  }
}
