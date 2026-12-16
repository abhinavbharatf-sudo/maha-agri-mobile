import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as crypto from 'crypto';
import { LocalStorageProvider } from '../src/modules/integration/adapters/storage/local-storage.adapter';
import { OtpVerificationService } from '../src/modules/integration/services/otp-verification.service';
import { WhatsAppOtpAdapter } from '../src/modules/integration/adapters/otp/whatsapp-otp.adapter';
import { SmsOtpAdapter } from '../src/modules/integration/adapters/otp/sms-otp.adapter';
import { PlatformAuthService } from '../src/modules/platform/services/platform-auth.service';
import {
  createRateLimitMiddleware,
  isOriginAllowed,
  securityHeadersMiddleware,
} from '../src/common/http-security';
import { GlobalJwtAuthGuard } from '../src/common/global-auth.guard';
import { RolesGuard } from '../src/common/roles.guard';
import { TurnstileGuard } from '../src/common/turnstile.guard';
import { AllExceptionsFilter } from '../src/common/all-exceptions.filter';

function signHs256Jwt(payload: Record<string, any>, secret: string): string {
  const b64 = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${head}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${head}.${body}.${sig}`;
}

describe('Security Hardening Verification', () => {
  describe('LocalStorageProvider path traversal & signed URL checks', () => {
    it('rejects directory traversal attempts in uploadFile, deleteFile, and generateExpiringUrl', async () => {
      const provider = new LocalStorageProvider();

      await expect(
        provider.uploadFile({
          folder: '../../etc',
          filename: 'passwd',
          buffer: Buffer.from('bad'),
          mimeType: 'text/plain',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(provider.deleteFile('../../outside.txt')).rejects.toThrow(BadRequestException);
      await expect(provider.generateExpiringUrl('../secret.key', 60)).rejects.toThrow(BadRequestException);
    });

    it('issues HMAC-signed expiring URLs with expires & sig parameters for valid vault paths', async () => {
      const provider = new LocalStorageProvider();
      const url = await provider.generateExpiringUrl('documents/test-file.pdf', 120);
      expect(url).toContain('http://localhost:4000/vault/documents/test-file.pdf?');
      expect(url).toMatch(/expires=\d+&sig=[a-f0-9]{64}$/);
    });
  });

  describe('OtpVerificationService hardened OTP handling', () => {
    it('suppresses demoOtp outside NODE_ENV=test', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'staging';
        const service = new OtpVerificationService(new WhatsAppOtpAdapter(), new SmsOtpAdapter());
        const res = await service.requestOtp('9876543210');
        expect(res.data.demoOtp).toBeUndefined();
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
    });
  });

  describe('PlatformAuthService demo authentication guard', () => {
    it('rejects demo OTP/auth calls unless PLATFORM_DEMO_AUTH_ENABLED=true in development/test', async () => {
      const prev = process.env.PLATFORM_DEMO_AUTH_ENABLED;
      try {
        delete process.env.PLATFORM_DEMO_AUTH_ENABLED;
        const service = new PlatformAuthService();
        await expect(service.sendOtp('9876543210')).rejects.toThrow(UnauthorizedException);
      } finally {
        if (prev === undefined) delete process.env.PLATFORM_DEMO_AUTH_ENABLED;
        else process.env.PLATFORM_DEMO_AUTH_ENABLED = prev;
      }
    });
  });

  describe('HTTP security middleware (CORS, security headers, rate limiting)', () => {
    it('enforces strict CORS origin allowlist in production while allowing configured domains', () => {
      expect(isOriginAllowed('https://abfindiagov.org', { nodeEnv: 'production' })).toBe(true);
      expect(isOriginAllowed('https://careers.abfindiagov.org', { nodeEnv: 'production' })).toBe(true);
      expect(isOriginAllowed('https://evil.example', { nodeEnv: 'production' })).toBe(false);
      expect(isOriginAllowed('http://localhost:5173', { nodeEnv: 'production' })).toBe(false);
      expect(isOriginAllowed('http://localhost:5173', { nodeEnv: 'development' })).toBe(true);
      expect(isOriginAllowed(undefined, { nodeEnv: 'production' })).toBe(true);
    });

    it('sets security headers cleanly', () => {
      const headers: Record<string, string> = {};
      const res: any = { setHeader: (k: string, v: string) => { headers[k] = v; } };
      const next = jest.fn();
      securityHeadersMiddleware({ secure: true, headers: {} } as any, res, next);
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Strict-Transport-Security']).toContain('max-age=31536000');
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rate limits excessive requests with 429 while exempting payment webhook routes', () => {
      const limiter = createRateLimitMiddleware({ windowMs: 60_000, authMax: 2, standardMax: 3 });
      const makeRes = () => {
        const state: { statusCode: number; body: any; headers: Record<string, string> } = {
          statusCode: 200,
          body: null,
          headers: {},
        };
        const res: any = {
          setHeader: (k: string, v: string) => { state.headers[k] = v; },
          status: (code: number) => { state.statusCode = code; return res; },
          json: (b: any) => { state.body = b; return res; },
        };
        return { res, state };
      };

      const next = jest.fn();
      limiter({ method: 'POST', originalUrl: '/api/v1/auth/login', ip: '1.2.3.4', headers: {} } as any, makeRes().res, next);
      limiter({ method: 'POST', originalUrl: '/api/v1/auth/login', ip: '1.2.3.4', headers: {} } as any, makeRes().res, next);
      const blocked = makeRes();
      limiter({ method: 'POST', originalUrl: '/api/v1/auth/login', ip: '1.2.3.4', headers: {} } as any, blocked.res, next);
      expect(blocked.state.statusCode).toBe(429);
      expect(next).toHaveBeenCalledTimes(2);

      limiter({ method: 'POST', originalUrl: '/api/v1/integration/rms/payment/webhook', ip: '1.2.3.4', headers: {} } as any, makeRes().res, next);
      expect(next).toHaveBeenCalledTimes(3);
    });
  });

  describe('GlobalJwtAuthGuard, RolesGuard, TurnstileGuard & AllExceptionsFilter', () => {
    const makeCtx = (req: any, overrides: Record<string, any> = {}) => {
      const reflector = {
        getAllAndOverride: (key: string) => overrides[key],
      } as unknown as Reflector;
      const ctx: any = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => req }),
      };
      return { reflector, ctx };
    };

    it('rejects missing Bearer JWT on protected routes and accepts valid HS256 JWT', async () => {
      const prevSecret = process.env.SUPABASE_JWT_SECRET;
      process.env.SUPABASE_JWT_SECRET = 'test_jwt_secret_key_for_guard_check';
      try {
        const unauth = makeCtx({ headers: {} }, { isPublic: false });
        const guard1 = new GlobalJwtAuthGuard(unauth.reflector);
        await expect(guard1.canActivate(unauth.ctx)).rejects.toThrow(UnauthorizedException);

        const pub = makeCtx({ headers: {} }, { isPublic: true });
        expect(await new GlobalJwtAuthGuard(pub.reflector).canActivate(pub.ctx)).toBe(true);

        const token = signHs256Jwt({ sub: 'usr-123', exp: Math.floor(Date.now() / 1000) + 300 }, 'test_jwt_secret_key_for_guard_check');
        const req: any = { headers: { authorization: `Bearer ${token}` } };
        const authed = makeCtx(req, { isPublic: false });
        expect(await new GlobalJwtAuthGuard(authed.reflector).canActivate(authed.ctx)).toBe(true);
        expect(req.user.sub).toBe('usr-123');
      } finally {
        if (prevSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
        else process.env.SUPABASE_JWT_SECRET = prevSecret;
      }
    });

    it('enforces @Roles metadata and rejects insufficient roles with 403', async () => {
      const denied = makeCtx(
        { user: { sub: 'u1', app_metadata: { role: 'staff' } } },
        { isPublic: false, roles: ['admin', 'hr'] },
      );
      await expect(new RolesGuard(denied.reflector).canActivate(denied.ctx)).rejects.toThrow(ForbiddenException);

      const allowed = makeCtx(
        { user: { sub: 'u2', app_metadata: { role: 'hr' } } },
        { isPublic: false, roles: ['admin', 'hr'] },
      );
      expect(await new RolesGuard(allowed.reflector).canActivate(allowed.ctx)).toBe(true);
    });

    it('fails closed on TurnstileGuard when TURNSTILE_REQUIRED=true and token or secret is missing', async () => {
      const prevReq = process.env.TURNSTILE_REQUIRED;
      process.env.TURNSTILE_REQUIRED = 'true';
      try {
        const guarded = makeCtx({ headers: {}, body: {} }, { turnstileAction: 'otp_login' });
        await expect(new TurnstileGuard(guarded.reflector).canActivate(guarded.ctx)).rejects.toThrow(ForbiddenException);
      } finally {
        if (prevReq === undefined) delete process.env.TURNSTILE_REQUIRED;
        else process.env.TURNSTILE_REQUIRED = prevReq;
      }
    });

    it('sanitizes unhandled 500 exceptions in AllExceptionsFilter without leaking internals', () => {
      const filter = new AllExceptionsFilter();
      const state: any = {};
      const res: any = {
        status: (code: number) => { state.statusCode = code; return res; },
        json: (body: any) => { state.body = body; return res; },
      };
      const host: any = { switchToHttp: () => ({ getResponse: () => res }) };
      filter.catch(new Error('postgres://secret-connection-string/fail'), host);
      expect(state.statusCode).toBe(500);
      expect(state.body.message).toBe('Internal server error');
    });
  });
});
