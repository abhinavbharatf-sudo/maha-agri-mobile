import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const ROLES_KEY = 'roles';
export const TURNSTILE_ACTION_KEY = 'turnstileAction';

/**
 * Marks a controller or route handler as intentionally public (bypasses GlobalJwtAuthGuard).
 * Only use for health probes, HMAC-signed provider webhooks, or public auth entry points.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Restricts an authenticated route to callers possessing at least one listed role.
 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

/**
 * Enforces Cloudflare Turnstile siteverify on public abuse-prone endpoints.
 */
export const RequireTurnstile = (action: string) => SetMetadata(TURNSTILE_ACTION_KEY, action);
