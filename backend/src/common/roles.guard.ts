import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, ROLES_KEY } from './auth-decorators';
import type { AuthenticatedSupabaseUser } from '../modules/integration/guards/supabase-jwt-auth.guard';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const user: AuthenticatedSupabaseUser | undefined = request?.user;
    if (!user?.sub) {
      throw new ForbiddenException('Authenticated identity missing for role verification.');
    }

    const normalizedAllowed = new Set(requiredRoles.map((r) => r.trim().toLowerCase()));
    const userRoles = await this.resolveUserRoles(user);

    if (userRoles.has('super_admin') || userRoles.has('root_super_admin')) {
      return true;
    }

    const matched = Array.from(userRoles).some((r) => normalizedAllowed.has(r));
    if (!matched) {
      throw new ForbiddenException('Insufficient role privileges for this operation.');
    }
    return true;
  }

  private async resolveUserRoles(user: AuthenticatedSupabaseUser): Promise<Set<string>> {
    const roles = new Set<string>();
    const metaRole = user.app_metadata?.role;
    if (typeof metaRole === 'string' && metaRole.trim()) {
      roles.add(metaRole.trim().toLowerCase());
    }
    if (Array.isArray(user.app_metadata?.roles)) {
      for (const r of user.app_metadata.roles) {
        if (typeof r === 'string' && r.trim()) roles.add(r.trim().toLowerCase());
      }
    }
    if (typeof user.role === 'string' && user.role.trim() && user.role !== 'authenticated') {
      roles.add(user.role.trim().toLowerCase());
    }
    if (roles.size > 0) return roles;

    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!supabaseUrl || !serviceKey) return roles;

    try {
      const resp = await fetch(
        `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/profiles?select=is_active,role:rbac_roles(key)&id=eq.${encodeURIComponent(user.sub)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey,
          },
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (resp.ok) {
        const rows = (await resp.json()) as Array<{ is_active?: boolean; role?: { key?: string } }>;
        const prof = Array.isArray(rows) ? rows[0] : undefined;
        if (prof?.is_active && typeof prof.role?.key === 'string' && prof.role.key.trim()) {
          roles.add(prof.role.key.trim().toLowerCase());
        }
      }
    } catch {
      // Fail closed with empty roles set
    }
    return roles;
  }
}
