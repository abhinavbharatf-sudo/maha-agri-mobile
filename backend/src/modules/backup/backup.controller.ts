// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Supabase Backup Controller
// REST API endpoints for backup operations (non-production runner)
// ============================================================================

import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Logger,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import * as path from 'path';
import * as os from 'os';
import { ApiTags, ApiOperation, ApiBody, ApiParam, ApiResponse } from '@nestjs/swagger';
import { SupabaseBackupService, BackupOptions, BackupResult, RestoreOptions, BackupLayerType } from './supabase-backup.service';
import { Roles } from '../../common/auth-decorators';

const SAFE_BACKUP_ROOT = path.resolve(os.tmpdir(), 'maha-agri-backups');
const QUARANTINED_PROD_REF = 'dmtetjahbxedugszztla';

@ApiTags('Backup - Supabase Stratified Backup Operations')
@Controller('api/v1/backup')
@Roles('admin', 'super_admin')
export class BackupController {
  private readonly logger = new Logger(BackupController.name);

  constructor(private readonly backupService: SupabaseBackupService) {}

  private assertSafeEnvironment(): void {
    const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
    const appEnv = (process.env.APP_ENV || '').trim().toLowerCase();
    const projectRef = (process.env.SUPABASE_PROJECT_REF || '').trim();
    const supabaseUrl = (process.env.SUPABASE_URL || '').trim();

    if (nodeEnv === 'production' || appEnv === 'production') {
      throw new BadRequestException('Backup HTTP operations are blocked in production environment.');
    }
    if (projectRef === QUARANTINED_PROD_REF || supabaseUrl.includes(QUARANTINED_PROD_REF)) {
      throw new BadRequestException(`Backup operations are blocked for quarantined project ${QUARANTINED_PROD_REF}.`);
    }
  }

  private resolveSafeBackupPath(rawPath: string | undefined, defaultLeaf: string): string {
    const target = rawPath
      ? path.resolve(SAFE_BACKUP_ROOT, rawPath.replace(/^[\\/]+/, ''))
      : path.join(SAFE_BACKUP_ROOT, defaultLeaf);
    const rel = path.relative(SAFE_BACKUP_ROOT, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new BadRequestException('Backup path must stay inside the designated maha-agri-backups directory.');
    }
    return target;
  }

