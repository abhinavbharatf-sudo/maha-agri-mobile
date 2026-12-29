// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Supabase Backup Service - Stratified Backup Runner
// Runs outside NestJS process for non-production backup operations
// ============================================================================

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface BackupManifest {
  version: string;
  timestamp: string;
  projectRef: string;
  environment: string;
  layers: BackupLayer[];
  totalSizeBytes: number;
  sha256: string;
  encryption: EncryptionInfo;
}

export interface BackupLayer {
  name: string;
  type: 'schema' | 'data' | 'roles' | 'auth' | 'storage' | 'edge-functions' | 'config-secrets';
  description: string;
  filePath: string;
  fileSizeBytes: number;
  fileHashSha256: string;
  recordCount?: number;
  tables?: string[];
  startedAt: string;
  completedAt: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  error?: string;
}

export interface EncryptionInfo {
  enabled: boolean;
  algorithm: string;
  keyDerivation: string;
  iterations: number;
  perLayerSaltAndIv: boolean;
  salt: string;
  iv: string;
  keyHashSha256: string; // Empty when per-layer salt/iv are embedded directly in each encrypted artifact
}

export interface BackupOptions {
  outputDir?: string;
  layers?: BackupLayerType[];
  encrypt?: boolean;
  encryptionPassphrase?: string;
  compression?: boolean;
  maxStorageBytes?: number;
}

export type BackupLayerType = 'schema' | 'data' | 'roles' | 'auth' | 'storage' | 'edge-functions' | 'config-secrets';

export interface RestoreOptions {
  manifestPath: string;
  targetProjectRef?: string;
  layers?: BackupLayerType[];
  encryptionPassphrase?: string;
  dryRun?: boolean;
}

export interface BackupResult {
  success: boolean;
  manifest: BackupManifest | null;
  outputPath: string;
  durationMs: number;
  errors: string[];
}

const BACKUP_LAYER_ORDER: BackupLayerType[] = [
  'schema',
  'data',
  'roles',
  'auth',
  'storage',
  'edge-functions',
  'config-secrets',
];

const SCHEMA_EXCLUDE_PATTERNS = [
  '_prisma_migrations',
  'pg_',
  'information_schema',
  'auth.', // Auth schema handled separately
  'storage.', // Storage schema handled separately
];

const PBKDF2_ITERATIONS = 600_000;
const QUARANTINED_PROD_REF = 'dmtetjahbxedugszztla';
const DEFAULT_MAX_STORAGE_BACKUP_BYTES = 100 * 1024 * 1024; // 100MB safety cap for Free Plan egress

