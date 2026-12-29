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

export type BackendTurnstileMode = 'development' | 'staging' | 'production';

const PRODUCTION_REF = 'dmtetjahbxedugszztla';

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

/**
 * Resolves server execution mode exclusively from trusted server environment variables.
 * Ambiguous, conflicting, or unknown values fail closed to 'production'.
 */
export function resolveBackendTurnstileEnvironment(
  env: Record<string, string | undefined> = process.env,
): BackendTurnstileMode {
  const appEnv = (env.APP_ENV || '').trim().toLowerCase();
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  const dbUrl = (env.DATABASE_URL || '').trim().toLowerCase();
  const supaUrl = (env.SUPABASE_URL || '').trim().toLowerCase();

  // Production DB/Supabase ref always forces fail-closed production semantics
  if (dbUrl.includes(PRODUCTION_REF) || supaUrl.includes(PRODUCTION_REF)) {
    return 'production';
  }

  if (appEnv === 'production' || nodeEnv === 'production') {
    if (appEnv === 'staging' && nodeEnv !== 'production') {
      return 'staging';
    }
    return 'production';
  }

  if (appEnv === 'staging' || nodeEnv === 'staging') {
    return 'staging';
  }

  if (
    (appEnv === 'development' || appEnv === 'test' || !appEnv) &&
    (nodeEnv === 'development' || nodeEnv === 'test')
  ) {
    return 'development';
  }

  // Ambiguous or missing server environment fails closed
  return 'production';
}

export function assertBackendTurnstileDeploymentSafety(
  env: Record<string, string | undefined> = process.env,
): void {
  const mode = resolveBackendTurnstileEnvironment(env);
  if (mode === 'development') {
    return;
  }

  const secret = (env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET || '').trim();
  const sitekey = (env.VITE_TURNSTILE_SITE_KEY || env.TURNSTILE_SITE_KEY || '').trim();
  const hostnames = (env.TURNSTILE_HOSTNAMES || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (isTurnstileTestSecret(secret)) {
    throw new Error(
      `SECURITY GUARD: Cloudflare test Turnstile secret is strictly prohibited in ${mode}.`,
    );
  }

  if (sitekey && isTurnstileTestSitekey(sitekey)) {
    throw new Error(
      `SECURITY GUARD: Cloudflare test Turnstile sitekey is strictly prohibited in ${mode}.`,
    );
  }

  if (
    env.TURNSTILE_ALLOW_TEST_KEYS === 'true' ||
    env.PLATFORM_DEMO_AUTH_ENABLED === 'true' ||
    env.VITE_ENABLE_DUMMY_OTP === 'true'
  ) {
    throw new Error(
      `SECURITY GUARD: Development/test Turnstile or demo auth flags are strictly prohibited in ${mode}.`,
    );
  }

  if (mode === 'production') {
    if (env.TURNSTILE_REQUIRED !== 'true' || !secret) {
      throw new Error(
        'SECURITY GUARD: Real TURNSTILE_SECRET_KEY and TURNSTILE_REQUIRED=true are mandatory in production.',
      );
    }

    if (
      hostnames.length === 0 ||
      hostnames.includes('localhost') ||
      hostnames.includes('127.0.0.1') ||
      hostnames.includes('example.com')
    ) {
      throw new Error(
        'SECURITY GUARD: Production TURNSTILE_HOSTNAMES must be explicitly configured without localhost/127.0.0.1/example.com.',
      );
    }
  }
}
