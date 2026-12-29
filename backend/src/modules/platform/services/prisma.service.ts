// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Platform Core: Prisma ORM Service (PostgreSQL Multi-Schema Engine)
// Provides resilient database connectivity and transactions across all modules
// ============================================================================

import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

function resolvePooledDatabaseUrl(): string | undefined {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw || (!raw.startsWith('postgres://') && !raw.startsWith('postgresql://'))) {
    return undefined;
  }
  try {
    const parsed = new URL(raw);
    const isPooler = parsed.port === '6543' || parsed.hostname.includes('pooler.supabase.com');
    if (!isPooler) return undefined;
    let changed = false;
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '30');
      changed = true;
    }
    if (!parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', '20');
      changed = true;
    }
    return changed ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private isConnected = false;

  constructor() {
    const tunedUrl = resolvePooledDatabaseUrl();
    super({
      ...(tunedUrl ? { datasources: { db: { url: tunedUrl } } } : {}),
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }

  async onModuleInit() {
    try {
      await this.$connect();
      this.isConnected = true;
      this.logger.log('Connected to PostgreSQL multi-schema database via Prisma');
    } catch (err: any) {
      this.isConnected = false;
      this.logger.warn(`Prisma $connect notice: ${err.message}. Operating with resilient fallback.`);
    }
  }

  async onModuleDestroy() {
    if (this.isConnected) {
      await this.$disconnect();
    }
  }

  get isDbConnected(): boolean {
    return this.isConnected;
  }
}
