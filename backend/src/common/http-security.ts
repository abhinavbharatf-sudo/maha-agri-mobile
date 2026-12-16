import type { Request, Response, NextFunction } from 'express';

const DEFAULT_PRODUCTION_ORIGINS = [
  'https://abfindiagov.org',
  'https://www.abfindiagov.org',
  'https://careers.abfindiagov.org',
  'https://partners.abfindiagov.org',
];

const DEV_LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;
const STAGING_TUNNEL_REGEX = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i;

export function parseAllowedOrigins(rawOrigins?: string): string[] {
  const parsed = (rawOrigins || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_PRODUCTION_ORIGINS;
}

export function isOriginAllowed(
  origin: string | undefined,
  options: { allowedOrigins?: string[]; nodeEnv?: string } = {},
): boolean {
  // Server-to-server calls (webhooks, health checks, native curl) omit Origin.
  if (!origin) return true;
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const allowlist = options.allowedOrigins ?? parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
  if (allowlist.includes(normalizedOrigin)) return true;

  const env = (options.nodeEnv ?? process.env.NODE_ENV ?? 'development').toLowerCase();
  if (env !== 'production') {
    if (DEV_LOCAL_ORIGIN_REGEX.test(normalizedOrigin)) return true;
    if (STAGING_TUNNEL_REGEX.test(normalizedOrigin)) return true;
  }
  return false;
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (process.env.NODE_ENV === 'production' || isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export interface RateLimitConfig {
  windowMs?: number;
  standardMax?: number;
  authMax?: number;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimitMiddleware(config: RateLimitConfig = {}) {
  const windowMs = config.windowMs ?? (Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000);
  const standardMax = config.standardMax ?? (Number(process.env.API_RATE_LIMIT_MAX) || 180);
  const authMax = config.authMax ?? (Number(process.env.AUTH_RATE_LIMIT_MAX) || 30);
  const buckets = new Map<string, RateBucket>();
  let lastSweep = Date.now();

  const resolveClientIp = (req: Request): string => {
    const trustProxy = process.env.TRUST_PROXY === 'true';
    if (trustProxy) {
      const cfIp = req.headers['cf-connecting-ip'];
      if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
      const xff = req.headers['x-forwarded-for'];
      if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const reqPath = (req.originalUrl || req.url || req.path || '').toLowerCase();
    if (req.method === 'OPTIONS' || reqPath.includes('/webhook') || reqPath.includes('/health')) {
      next();
      return;
    }

    const now = Date.now();
    if (now - lastSweep > windowMs && buckets.size > 0) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
      lastSweep = now;
    }

    const isAuthSensitive =
      reqPath.includes('/auth') ||
      reqPath.includes('/otp') ||
      reqPath.includes('/platform') ||
      reqPath.includes('/super-admin');
    const tier = isAuthSensitive ? 'auth' : 'std';
    const limit = isAuthSensitive ? authMax : standardMax;
    const key = `${tier}:${resolveClientIp(req)}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, limit - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        success: false,
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please wait before retrying.',
      });
      return;
    }

    next();
  };
}
