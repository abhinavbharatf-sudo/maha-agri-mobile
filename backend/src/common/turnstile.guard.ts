import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TURNSTILE_ACTION_KEY } from './auth-decorators';
import {
  assertBackendTurnstileDeploymentSafety,
  isDummyTurnstileToken,
  isTurnstileTestSecret,
  resolveBackendTurnstileEnvironment,
} from './turnstile-config';

interface ReplayEntry {
  expiresAt: number;
}

@Injectable()
export class TurnstileGuard implements CanActivate, OnModuleInit {
  private readonly logger = new Logger(TurnstileGuard.name);
  private readonly usedTokens = new Map<string, ReplayEntry>();
  private static readonly TOKEN_REPLAY_TTL_MS = 10 * 60 * 1000;

  constructor(private readonly reflector: Reflector) {}

  onModuleInit(): void {
    assertBackendTurnstileDeploymentSafety(process.env);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const expectedAction = this.reflector.getAllAndOverride<string>(TURNSTILE_ACTION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!expectedAction) return true;

    const mode = resolveBackendTurnstileEnvironment(process.env);
    const secret = (process.env.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET || '').trim();
    const explicitlyRequired = process.env.TURNSTILE_REQUIRED === 'true';

    // Only allow omitting secret in explicit local development when TURNSTILE_REQUIRED is not set;
    // staging, production, and ambiguous environments always fail closed.
    if (!secret && !explicitlyRequired && mode === 'development') {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const token = this.extractToken(request);
    const clientIp = this.extractClientIp(request);

    await this.verifyTurnstileToken(token, expectedAction, clientIp, secret);
    return true;
  }

  private extractToken(request: any): string {
    const bodyToken = request?.body?.cfTurnstileToken ?? request?.body?.['cf-turnstile-response'];
    const headerToken = request?.headers?.['cf-turnstile-response'] ?? request?.headers?.['x-turnstile-token'];
    const raw = typeof bodyToken === 'string' ? bodyToken : typeof headerToken === 'string' ? headerToken : '';
    return raw.trim();
  }

  private extractClientIp(request: any): string {
    if (process.env.TRUST_PROXY === 'true') {
      const cfIp = request?.headers?.['cf-connecting-ip'];
      if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
    }
    return request?.ip || request?.socket?.remoteAddress || '';
  }

  async verifyTurnstileToken(
    token: string,
    expectedAction: string,
    clientIp: string,
    secretOverride?: string,
  ): Promise<void> {
    const mode = resolveBackendTurnstileEnvironment(process.env);
    const secret = (
      secretOverride ??
      (process.env.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET || '')
    ).trim();
    const expectedHostnames = new Set(
      (process.env.TURNSTILE_HOSTNAMES || '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    );

    if (!secret || !token || token.length > 2048 || expectedHostnames.size === 0) {
      throw new ForbiddenException('Bot protection verification failed.');
    }

    const usingTestSecret = isTurnstileTestSecret(secret);
    if (mode !== 'development' && (usingTestSecret || isDummyTurnstileToken(token))) {
      throw new ForbiddenException('Dummy Turnstile credentials are not permitted outside local development.');
    }

    const now = Date.now();
    for (const [k, v] of this.usedTokens.entries()) {
      if (v.expiresAt <= now) this.usedTokens.delete(k);
    }
    if (this.usedTokens.has(token)) {
      throw new ForbiddenException('Bot protection token has already been used.');
    }

    let result: any;
    try {
      const params = new URLSearchParams({
        secret,
        response: token,
      });
      if (clientIp) params.set('remoteip', clientIp);

      const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(10_000),
        body: params,
      });
      if (!resp.ok) {
        throw new Error(`Siteverify HTTP ${resp.status}`);
      }
      result = await resp.json();
    } catch (err: any) {
      this.logger.warn(`Turnstile siteverify error: ${err?.message || 'request failed'}`);
      throw new ForbiddenException('Unable to complete bot verification.');
    }

    const resultHost = typeof result?.hostname === 'string' ? result.hostname.trim().toLowerCase() : '';
    const isTestingMetadata = result?.metadata?.result_with_testing_key === true;

    if (!result?.success) {
      throw new ForbiddenException('Bot protection verification rejected.');
    }

    if (mode !== 'development' && isTestingMetadata) {
      throw new ForbiddenException('Cloudflare testing-key responses are rejected in Staging and Production.');
    }

    if (mode === 'development' && usingTestSecret) {
      // Cloudflare's official test secret returns hostname="example.com", omits action, and sets metadata.result_with_testing_key=true
      const allowedTestHost = resultHost === 'example.com' || expectedHostnames.has(resultHost);
      const actionOk = !result?.action || result.action === expectedAction;
      if (!allowedTestHost || !actionOk) {
        throw new ForbiddenException('Bot protection verification rejected.');
      }
    } else if (result?.action !== expectedAction || !expectedHostnames.has(resultHost)) {
      throw new ForbiddenException('Bot protection verification rejected.');
    }

    this.usedTokens.set(token, { expiresAt: now + TurnstileGuard.TOKEN_REPLAY_TTL_MS });
  }
}