  @Post('run')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Run stratified Supabase backup (non-production only)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        outputDir: { type: 'string', description: 'Custom output directory' },
        layers: {
          type: 'array',
          items: { type: 'string', enum: ['schema', 'data', 'roles', 'auth', 'storage', 'edge-functions', 'config-secrets'] },
          description: 'Backup layers to include (default: all)'
        },
        encrypt: { type: 'boolean', description: 'Encrypt backup layers (default: true)' },
        encryptionPassphrase: { type: 'string', description: 'Custom encryption passphrase (auto-generated if not provided)' },
        compression: { type: 'boolean', description: 'Compress backup (default: false)' },
      },
    },
  })
  @ApiResponse({ status: 202, description: 'Backup started' })
  @ApiResponse({ status: 400, description: 'Invalid options' })
  async runBackup(@Body() options: BackupOptions): Promise<BackupResult> {
    this.assertSafeEnvironment();

    // Free-First mandate: never run heavy backup jobs inside main NestJS web process unless explicitly enabled
    if (process.env.ENABLE_IN_PROCESS_BACKUP !== 'true') {
      throw new BadRequestException(
        'In-process backup execution is disabled. Run backend/scripts/run-supabase-backup.ts outside the NestJS process.',
      );
    }

    const safeOutputDir = this.resolveSafeBackupPath(options?.outputDir, `backup-${Date.now()}`);
    this.logger.log(`In-process non-production backup requested -> ${safeOutputDir}`);

    return this.backupService.runBackup({
      ...options,
      outputDir: safeOutputDir,
      encryptionPassphrase: undefined, // Never log passphrase; auto-generated or passed cleanly when external
    });
  }

  @Get('status/:backupId')
  @ApiOperation({ summary: 'Get backup status by ID' })
  @ApiParam({ name: 'backupId', description: 'Backup directory name or ID' })
  @ApiResponse({ status: 200, description: 'Backup status' })
  @ApiResponse({ status: 404, description: 'Backup not found' })
  async getBackupStatus(@Param('backupId') backupId: string) {
    // This would check a backup registry or filesystem
    // For now, return a placeholder
    return {
      backupId,
      status: 'unknown',
      message: 'Backup status tracking requires persistent registry - not implemented',
    };
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify backup manifest and layer integrity' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        manifestPath: { type: 'string', description: 'Path to manifest.json' },
      },
      required: ['manifestPath'],
    },
  })
  @ApiResponse({ status: 200, description: 'Verification result' })
  async verifyBackup(@Body('manifestPath') manifestPath: string) {
    if (!manifestPath) {
      throw new BadRequestException('manifestPath is required');
    }
    const safeManifestPath = this.resolveSafeBackupPath(manifestPath, 'manifest.json');
    return this.backupService.verifyBackup(safeManifestPath);
  }

  @Post('restore')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Restore from backup (disposable PostgreSQL only - TESTING)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        manifestPath: { type: 'string', description: 'Path to manifest.json' },
        targetProjectRef: { type: 'string', description: 'Target Supabase project ref' },
        layers: {
          type: 'array',
          items: { type: 'string', enum: ['schema', 'data', 'roles', 'auth', 'storage', 'edge-functions', 'config-secrets'] },
          description: 'Layers to restore (default: all)'
        },
        encryptionPassphrase: { type: 'string', description: 'Encryption passphrase for encrypted backups' },
        dryRun: { type: 'boolean', description: 'Perform dry run without actual restore (default: true)' },
      },
      required: ['manifestPath'],
    },
  })
  @ApiResponse({ status: 202, description: 'Restore started' })
  @ApiResponse({ status: 400, description: 'Invalid options' })
  async restoreBackup(@Body() options: RestoreOptions) {
    this.assertSafeEnvironment();
    if (!options?.manifestPath) {
      throw new BadRequestException('manifestPath is required');
    }
    if (process.env.ENABLE_IN_PROCESS_BACKUP !== 'true') {
      throw new BadRequestException(
        'In-process restore execution is disabled. Run restore tests against an external disposable PostgreSQL 16 instance.',
      );
    }

    const safeManifestPath = this.resolveSafeBackupPath(options.manifestPath, 'manifest.json');
    this.logger.log(`Non-production restore dryRun=${Boolean(options.dryRun ?? true)} requested`);

    return this.backupService.restoreBackup({
      ...options,
      manifestPath: safeManifestPath,
      dryRun: true,
    });
  }

  @Get('layers')
  @ApiOperation({ summary: 'Get available backup layer types' })
  @ApiResponse({ status: 200, description: 'List of backup layer types' })
  async getBackupLayers(): Promise<{ layers: BackupLayerType[]; descriptions: Record<string, string> }> {
    const layers: BackupLayerType[] = ['schema', 'data', 'roles', 'auth', 'storage', 'edge-functions', 'config-secrets'];
    const descriptions: Record<string, string> = {
      schema: 'PostgreSQL schema definitions (tables, indexes, constraints, views)',
      data: 'All table data as INSERT statements',
      roles: 'PostgreSQL roles, permissions, and grants',
      auth: 'GoTrue auth users, identities, sessions, and MFA factors',
      storage: 'Storage bucket metadata and object references',
      'edge-functions': 'Edge Function definitions and configurations',
      'config-secrets': 'Project configuration and non-sensitive settings',
    };
    return { layers, descriptions };
  }

  @Get('health')
  @ApiOperation({ summary: 'Check backup service health' })
  @ApiResponse({ status: 200, description: 'Backup service health status' })
  async healthCheck(): Promise<{ healthy: boolean; initialized: boolean }> {
    return {
      healthy: this.backupService.isHealthy(),
      initialized: this.backupService.isHealthy(),
    };
  }
}