// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Production Health Probes & Supabase/PostgreSQL Connectivity Service
// Provides actual database connectivity verification for readiness probes
// ============================================================================

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../platform/services/prisma.service';
import { ConfigService } from '@nestjs/config';

export interface DatabaseHealthStatus {
  status: 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED';
  latencyMs: number;
  details: {
    prismaConnected: boolean;
    poolStatus: string;
    schemaCount: number;
    timestamp: string;
  };
}

export interface HealthCheckResult {
  overall: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';
  checks: {
    database: DatabaseHealthStatus;
    uptime: {
      status: 'UP';
      uptimeSeconds: number;
      timestamp: string;
    };
  };
  timestamp: string;
}

@Injectable()
export class HealthService implements OnModuleInit {
  private readonly logger = new Logger(HealthService.name);
  private readonly startTime = Date.now();
  private healthChecksTotal = 0;
  private lastDatabaseLatencyMs = -1;

  constructor(
    private readonly prismaService: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.logger.log('HealthService initialized');
  }

  getLiveness(): { status: string; uptimeSeconds: number; timestamp: string } {
    return {
      status: 'UP',
      uptimeSeconds: Math.floor((Date.now() - this.startTime) / 1000),
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(): Promise<HealthCheckResult> {
    const databaseCheck = await this.checkDatabaseConnectivity();

    const overallStatus = databaseCheck.status === 'CONNECTED'
      ? 'HEALTHY'
      : databaseCheck.status === 'DEGRADED'
        ? 'DEGRADED'
        : 'UNHEALTHY';

    return {
      overall: overallStatus,
      checks: {
        database: databaseCheck,
        uptime: {
          status: 'UP',
          uptimeSeconds: Math.floor((Date.now() - this.startTime) / 1000),
          timestamp: new Date().toISOString(),
        },
      },
      timestamp: new Date().toISOString(),
    };
  }

  async checkDatabaseConnectivity(): Promise<DatabaseHealthStatus> {
    const startTime = Date.now();
    const timestamp = new Date().toISOString();
    this.healthChecksTotal += 1;

    try {
      if (!this.prismaService.isDbConnected) {
        this.lastDatabaseLatencyMs = -1;
        return {
          status: 'DISCONNECTED',
          latencyMs: -1,
          details: {
            prismaConnected: false,
            poolStatus: 'NOT_CONNECTED',
            schemaCount: 0,
            timestamp,
          },
        };
      }

      // Test query to verify actual database connectivity
      const result = await this.prismaService.$queryRaw<{ current_database: string }[]>`
        SELECT current_database() as current_database
      `;

      const latencyMs = Date.now() - startTime;
      this.lastDatabaseLatencyMs = latencyMs;

      // Get schema information
      const schemas = await this.prismaService.$queryRaw<{ schema_name: string }[]>`
        SELECT schema_name FROM information_schema.schemata
        WHERE schema_name IN ('platform', 'edp', 'soil', 'workforce', 'farmer', 'ops', 'scale', 'security', 'integration')
        ORDER BY schema_name
      `;

      // Determine pool status based on latency
      let poolStatus = 'HEALTHY';
      if (latencyMs > 1000) {
        poolStatus = 'HIGH_LATENCY';
      } else if (latencyMs > 500) {
        poolStatus = 'ELEVATED_LATENCY';
      }

      return {
        status: 'CONNECTED',
        latencyMs,
        details: {
          prismaConnected: true,
          poolStatus,
          schemaCount: schemas.length,
          timestamp,
        },
      };
    } catch (error: any) {
      const latencyMs = Date.now() - startTime;
      this.lastDatabaseLatencyMs = -1;
      this.logger.warn(`Database connectivity check failed: ${error.message}`);

      return {
        status: 'DISCONNECTED',
        latencyMs,
        details: {
          prismaConnected: false,
          poolStatus: 'ERROR',
          schemaCount: 0,
          timestamp,
        },
      };
    }
  }

  getPrometheusMetrics(): string {
    const processMemory = process.memoryUsage();
    const uptimeSeconds = Math.floor((Date.now() - this.startTime) / 1000);

    return `
# HELP maha_agri_uptime_seconds Total application uptime in seconds
# TYPE maha_agri_uptime_seconds counter
maha_agri_uptime_seconds ${uptimeSeconds}

# HELP process_heap_bytes Process heap memory usage in bytes
# TYPE process_heap_bytes gauge
process_heap_bytes ${processMemory.heapUsed}

# HELP maha_agri_health_checks_total Total Database Readiness Checks Executed
# TYPE maha_agri_health_checks_total counter
maha_agri_health_checks_total ${this.healthChecksTotal}

# HELP maha_agri_database_latency_ms Last measured database query latency in milliseconds (-1 if disconnected)
# TYPE maha_agri_database_latency_ms gauge
maha_agri_database_latency_ms ${this.lastDatabaseLatencyMs}
    `.trim();
  }
}