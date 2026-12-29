import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedSupabaseUser } from '../guards/supabase-jwt-auth.guard';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedSupabaseUser | undefined => {
    const req = ctx.switchToHttp().getRequest();
    return req?.user;
  },
);