@Injectable()
export class SupabaseBackupService implements OnModuleInit {
  private readonly logger = new Logger(SupabaseBackupService.name);
  private supabaseClient: SupabaseClient | null = null;
  private adminClient: SupabaseClient | null = null;
  private isInitialized = false;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.initializeClients();
  }

  private async initializeClients(): Promise<void> {
    const supabaseUrl = this.configService.get<string>('SUPABASE_URL');
    const serviceRoleKey = this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = this.configService.get<string>('SUPABASE_ANON_KEY');

    if (!supabaseUrl || !serviceRoleKey) {
      this.logger.warn('Supabase credentials not configured. Backup service will operate in degraded mode.');
      return;
    }

    // Service role client for admin operations
    this.adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      db: { schema: 'public' },
    });

    // Anon client for storage operations
    this.supabaseClient = createClient(supabaseUrl, anonKey || serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    this.isInitialized = true;
    this.logger.log('SupabaseBackupService initialized');
  }

  private validateInitialization(): void {
    const projectRef = (this.configService.get<string>('SUPABASE_PROJECT_REF') || '').trim();
    const supabaseUrl = (this.configService.get<string>('SUPABASE_URL') || '').trim();
    if (projectRef === QUARANTINED_PROD_REF || supabaseUrl.includes(QUARANTINED_PROD_REF)) {
      throw new Error(`Access blocked: ${QUARANTINED_PROD_REF} is strictly quarantined.`);
    }
    if (!this.isInitialized || !this.adminClient) {
      throw new Error('Backup service not initialized. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY configuration.');
    }
  }

  /**
   * Computes deterministic SHA-256 over canonical manifest (with sha256 cleared).
   */
  computeManifestSha256(manifest: BackupManifest): string {
    const canonical: BackupManifest = { ...manifest, sha256: '' };
    return createHash('sha256').update(JSON.stringify(canonical, null, 2)).digest('hex');
  }

  /**
   * Main backup orchestration - runs stratified backup layers
   */
  async runBackup(options: BackupOptions = {}): Promise<BackupResult> {
    this.validateInitialization();
    const startTime = Date.now();

    const outputDir = options.outputDir || path.join(os.tmpdir(), 'maha-agri-backups', `backup-${Date.now()}`);
    const layersToRun = options.layers || BACKUP_LAYER_ORDER;
    const encrypt = options.encrypt !== false; // default true
    const passphrase = options.encryptionPassphrase || this.generatePassphrase();

    this.logger.log(`Starting backup to ${outputDir}`);
    this.logger.log(`Layers: ${layersToRun.join(', ')}`);
    this.logger.log(`Encryption: ${encrypt ? 'enabled' : 'disabled'}`);

    await fs.mkdir(outputDir, { recursive: true });

    const manifest: BackupManifest = {
      version: '1.1.0',
      timestamp: new Date().toISOString(),
      projectRef: this.configService.get<string>('SUPABASE_PROJECT_REF') || 'unknown',
      environment: this.configService.get<string>('APP_ENV') || this.configService.get<string>('NODE_ENV') || 'development',
      layers: [],
      totalSizeBytes: 0,
      sha256: '',
      encryption: {
        enabled: encrypt,
        algorithm: encrypt ? 'aes-256-gcm' : 'none',
        keyDerivation: encrypt ? 'pbkdf2-sha256' : 'none',
        iterations: encrypt ? PBKDF2_ITERATIONS : 0,
        perLayerSaltAndIv: encrypt,
        salt: encrypt ? 'embedded-per-layer' : '',
        iv: encrypt ? 'embedded-per-layer' : '',
        keyHashSha256: '',
      },
    };

    const errors: string[] = [];

    try {
      for (const layerType of layersToRun) {
        const layerResult = await this.runBackupLayer(
          layerType,
          outputDir,
          encrypt,
          passphrase,
          options.maxStorageBytes ?? DEFAULT_MAX_STORAGE_BACKUP_BYTES,
        );
        manifest.layers.push(layerResult);

        if (layerResult.status === 'failed') {
          errors.push(`Layer ${layerType} failed: ${layerResult.error}`);
        }
      }

      // Calculate total size and deterministic manifest hash
      manifest.totalSizeBytes = manifest.layers.reduce((sum, l) => sum + l.fileSizeBytes, 0);
      manifest.sha256 = this.computeManifestSha256(manifest);

      const manifestPath = path.join(outputDir, 'manifest.json');
      await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

      const durationMs = Date.now() - startTime;
      this.logger.log(`Backup completed in ${durationMs}ms. Output: ${outputDir}`);

      return {
        success: errors.length === 0,
        manifest,
        outputPath: outputDir,
        durationMs,
        errors,
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Backup failed: ${errorMsg}`);
      errors.push(errorMsg);

      return {
        success: false,
        manifest: null,
        outputPath: outputDir,
        durationMs: Date.now() - startTime,
        errors,
      };
    }
  }

  private async runBackupLayer(
    layerType: BackupLayerType,
    outputDir: string,
    encrypt: boolean,
    passphrase: string,
    maxStorageBytes: number,
  ): Promise<BackupLayer> {
    const startedAt = new Date().toISOString();
    const fileName = `${layerType}.backup${encrypt ? '.enc' : ''}`;
    const filePath = path.join(outputDir, fileName);

    const layer: BackupLayer = {
      name: layerType,
      type: layerType,
      description: this.getLayerDescription(layerType),
      filePath,
      fileSizeBytes: 0,
      fileHashSha256: '',
      startedAt,
      completedAt: '',
      status: 'running',
    };

    this.logger.log(`Running backup layer: ${layerType}`);

    try {
      let content: string | Buffer = '';

      switch (layerType) {
        case 'schema':
          content = await this.backupSchema();
          break;
        case 'data':
          content = await this.backupData();
          break;
        case 'roles':
          content = await this.backupRoles();
          break;
        case 'auth':
          content = await this.backupAuth();
          break;
        case 'storage':
          content = await this.backupStorage(outputDir, encrypt, passphrase, maxStorageBytes);
          break;
        case 'edge-functions':
          content = await this.backupEdgeFunctions();
          break;
        case 'config-secrets':
          content = await this.backupConfigSecrets();
          break;
      }

      // Encrypt if enabled
      let finalContent: Buffer;
      const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
      if (encrypt && rawBuf.length > 0) {
        finalContent = await this.encryptContent(rawBuf, passphrase);
      } else {
        finalContent = rawBuf;
      }

      // Write layer file
      await fs.writeFile(filePath, finalContent);

      // Calculate hash
      layer.fileHashSha256 = createHash('sha256').update(finalContent).digest('hex');
      layer.fileSizeBytes = finalContent.length;
      layer.completedAt = new Date().toISOString();
      layer.status = 'completed';

      this.logger.log(`Layer ${layerType} completed: ${layer.fileSizeBytes} bytes, SHA256: ${layer.fileHashSha256.substring(0, 16)}...`);

      return layer;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      layer.status = 'failed';
      layer.error = errorMsg;
      layer.completedAt = new Date().toISOString();
      this.logger.error(`Layer ${layerType} failed: ${errorMsg}`);
      return layer;
    }
  }

  /**
   * Schema backup - PostgreSQL schema dump (fails honestly if dump RPC unavailable)
   */
  private async backupSchema(): Promise<string> {
    const { data, error } = await this.adminClient!.rpc('get_schema_dump', {
      exclude_patterns: SCHEMA_EXCLUDE_PATTERNS,
    });

    if (error || !data) {
      throw new Error(
        `Schema dump requires pg_dump or installed get_schema_dump RPC: ${error?.message || 'empty response'}`,
      );
    }

    return data;
  }

  /**
   * Data backup - paginated table data dump using schema-qualified PostgREST queries
   */
  private async backupData(): Promise<string> {
    const { data: tables, error } = await this.adminClient!.rpc('get_user_tables_list');

    if (error) {
      throw new Error(
        `Data layer requires pg_dump or get_user_tables_list RPC (PostgREST cannot query information_schema directly): ${error.message}`,
      );
    }

    let output = `-- Data backup generated at ${new Date().toISOString()}\n`;
    let totalRows = 0;
    const pageSize = 1000;

    for (const table of (tables as Array<{ table_schema: string; table_name: string }>) || []) {
      let from = 0;
      while (true) {
        const { data: rows, error: rowError } = await this.adminClient!
          .schema(table.table_schema)
          .from(table.table_name)
          .select('*')
          .range(from, from + pageSize - 1);

        if (rowError) {
          throw new Error(`Failed reading ${table.table_schema}.${table.table_name}: ${rowError.message}`);
        }

        if (!rows || rows.length === 0) break;

        if (from === 0) {
          output += `\n-- Table: ${table.table_schema}.${table.table_name}\n`;
        }
        for (const row of rows) {
          const columns = Object.keys(row).map(c => `"${c.replace(/"/g, '""')}"`).join(', ');
          const values = Object.values(row).map(v =>
            v === null ? 'NULL' :
            typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` :
            typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` :
            v
          ).join(', ');
          output += `INSERT INTO "${table.table_schema}"."${table.table_name}" (${columns}) VALUES (${values});\n`;
        }
        totalRows += rows.length;
        if (rows.length < pageSize) break;
        from += pageSize;
      }
    }

    output += `\n-- Total rows: ${totalRows}\n`;
    return output;
  }

  /**
   * Roles backup - PostgreSQL roles and permissions (fails honestly if dump RPC unavailable)
   */
  private async backupRoles(): Promise<string> {
    const { data, error } = await this.adminClient!.rpc('get_roles_dump');

    if (error || !data) {
      throw new Error(
        `Roles dump requires pg_dump --roles-only or installed get_roles_dump RPC: ${error?.message || 'empty response'}`,
      );
    }

    return data;
  }

  /**
   * Auth backup - GoTrue users, identities, sessions, MFA
   */
  private async backupAuth(): Promise<string> {
    // Auth data is in auth schema - use admin client with auth schema
    const authClient = createClient(
      this.configService.get<string>('SUPABASE_URL')!,
      this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { autoRefreshToken: false, persistSession: false }, db: { schema: 'auth' } }
    );

    const [users, identities, sessions, mfaFactors] = await Promise.all([
      authClient.from('users').select('*'),
      authClient.from('identities').select('*'),
      authClient.from('sessions').select('*'),
      authClient.from('mfa_factors').select('*'),
    ]);

    const output = `-- Auth backup generated at ${new Date().toISOString()}\n` +
      `-- Users: ${users.data?.length || 0}\n` +
      `-- Identities: ${identities.data?.length || 0}\n` +
      `-- Sessions: ${sessions.data?.length || 0}\n` +
      `-- MFA Factors: ${mfaFactors.data?.length || 0}\n\n` +
      `-- USERS\n` + JSON.stringify(users.data, null, 2) + `\n\n` +
      `-- IDENTITIES\n` + JSON.stringify(identities.data, null, 2) + `\n\n` +
      `-- SESSIONS\n` + JSON.stringify(sessions.data, null, 2) + `\n\n` +
      `-- MFA_FACTORS\n` + JSON.stringify(mfaFactors.data, null, 2);

    return output;
  }

  /**
   * Storage backup - exports bucket/object metadata AND recursively downloads actual Storage binaries
   */
  private async listStorageObjectsRecursive(
    bucketName: string,
    prefix: string,
  ): Promise<Array<{ objectPath: string; size: number; mimetype?: string; createdAt?: string; updatedAt?: string; etag?: string }>> {
    const collected: Array<{ objectPath: string; size: number; mimetype?: string; createdAt?: string; updatedAt?: string; etag?: string }> = [];
    const queue: string[] = [prefix];

    while (queue.length > 0) {
      const currentPrefix = queue.shift()!;
      let offset = 0;
      const limit = 1000;

      while (true) {
        const { data: entries, error } = await this.adminClient!.storage
          .from(bucketName)
          .list(currentPrefix, { limit, offset, sortBy: { column: 'name', order: 'asc' } });

        if (error) throw error;
        if (!entries || entries.length === 0) break;

        for (const entry of entries) {
          const fullPath = currentPrefix ? `${currentPrefix}/${entry.name}` : entry.name;
          if (entry.id === null && !entry.metadata) {
            queue.push(fullPath);
          } else {
            collected.push({
              objectPath: fullPath,
              size: Number(entry.metadata?.size || 0),
              mimetype: entry.metadata?.mimetype,
              createdAt: entry.created_at,
              updatedAt: entry.updated_at,
              etag: entry.metadata?.etag,
            });
          }
        }

        if (entries.length < limit) break;
        offset += limit;
      }
    }

    return collected;
  }

  private async backupStorage(
    outputDir: string,
    encrypt: boolean,
    passphrase: string,
    maxStorageBytes: number,
  ): Promise<string> {
    const { data: buckets, error } = await this.adminClient!.storage.listBuckets();
    if (error) throw error;

    const storageDir = path.join(outputDir, 'storage-files');
    await fs.mkdir(storageDir, { recursive: true });

    let totalDownloadedBytes = 0;
    const records: Array<Record<string, unknown>> = [];

    for (const bucket of buckets || []) {
      const objects = await this.listStorageObjectsRecursive(bucket.name, '');
      for (const obj of objects) {
        const { data: fileBlob, error: dlError } = await this.adminClient!.storage
          .from(bucket.name)
          .download(obj.objectPath);

        if (dlError || !fileBlob) {
          throw new Error(`Failed downloading storage binary ${bucket.name}/${obj.objectPath}: ${dlError?.message || 'empty body'}`);
        }

        const rawBytes = Buffer.from(await fileBlob.arrayBuffer());
        totalDownloadedBytes += rawBytes.length;
        if (totalDownloadedBytes > maxStorageBytes) {
          throw new Error(`Storage backup aborted: downloaded bytes (${totalDownloadedBytes}) exceeded safety cap (${maxStorageBytes})`);
        }

        const safeRelPath = obj.objectPath.replace(/\.\./g, '_').replace(/^\/+/, '');
        const destFile = path.join(storageDir, bucket.name, `${safeRelPath}${encrypt ? '.enc' : ''}`);
        await fs.mkdir(path.dirname(destFile), { recursive: true });
        const payload = encrypt ? await this.encryptContent(rawBytes, passphrase) : rawBytes;
        await fs.writeFile(destFile, payload);

        records.push({
          bucket: bucket.name,
          public: bucket.public,
          objectPath: obj.objectPath,
          localFile: path.relative(outputDir, destFile),
          rawSize: rawBytes.length,
          rawSha256: createHash('sha256').update(rawBytes).digest('hex'),
          storedSize: payload.length,
          storedSha256: createHash('sha256').update(payload).digest('hex'),
          mimetype: obj.mimetype,
          createdAt: obj.createdAt,
          updatedAt: obj.updatedAt,
          etag: obj.etag,
        });
      }
    }

    return JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        bucketCount: buckets?.length || 0,
        objectCount: records.length,
        totalRawBytes: totalDownloadedBytes,
        buckets: (buckets || []).map(b => ({ name: b.name, public: b.public })),
        objects: records,
      },
      null,
      2,
    );
  }

  /**
   * Edge Functions backup - exports local repository function sources when present
   */
  private async backupEdgeFunctions(): Promise<string> {
    const candidateDirs = [
      path.resolve(process.cwd(), 'supabase', 'functions'),
      path.resolve(process.cwd(), '..', 'supabase', 'functions'),
    ];
    for (const dir of candidateDirs) {
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const fnDirs = entries.filter(e => e.isDirectory()).map(e => e.name);
        if (fnDirs.length > 0) {
          const files: Array<{ name: string; file: string; sha256: string; content: string }> = [];
          for (const fnName of fnDirs) {
            const indexPath = path.join(dir, fnName, 'index.ts');
            try {
              const src = await fs.readFile(indexPath, 'utf-8');
              files.push({
                name: fnName,
                file: path.relative(dir, indexPath),
                sha256: createHash('sha256').update(src).digest('hex'),
                content: src,
              });
            } catch {
              // Skip folders without index.ts
            }
          }
          return JSON.stringify({ sourceDir: dir, generatedAt: new Date().toISOString(), functions: files }, null, 2);
        }
      } catch {
        // Check next candidate
      }
    }
    throw new Error('Edge Functions backup failed: no supabase/functions directory found locally.');
  }

  /**
   * Config/Secrets backup - environment variables and project config
   */
  private async backupConfigSecrets(): Promise<string> {
    // In production, this would use Supabase Management API
    // For now, we record the non-sensitive config
    const projectRef = this.configService.get<string>('SUPABASE_PROJECT_REF');
    const url = this.configService.get<string>('SUPABASE_URL');

    return `-- Config/Secrets backup generated at ${new Date().toISOString()}\n` +
           `-- Project Ref: ${projectRef}\n` +
           `-- URL: ${url}\n` +
           `-- Note: Secrets (service_role_key, anon_key, db_password) are NOT included for security\n` +
           `-- Use Supabase Dashboard or CLI to export secrets separately\n`;
  }

  private getLayerDescription(layerType: BackupLayerType): string {
    const descriptions: Record<BackupLayerType, string> = {
      schema: 'PostgreSQL schema definitions (tables, indexes, constraints, views)',
      data: 'All table data as INSERT statements',
      roles: 'PostgreSQL roles, permissions, and grants',
      auth: 'GoTrue auth users, identities, sessions, and MFA factors',
      storage: 'Storage bucket metadata and object references',
      'edge-functions': 'Edge Function definitions and configurations',
      'config-secrets': 'Project configuration and non-sensitive settings',
    };
    return descriptions[layerType];
  }

  /**
   * Encrypt content using AES-256-GCM with PBKDF2-SHA256 (600,000 iterations per OWASP)
   */
  async encryptContent(content: Buffer, passphrase: string): Promise<Buffer> {
    const crypto = await import('crypto');

    const salt = crypto.randomBytes(32);
    const iv = crypto.randomBytes(16);
    const key = crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, 32, 'sha256');

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(content), cipher.final()]);
    const authTag = cipher.getAuthTag();

    // Format: salt (32) + iv (16) + authTag (16) + encrypted content
    return Buffer.concat([salt, iv, authTag, encrypted]);
  }

  /**
   * Decrypt content
   */
  async decryptContent(encryptedContent: Buffer, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<Buffer> {
    const crypto = await import('crypto');

    if (encryptedContent.length < 64) {
      throw new Error('Invalid encrypted content: too short');
    }

    const salt = encryptedContent.subarray(0, 32);
    const iv = encryptedContent.subarray(32, 48);
    const authTag = encryptedContent.subarray(48, 64);
    const content = encryptedContent.subarray(64);

    const key = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    return Buffer.concat([decipher.update(content), decipher.final()]);
  }

  private generatePassphrase(): string {
    const crypto = require('crypto');
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Verify backup manifest integrity and every completed layer artifact
   */
  async verifyBackup(manifestPath: string): Promise<{ valid: boolean; errors: string[] }> {
    const errors: string[] = [];

    try {
      const manifestContent = await fs.readFile(manifestPath, 'utf-8');
      const manifest: BackupManifest = JSON.parse(manifestContent);

      // Verify manifest hash deterministically over canonical payload (sha256='')
      const computedHash = this.computeManifestSha256(manifest);
      if (computedHash !== manifest.sha256) {
        errors.push(`Manifest hash mismatch: expected ${manifest.sha256}, got ${computedHash}`);
      }

      // Verify each layer
      for (const layer of manifest.layers) {
        if (layer.status === 'failed') {
          errors.push(`Layer ${layer.name} previously failed: ${layer.error || 'unknown error'}`);
          continue;
        }
        try {
          const layerContent = await fs.readFile(layer.filePath);
          const layerHash = createHash('sha256').update(layerContent).digest('hex');

          if (layerHash !== layer.fileHashSha256) {
            errors.push(`Layer ${layer.name} hash mismatch: expected ${layer.fileHashSha256}, got ${layerHash}`);
          }

          if (layer.fileSizeBytes !== layerContent.length) {
            errors.push(`Layer ${layer.name} size mismatch: expected ${layer.fileSizeBytes}, got ${layerContent.length}`);
          }
        } catch (e) {
          errors.push(`Layer ${layer.name} file not found or unreadable: ${e}`);
        }
      }

      return { valid: errors.length === 0, errors };
    } catch (error) {
      errors.push(`Failed to read manifest: ${error}`);
      return { valid: false, errors };
    }
  }

  /**
   * Restore from backup (for testing in disposable PostgreSQL only)
   */
  async restoreBackup(options: RestoreOptions): Promise<{ success: boolean; errors: string[] }> {
    this.validateInitialization();
    const errors: string[] = [];

    try {
      const manifestContent = await fs.readFile(options.manifestPath, 'utf-8');
      const manifest: BackupManifest = JSON.parse(manifestContent);

      // Verify manifest first
      const verification = await this.verifyBackup(options.manifestPath);
      if (!verification.valid) {
        errors.push(...verification.errors);
        return { success: false, errors };
      }

      const passphrase = options.encryptionPassphrase || '';
      const layersToRestore = options.layers || BACKUP_LAYER_ORDER;

      if (options.dryRun) {
        this.logger.log(`DRY RUN: Would restore layers: ${layersToRestore.join(', ')}`);
        return { success: true, errors: [] };
      }

      // NOTE: Actual restore implementation would require:
      // 1. Disposable PostgreSQL 16 instance
      // 2. pg_restore for schema/data
      // 3. Auth data import via Supabase Management API
      // 4. Storage objects re-upload
      // This is a placeholder for the restore orchestration

      this.logger.warn('Restore functionality requires disposable PostgreSQL 16 instance - not implemented in service');
      errors.push('Restore not fully implemented - requires external PostgreSQL instance');

      return { success: false, errors };
    } catch (error) {
      errors.push(`Restore failed: ${error}`);
      return { success: false, errors };
    }
  }

  isHealthy(): boolean {
    return this.isInitialized && this.adminClient !== null;
  }
}