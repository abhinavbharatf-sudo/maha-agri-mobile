// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7 Security Services Unit & Guard Contract Tests
// Covers Health, Storage, Backup, Audit Retention, and Razorpay fail-closed rules
// ============================================================================

import { BadRequestException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createHash } from 'crypto';
import { ROLES_KEY } from '../src/common/auth-decorators';
import { RolesGuard } from '../src/common/roles.guard';
import { HealthService } from '../src/modules/health/health.service';
import { StorageSecurityService } from '../src/modules/storage/storage-security.service';
import { StorageController } from '../src/modules/storage/storage.controller';
import { SupabaseBackupService, BackupManifest } from '../src/modules/backup/supabase-backup.service';
import { BackupController } from '../src/modules/backup/backup.controller';
import { AuditRetentionService } from '../src/modules/audit/audit-retention.service';
import { AuditRetentionController } from '../src/modules/audit/audit-retention.controller';
import { RazorpayPaymentAdapter } from '../src/modules/integration/adapters/payment/razorpay-payment.adapter';

function createConfigService(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('Phase 7 Security Hardening Suite', () => {
  describe('HealthService real metrics & DB status', () => {
    it('tracks health check count and real latency without dummy gauges', async () => {
      const mockPrisma = {
        isDbConnected: true,
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([{ current_database: 'postgres' }])
          .mockResolvedValueOnce([{ schema_name: 'platform' }, { schema_name: 'security' }]),
      };
      const service = new HealthService(mockPrisma as any, createConfigService({}));

      const readiness = await service.getReadiness();
      expect(readiness.overall).toBe('HEALTHY');
      expect(readiness.checks.database.status).toBe('CONNECTED');
      expect(readiness.checks.database.details.schemaCount).toBe(2);

      const metrics = service.getPrometheusMetrics();
      expect(metrics).toContain('maha_agri_health_checks_total 1');
      expect(metrics).not.toContain('maha_agri_active_sessions 1420');
      expect(metrics).not.toContain('maha_agri_http_requests_total 84920');
    });

    it('reports DISCONNECTED and -1 latency when Prisma is disconnected', async () => {
      const service = new HealthService({ isDbConnected: false } as any, createConfigService({}));
      const readiness = await service.getReadiness();
      expect(readiness.overall).toBe('UNHEALTHY');
      expect(readiness.checks.database.status).toBe('DISCONNECTED');
      expect(readiness.checks.database.latencyMs).toBe(-1);
    });
  });

  describe('StorageController & StorageSecurityService hardening', () => {
    it('enforces @Roles(admin, super_admin) on StorageController via RolesGuard', async () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);
      const roles = reflector.getAllAndOverride<string[]>(ROLES_KEY, [
        StorageController.prototype.uploadFile,
        StorageController,
      ]);
      expect(roles).toEqual(['admin', 'super_admin']);

      const mkCtx = (role: string) =>
        ({
          getHandler: () => StorageController.prototype.uploadFile,
          getClass: () => StorageController,
          switchToHttp: () => ({
            getRequest: () => ({ user: { sub: 'user-123', app_metadata: { role } } }),
          }),
        }) as any;

      await expect(guard.canActivate(mkCtx('candidate'))).rejects.toThrow(ForbiddenException);
      await expect(guard.canActivate(mkCtx('admin'))).resolves.toBe(true);
    });

    it('rejects upload when authenticated user identity is missing instead of falling back to system', async () => {
      const storageService = { uploadPrivateFile: jest.fn() } as unknown as StorageSecurityService;
      const controller = new StorageController(storageService);
      const fakeFile = { originalname: 'doc.pdf', mimetype: 'application/pdf', size: 100, buffer: Buffer.from('%PDF') } as any;

      await expect(controller.uploadFile('candidate-docs', fakeFile, {})).rejects.toThrow(UnauthorizedException);
      expect(storageService.uploadPrivateFile).not.toHaveBeenCalled();
    });

    it('includes candidate-docs, appointment-letters, and grievance-attachments as private buckets and generates normalized signed URLs', async () => {
      const config = createConfigService({
        SUPABASE_URL: 'https://vlpschmvotaunsxcunnn.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      });
      const service = new StorageSecurityService(config);
      const buckets = service.getConfiguredBuckets();
      expect(buckets).toContain('candidate-docs');
      expect(buckets).toContain('candidate-documents');
      expect(buckets).toContain('appointment-letters');
      expect(buckets).toContain('grievance-attachments');

      const uploadedPaths: string[] = [];
      const payload = Buffer.from('%PDF-1.4 sample');
      const fakeBucketClient = {
        upload: jest.fn(async (storagePath: string) => {
          uploadedPaths.push(storagePath);
          return { data: { path: storagePath }, error: null };
        }),
        download: jest.fn(async () => ({
          data: { arrayBuffer: async () => payload },
          error: null,
        })),
        createSignedUrl: jest.fn(async (storagePath: string, ttl: number) => ({
          data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/appointment-letters/${storagePath}?token=abc&ttl=${ttl}` },
          error: null,
        })),
        remove: jest.fn(async () => ({ error: null })),
      };
      (service as any).supabaseClient = {
        storage: { from: jest.fn(() => fakeBucketClient) },
      };
      (service as any).isInitialized = true;

      const res = await service.uploadPrivateFile(
        'appointment-letters',
        { buffer: payload, originalName: '../offer.pdf', mimeType: 'application/pdf' },
        'admin-user-01',
        { expiresInSeconds: 999999 }, // must clamp to 3600
      );
      expect(res.storagePath).toMatch(/^\d{4}\/\d{2}\/FILE-[A-Z0-9-]+\.pdf$/);
      expect(res.storagePath).not.toContain('appointment-letters/');
      expect(res.signedUrl).toContain('ttl=3600');

      await expect(
        service.getSignedDownloadUrl('appointment-letters', '../../secret'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('BackupController & SupabaseBackupService security and integrity', () => {
    it('enforces @Roles(admin, super_admin), blocks quarantined/prod envs, blocks in-process run by default, and rejects traversal', async () => {
      const reflector = new Reflector();
      const roles = reflector.getAllAndOverride<string[]>(ROLES_KEY, [
        BackupController.prototype.runBackup,
        BackupController,
      ]);
      expect(roles).toEqual(['admin', 'super_admin']);

      const backupService = {
        runBackup: jest.fn(),
        verifyBackup: jest.fn(),
        restoreBackup: jest.fn(),
        isHealthy: () => false,
      } as unknown as SupabaseBackupService;
      const controller = new BackupController(backupService);

      const prevEnable = process.env.ENABLE_IN_PROCESS_BACKUP;
      const prevAppEnv = process.env.APP_ENV;
      const prevRef = process.env.SUPABASE_PROJECT_REF;
      try {
        delete process.env.ENABLE_IN_PROCESS_BACKUP;
        delete process.env.APP_ENV;
        delete process.env.SUPABASE_PROJECT_REF;

        await expect(controller.runBackup({})).rejects.toThrow('In-process backup execution is disabled');

        process.env.ENABLE_IN_PROCESS_BACKUP = 'true';
        process.env.APP_ENV = 'production';
        await expect(controller.runBackup({})).rejects.toThrow('blocked in production');

        process.env.APP_ENV = 'staging';
        process.env.SUPABASE_PROJECT_REF = 'dmtetjahbxedugszztla';
        await expect(controller.runBackup({})).rejects.toThrow('quarantined');

        process.env.SUPABASE_PROJECT_REF = 'vlpschmvotaunsxcunnn';
        await expect(controller.verifyBackup('../../etc/passwd')).rejects.toThrow('maha-agri-backups');
      } finally {
        if (prevEnable === undefined) delete process.env.ENABLE_IN_PROCESS_BACKUP;
        else process.env.ENABLE_IN_PROCESS_BACKUP = prevEnable;
        if (prevAppEnv === undefined) delete process.env.APP_ENV;
        else process.env.APP_ENV = prevAppEnv;
        if (prevRef === undefined) delete process.env.SUPABASE_PROJECT_REF;
        else process.env.SUPABASE_PROJECT_REF = prevRef;
      }
    });

    it('performs AES-256-GCM encrypt/decrypt roundtrip and verifies canonical manifest SHA-256 accurately', async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'maha-agri-backup-test-'));
      try {
        const service = new SupabaseBackupService(createConfigService({ SUPABASE_PROJECT_REF: 'vlpschmvotaunsxcunnn' }));
        const plaintext = Buffer.from('sensitive-db-and-auth-export', 'utf-8');
        const passphrase = 'strong-test-passphrase';

        const encrypted = await service.encryptContent(plaintext, passphrase);
        const decrypted = await service.decryptContent(encrypted, passphrase);
        expect(decrypted.equals(plaintext)).toBe(true);

        const layerPath = path.join(tmpDir, 'config-secrets.backup.enc');
        await fs.writeFile(layerPath, encrypted);
        const layerHash = createHash('sha256').update(encrypted).digest('hex');

        const manifest: BackupManifest = {
          version: '1.1.0',
          timestamp: new Date().toISOString(),
          projectRef: 'vlpschmvotaunsxcunnn',
          environment: 'test',
          layers: [
            {
              name: 'config-secrets',
              type: 'config-secrets',
              description: 'Config',
              filePath: layerPath,
              fileSizeBytes: encrypted.length,
              fileHashSha256: layerHash,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              status: 'completed',
            },
          ],
          totalSizeBytes: encrypted.length,
          sha256: '',
          encryption: {
            enabled: true,
            algorithm: 'aes-256-gcm',
            keyDerivation: 'pbkdf2-sha256',
            iterations: 600000,
            perLayerSaltAndIv: true,
            salt: 'embedded-per-layer',
            iv: 'embedded-per-layer',
            keyHashSha256: '',
          },
        };
        manifest.sha256 = service.computeManifestSha256(manifest);
        const manifestPath = path.join(tmpDir, 'manifest.json');
        await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

        const ok = await service.verifyBackup(manifestPath);
        expect(ok.valid).toBe(true);
        expect(ok.errors).toEqual([]);

        // Tamper manifest timestamp -> verification must detect mismatch
        const tampered = { ...manifest, projectRef: 'tampered-ref' };
        await fs.writeFile(manifestPath, JSON.stringify(tampered, null, 2), 'utf-8');
        const bad = await service.verifyBackup(manifestPath);
        expect(bad.valid).toBe(false);
        expect(bad.errors[0]).toContain('Manifest hash mismatch');
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('AuditRetentionService & Controller defense-in-depth', () => {
    it('blocks autoDelete=true at both controller and service level', async () => {
      const service = new AuditRetentionService(createConfigService({}), {} as any);
      await service.onModuleInit();
      const controller = new AuditRetentionController(service);

      await expect(
        service.upsertPolicy({
          name: 'Unsafe Policy',
          description: 'Should fail',
          entityType: 'audit_logs',
          retentionDays: 365,
          legalBasis: 'Test',
          jurisdiction: 'IN',
          autoDelete: true,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        controller.upsertPolicy({
          name: 'Unsafe Policy',
          description: 'Should fail',
          entityType: 'audit_logs',
          retentionDays: 365,
          legalBasis: 'Test',
          jurisdiction: 'IN',
          autoDelete: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('RazorpayPaymentAdapter fail-closed configuration', () => {
    it('throws ServiceUnavailableException when RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is unset', async () => {
      const prevKey = process.env.RAZORPAY_KEY_ID;
      const prevSecret = process.env.RAZORPAY_KEY_SECRET;
      try {
        delete process.env.RAZORPAY_KEY_ID;
        delete process.env.RAZORPAY_KEY_SECRET;
        const adapter = new RazorpayPaymentAdapter();

        await expect(adapter.createOrder({ amount: 500, currency: 'INR', receipt: 'rcpt-1' })).rejects.toThrow(
          ServiceUnavailableException,
        );
        await expect(
          adapter.verifyPaymentSignature({ orderId: 'o1', paymentId: 'p1', signature: 'sig_test_valid' }),
        ).rejects.toThrow(ServiceUnavailableException);
      } finally {
        if (prevKey === undefined) delete process.env.RAZORPAY_KEY_ID;
        else process.env.RAZORPAY_KEY_ID = prevKey;
        if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
        else process.env.RAZORPAY_KEY_SECRET = prevSecret;
      }
    });
  });
});
