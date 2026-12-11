import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';

export interface AuthenticatedSupabaseUser {
  id: string;
  sub: string;
  email?: string;
  role?: string;
  app_metadata?: Record<string, any>;
}

function decodeBase64UrlJson<T = Record<string, any>>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

@Injectable()
export class SupabaseJwtAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader: string = request?.headers?.authorization || request?.headers?.Authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const token = match?.[1]?.trim();

    if (!token) {
      throw new UnauthorizedException('Bearer authentication token is required.');
    }

    const jwtSecret = process.env.SUPABASE_JWT_SECRET;
    if (jwtSecret) {
      const user = this.verifyHs256Jwt(token, jwtSecret);
      request.user = user;
      return true;
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseApiKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
    if (supabaseUrl && supabaseApiKey) {
      const user = await this.verifyWithSupabaseAuth(token, supabaseUrl, supabaseApiKey);
      request.user = user;
      return true;
    }

    throw new UnauthorizedException('JWT verification is not configured on this server.');
  }

  private verifyHs256Jwt(token: string, secret: string): AuthenticatedSupabaseUser {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Malformed authentication token.');
    }

    const [headerB64, payloadB64, sigB64] = parts;
    let header: { alg?: string; typ?: string };
    let payload: Record<string, any>;
    try {
      header = decodeBase64UrlJson(headerB64);
      payload = decodeBase64UrlJson(payloadB64);
    } catch {
      throw new UnauthorizedException('Invalid authentication token encoding.');
    }

    if (header.alg !== 'HS256') {
      throw new UnauthorizedException('Unsupported authentication token algorithm.');
    }

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();

    let providedSig: Buffer;
    try {
      const normSig = sigB64.replace(/-/g, '+').replace(/_/g, '/');
      const paddedSig = normSig.padEnd(normSig.length + ((4 - (normSig.length % 4)) % 4), '=');
      providedSig = Buffer.from(paddedSig, 'base64');
    } catch {
      throw new UnauthorizedException('Invalid authentication token signature.');
    }

    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      throw new UnauthorizedException('Authentication token signature verification failed.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || nowSec >= payload.exp) {
      throw new UnauthorizedException('Authentication token has expired.');
    }
    if (typeof payload.nbf === 'number' && nowSec < payload.nbf) {
      throw new UnauthorizedException('Authentication token is not yet valid.');
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Authentication token missing subject claim.');
    }

    return {
      id: payload.sub,
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      role: typeof payload.role === 'string' ? payload.role : undefined,
      app_metadata: typeof payload.app_metadata === 'object' && payload.app_metadata ? payload.app_metadata : undefined,
    };
  }

  private async verifyWithSupabaseAuth(
    token: string,
    supabaseUrl: string,
    apiKey: string,
  ): Promise<AuthenticatedSupabaseUser> {
    try {
      const resp = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: apiKey,
        },
      });
      if (!resp.ok) {
        throw new UnauthorizedException('Invalid or expired session token.');
      }
      const user = (await resp.json()) as Record<string, any>;
      if (!user?.id || typeof user.id !== 'string') {
        throw new UnauthorizedException('Authenticated user identity missing.');
      }
      return {
        id: user.id,
        sub: user.id,
        email: typeof user.email === 'string' ? user.email : undefined,
        role: typeof user.role === 'string' ? user.role : undefined,
        app_metadata: typeof user.app_metadata === 'object' && user.app_metadata ? user.app_metadata : undefined,
      };
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Unable to validate authentication token.');
    }
  }
}
