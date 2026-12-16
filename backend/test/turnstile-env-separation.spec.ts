import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TurnstileGuard } from '../src/common/turnstile.guard';
import {
  assertBackendTurnstileDeploymentSafety,
  CLOUDFLARE_TURNSTILE_TEST_SECRETS,
  CLOUDFLARE_TURNSTILE_TEST_SITEKEYS,
  isDummyTurnstileToken,
  isTurnstileTestSecret,
  isTurnstileTestSitekey,
  resolveBackendTurnstileEnvironment,
} from '../src/common/turnstile-config';
import { OtpIntegrationController } from '../src/modules/integration/controllers/otp-integration.controller';
import { IdentityController } from '../src/modules/identity/identity.controller';
import { TURNSTILE_ACTION_KEY } from '../src/common/auth-decorators';

describe('Turnstile Environment Separation & Deployment Security', () => {
  const ORIGINAL_ENV = { ...process.env };
  const ORIGINAL_FETCH = global.fetch;

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    global.fetch = ORIGINAL_FETCH;
    jest.restoreAllMocks();
  });

  function makeContext(req: Record<string, unknown>, action: string): { reflector: Reflector; ctx: ExecutionContext } {
    const reflector = {
      getAllAndOverride: (key: string) => (key === TURNSTILE_ACTION_KEY ? action : undefined),
    } as unknown as Reflector;

    const ctx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => req,
      }),
    } as unknown as ExecutionContext;

    return { reflector, ctx };
  }

  describe('Environment resolution & fail-closed guards', () => {
    it('classifies ambiguous, missing, or production-ref environments as production (fail closed)', () => {
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: '', APP_ENV: '' })).toBe('production');
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: 'qa', APP_ENV: 'custom' })).toBe('production');
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: 'production', APP_ENV: 'development' })).toBe('production');
      expect(
        resolveBackendTurnstileEnvironment({
          NODE_ENV: 'development',
          APP_ENV: 'development',
          DATABASE_URL: 'postgresql://postgres:x@db.dmtetjahbxedugszztla.supabase.co:5432/postgres',
        }),
      ).toBe('production');
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: 'development', APP_ENV: 'development' })).toBe('development');
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: 'test', APP_ENV: '' })).toBe('development');
      expect(resolveBackendTurnstileEnvironment({ NODE_ENV: 'staging', APP_ENV: 'staging' })).toBe('staging');
    });

    it('detects Cloudflare official dummy test keys and tokens', () => {
      expect(isTurnstileTestSitekey(CLOUDFLARE_TURNSTILE_TEST_SITEKEYS[0])).toBe(true);
      expect(isTurnstileTestSecret(CLOUDFLARE_TURNSTILE_TEST_SECRETS[0])).toBe(true);
      expect(isTurnstileTestSecret(CLOUDFLARE_TURNSTILE_TEST_SECRETS[1])).toBe(true);
      expect(isTurnstileTestSitekey('0x4AAAAAAGyqNKg68e198DDM')).toBe(false);
      expect(isDummyTurnstileToken('XXXX.DUMMY.TOKEN.PASSED')).toBe(true);
      expect(isDummyTurnstileToken('real-token-value')).toBe(false);
    });

    it('blocks test secrets, test sitekeys, dev bypass flags, and localhost hostnames in production and staging', () => {
      expect(() =>
        assertBackendTurnstileDeploymentSafety({
          NODE_ENV: 'production',
          APP_ENV: 'production',
          TURNSTILE_REQUIRED: 'true',
          TURNSTILE_SECRET_KEY: CLOUDFLARE_TURNSTILE_TEST_SECRETS[0],
          TURNSTILE_HOSTNAMES: 'abfindiagov.org',
        }),
      ).toThrow(/prohibited in production/i);

      expect(() =>
        assertBackendTurnstileDeploymentSafety({
          NODE_ENV: 'staging',
          APP_ENV: 'staging',
          TURNSTILE_REQUIRED: 'true',
          TURNSTILE_SECRET_KEY: CLOUDFLARE_TURNSTILE_TEST_SECRETS[0],
          TURNSTILE_HOSTNAMES: 'localhost,abfindiagov.org',
        }),
      ).toThrow(/prohibited in staging/i);

      expect(() =>
        assertBackendTurnstileDeploymentSafety({
          NODE_ENV: 'production',
          APP_ENV: 'production',
          TURNSTILE_REQUIRED: 'true',
          TURNSTILE_SECRET_KEY: '0x4REAL_NON_TEST_SECRET_VALUE_EXAMPLE',
          TURNSTILE_HOSTNAMES: 'abfindiagov.org,localhost',
        }),
      ).toThrow(/without localhost/i);

      expect(() =>
        assertBackendTurnstileDeploymentSafety({
          NODE_ENV: 'production',
          APP_ENV: 'production',
          TURNSTILE_REQUIRED: 'true',
          TURNSTILE_SECRET_KEY: '0x4REAL_NON_TEST_SECRET_VALUE_EXAMPLE',
          TURNSTILE_HOSTNAMES: 'abfindiagov.org',
          PLATFORM_DEMO_AUTH_ENABLED: 'true',
        }),
      ).toThrow(/prohibited in production/i);

      expect(() =>
        assertBackendTurnstileDeploymentSafety({
          NODE_ENV: 'development',
          APP_ENV: 'development',
          TURNSTILE_REQUIRED: 'true',
          TURNSTILE_SECRET_KEY: CLOUDFLARE_TURNSTILE_TEST_SECRETS[0],
          TURNSTILE_HOSTNAMES: 'localhost,127.0.0.1',
        }),
      ).not.toThrow();
    });
  });

  describe('Token verification, invalid-token, duplicate-token & OTP/Auth flow checks', () => {
    it('verifies official Cloudflare dummy test token in local development & blocks replay duplicates', async () => {
      process.env.NODE_ENV = 'development';
      process.env.APP_ENV = 'development';
      process.env.TURNSTILE_REQUIRED = 'true';
      process.env.TURNSTILE_SECRET_KEY = CLOUDFLARE_TURNSTILE_TEST_SECRETS[0];
      process.env.TURNSTILE_HOSTNAMES = 'localhost,127.0.0.1';

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          hostname: 'example.com',
          metadata: { result_with_testing_key: true },
        }),
      }) as unknown as typeof fetch;

      const { reflector, ctx } = makeContext(
        {
          ip: '127.0.0.1',
          headers: {},
          body: { cfTurnstileToken: 'XXXX.DUMMY.TOKEN.PASSED', mobileNumber: '9890000001' },
        },
        'otp_login',
      );
      const guard = new TurnstileGuard(reflector);

      // 1st verification with official test token succeeds
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      // 2nd verification with identical duplicate token is rejected cleanly
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      await expect(guard.canActivate(ctx)).rejects.toThrow(/already been used/i);
    });

    it('rejects invalid Turnstile tokens (Cloudflare failure response)', async () => {
      process.env.NODE_ENV = 'development';
      process.env.APP_ENV = 'development';
      process.env.TURNSTILE_REQUIRED = 'true';
      process.env.TURNSTILE_SECRET_KEY = CLOUDFLARE_TURNSTILE_TEST_SECRETS[1]; // 2x always-fails test key
      process.env.TURNSTILE_HOSTNAMES = 'localhost,127.0.0.1';

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: false,
          'error-codes': ['invalid-input-response'],
          metadata: { result_with_testing_key: true },
        }),
      }) as unknown as typeof fetch;

      const { reflector, ctx } = makeContext(
        {
          ip: '127.0.0.1',
          headers: {},
          body: { cfTurnstileToken: 'XXXX.DUMMY.TOKEN.INVALID' },
        },
        'otp_login',
      );
      const guard = new TurnstileGuard(reflector);
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('rejects dummy tokens & testing-key metadata in Staging/Production even if client sends bypass headers', async () => {
      process.env.NODE_ENV = 'staging';
      process.env.APP_ENV = 'staging';
      process.env.TURNSTILE_REQUIRED = 'true';
      process.env.TURNSTILE_SECRET_KEY = '0x4REAL_STAGING_KEY_FOR_UNIT_TEST';
      process.env.TURNSTILE_HOSTNAMES = 'abfindiagov.org,careers.abfindiagov.org';

      // Even if a client spoofs headers/query params trying to bypass Turnstile, Staging rejects dummy tokens before fetch
      const dummyReq = makeContext(
        {
          ip: '10.0.0.1',
          headers: { 'x-bypass-turnstile': 'true', 'x-turnstile-bypass': '1' },
          query: { bypassTurnstile: 'true' },
          body: { cfTurnstileToken: 'XXXX.DUMMY.TOKEN.PASSED' },
        },
        'otp_login',
      );
      const guard1 = new TurnstileGuard(dummyReq.reflector);
      await expect(guard1.canActivate(dummyReq.ctx)).rejects.toThrow(ForbiddenException);

      // Even a non-dummy string returning metadata.result_with_testing_key=true from Cloudflare is rejected in Staging
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          hostname: 'example.com',
          metadata: { result_with_testing_key: true },
        }),
      }) as unknown as typeof fetch;

      const spoofMetaReq = makeContext(
        {
          ip: '10.0.0.1',
          headers: {},
          body: { cfTurnstileToken: 'non-dummy-string-token' },
        },
        'staff_login',
      );
      const guard2 = new TurnstileGuard(spoofMetaReq.reflector);
      await expect(guard2.canActivate(spoofMetaReq.ctx)).rejects.toThrow(ForbiddenException);
    });

    it('protects OTP login sendOtp and Identity login/register routes with @RequireTurnstile metadata', async () => {
      const otpSendMeta = Reflect.getMetadata(TURNSTILE_ACTION_KEY, OtpIntegrationController.prototype.sendOtp);
      const authLoginMeta = Reflect.getMetadata(TURNSTILE_ACTION_KEY, IdentityController.prototype.login);
      const authRegMeta = Reflect.getMetadata(TURNSTILE_ACTION_KEY, IdentityController.prototype.register);

      expect(otpSendMeta).toBe('otp_login');
      expect(authLoginMeta).toBe('staff_login');
      expect(authRegMeta).toBe('staff_login');

      // Verify OtpIntegrationController send/verify delegates cleanly once Turnstile passes
      const mockOtpService = {
        requestOtp: jest.fn().mockResolvedValue({ success: true, message: 'OTP dispatched via WhatsApp' }),
        verifyOtp: jest.fn().mockResolvedValue({ verified: true }),
      };
      const controller = new OtpIntegrationController(mockOtpService as any);
      await expect(controller.sendOtp({ mobileNumber: '9890000001' })).resolves.toMatchObject({ success: true });
      await expect(controller.verifyOtp({ mobileNumber: '9890000001', userOtp: '654321' })).resolves.toMatchObject({
        verified: true,
      });
    });
  });
});
