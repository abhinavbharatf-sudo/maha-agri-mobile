// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 4: Local Storage Provider Adapter Implementation
// ============================================================================

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { IStorageProvider, StorageUploadParams, StorageUploadResult } from './storage.adapter.interface';

@Injectable()
export class LocalStorageProvider implements IStorageProvider {
  readonly providerName = 'LOCAL_STORAGE';
  private readonly logger = new Logger(LocalStorageProvider.name);
  private readonly uploadDir = path.resolve(process.cwd(), 'vault_storage');
  private readonly urlSigningKey = process.env.VAULT_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

  private resolveSafeVaultPath(...segments: string[]): { fullPath: string; relativePath: string } {
    const cleanedSegments = segments
      .join('/')
      .replace(/\\/g, '/')
      .split('/')
      .filter((seg) => seg.length > 0 && seg !== '.');

    if (cleanedSegments.length === 0 || cleanedSegments.some((seg) => seg === '..')) {
      throw new BadRequestException('Invalid storage path');
    }

    const fullPath = path.resolve(this.uploadDir, ...cleanedSegments);
    if (fullPath !== this.uploadDir && !fullPath.startsWith(this.uploadDir + path.sep)) {
      throw new BadRequestException('Storage path escapes vault root');
    }

    return {
      fullPath,
      relativePath: path.relative(this.uploadDir, fullPath).replace(/\\/g, '/'),
    };
  }

  constructor() {
    if (!fs.existsSync(this.uploadDir)) {
      fs.mkdirSync(this.uploadDir, { recursive: true });
    }
  }

  async uploadFile(params: StorageUploadParams): Promise<StorageUploadResult> {
    const safeFilename = path.basename(params.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const { fullPath: targetFolder } = this.resolveSafeVaultPath(params.folder);
    if (!fs.existsSync(targetFolder)) {
      fs.mkdirSync(targetFolder, { recursive: true });
    }

    const { fullPath: filePath, relativePath } = this.resolveSafeVaultPath(params.folder, safeFilename);
    fs.writeFileSync(filePath, params.buffer);

    const publicUrl = `http://localhost:4000/vault/${relativePath}`;

    this.logger.log(`[${this.providerName}] File stored safely (${relativePath}, ${params.buffer.length} bytes)`);

    return {
      success: true,
      providerName: this.providerName,
      storagePath: relativePath,
      fileSizeBytes: params.buffer.length,
      publicUrl,
    };
  }

  async generateExpiringUrl(storagePath: string, expirySeconds: number): Promise<string> {
    const { relativePath } = this.resolveSafeVaultPath(storagePath);
    const expiresAt = Date.now() + expirySeconds * 1000;
    const signature = crypto
      .createHmac('sha256', this.urlSigningKey)
      .update(`${relativePath}:${expiresAt}`)
      .digest('hex');
    return `http://localhost:4000/vault/${relativePath}?expires=${expiresAt}&sig=${signature}`;
  }

  async deleteFile(storagePath: string): Promise<boolean> {
    const { fullPath } = this.resolveSafeVaultPath(storagePath);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }
    return false;
  }
}
