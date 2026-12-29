// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Secure Private Storage Controller
// REST API endpoints for private Supabase Storage operations
// ============================================================================

import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  UnauthorizedException,
  Logger,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiConsumes, ApiBody, ApiQuery, ApiParam, ApiResponse } from '@nestjs/swagger';
import { StorageSecurityService, UploadResult, DownloadResult, SignedUrlOptions } from './storage-security.service';
import { Roles } from '../../common/auth-decorators';
import { Multer } from 'multer';

const PRIVATE_BUCKET_ENUM = [
  'candidate-docs',
  'candidate-documents',
  'appointment-letters',
  'grievance-attachments',
  'soil-reports',
  'health-cards',
  'workforce-identity',
  'job-postings',
  'certificates',
  'vault-files',
];

@ApiTags('Storage - Private Secure File Operations')
@Controller('api/v1/storage')
@Roles('admin', 'super_admin')
export class StorageController {
  private readonly logger = new Logger(StorageController.name);

  constructor(private readonly storageSecurityService: StorageSecurityService) {}

  @Post('upload/:bucketName')
  @UseInterceptors(FileInterceptor('file', {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB
    },
    fileFilter: (req, file, callback) => {
      const allowedMimeTypes = [
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/csv',
        'application/json',
        'text/plain',
      ];
      if (!allowedMimeTypes.includes(file.mimetype)) {
        return callback(new BadRequestException(`File type ${file.mimetype} not allowed`), false);
      }
      callback(null, true);
    },
  }))
  @ApiOperation({ summary: 'Upload a file to private Supabase Storage bucket' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @ApiParam({ name: 'bucketName', description: 'Private bucket name', enum: PRIVATE_BUCKET_ENUM })
  @ApiQuery({ name: 'expiresInSeconds', required: false, description: 'Signed URL expiration in seconds (default: 3600)', type: Number })
  @ApiQuery({ name: 'download', required: false, description: 'Force download instead of inline view', type: Boolean })
  @ApiResponse({ status: 201, description: 'File uploaded successfully with signed URL' })
  @ApiResponse({ status: 400, description: 'Invalid file type, size, or bucket' })
  async uploadFile(
    @Param('bucketName') bucketName: string,
    @UploadedFile() file: Multer.File,
    @Req() req: { user?: { sub?: string; id?: string } },
    @Query('expiresInSeconds') expiresInSeconds?: string,
    @Query('download') download?: string,
  ): Promise<UploadResult> {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    const uploadedByUserId = (req?.user?.sub || req?.user?.id || '').trim();
    if (!uploadedByUserId) {
      throw new UnauthorizedException('Authenticated user identity missing for storage upload.');
    }

    const parsedExpires = expiresInSeconds ? Number.parseInt(expiresInSeconds, 10) : 3600;
    const options: SignedUrlOptions = {
      expiresInSeconds: Number.isFinite(parsedExpires) ? parsedExpires : 3600,
      download: download === 'true',
    };

    this.logger.log(`Upload request: bucket=${bucketName}, size=${file.size} bytes, user=${uploadedByUserId.slice(0, 8)}...`);

    return this.storageSecurityService.uploadPrivateFile(
      bucketName,
      {
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
      },
      uploadedByUserId,
      options,
    );
  }

  @Get('download/:bucketName/:fileCode')
  @ApiOperation({ summary: 'Get signed download URL for a private file' })
  @ApiParam({ name: 'bucketName', description: 'Private bucket name', enum: PRIVATE_BUCKET_ENUM })
  @ApiParam({ name: 'fileCode', description: 'File code returned from upload' })
  @ApiQuery({ name: 'expiresInSeconds', required: false, description: 'Signed URL expiration in seconds (default: 3600)', type: Number })
  @ApiQuery({ name: 'download', required: false, description: 'Force download instead of inline view', type: Boolean })
  @ApiResponse({ status: 200, description: 'Signed download URL generated' })
  @ApiResponse({ status: 404, description: 'File not found' })
  async getDownloadUrl(
    @Param('bucketName') bucketName: string,
    @Param('fileCode') fileCode: string,
    @Query('expiresInSeconds') expiresInSeconds?: string,
    @Query('download') download?: string,
  ): Promise<DownloadResult> {
    const parsedExpires = expiresInSeconds ? Number.parseInt(expiresInSeconds, 10) : 3600;
    const options: SignedUrlOptions = {
      expiresInSeconds: Number.isFinite(parsedExpires) ? parsedExpires : 3600,
      download: download !== 'false', // default true for downloads
    };

    this.logger.log(`Download URL request: bucket=${bucketName}, fileCode=${fileCode}`);

    return this.storageSecurityService.getSignedDownloadUrl(bucketName, fileCode, options);
  }

  @Delete('delete/:bucketName/:fileCode')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a file from private Supabase Storage bucket' })
  @ApiParam({ name: 'bucketName', description: 'Private bucket name', enum: PRIVATE_BUCKET_ENUM })
  @ApiParam({ name: 'fileCode', description: 'File code returned from upload' })
  @ApiResponse({ status: 200, description: 'File deleted successfully' })
  @ApiResponse({ status: 404, description: 'File not found' })
  async deleteFile(
    @Param('bucketName') bucketName: string,
    @Param('fileCode') fileCode: string,
  ): Promise<{ success: boolean; message: string }> {
    this.logger.log(`Delete request: bucket=${bucketName}, fileCode=${fileCode}`);

    return this.storageSecurityService.deletePrivateFile(bucketName, fileCode);
  }

  @Get('list/:bucketName')
  @ApiOperation({ summary: 'List files in a private bucket' })
  @ApiParam({ name: 'bucketName', description: 'Private bucket name', enum: PRIVATE_BUCKET_ENUM })
  @ApiQuery({ name: 'prefix', required: false, description: 'Path prefix to filter files' })
  @ApiQuery({ name: 'limit', required: false, description: 'Maximum number of files to return (default: 50)', type: Number })
  @ApiQuery({ name: 'offset', required: false, description: 'Pagination offset (default: 0)', type: Number })
  @ApiResponse({ status: 200, description: 'List of files in bucket' })
  async listFiles(
    @Param('bucketName') bucketName: string,
    @Query('prefix') prefix?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<{ files: Array<{ name: string; size: number; mimetype: string; createdAt: string; fileCode?: string }>; total: number }> {
    this.logger.log(`List files request: bucket=${bucketName}, prefix=${prefix || 'root'}`);

    return this.storageSecurityService.listBucketFiles(
      bucketName,
      prefix,
      limit ? Number.parseInt(limit, 10) : 50,
      offset ? Number.parseInt(offset, 10) : 0,
    );
  }

  @Get('verify/:bucketName/:fileCode')
  @ApiOperation({ summary: 'Verify file integrity using SHA-256' })
  @ApiParam({ name: 'bucketName', description: 'Private bucket name', enum: PRIVATE_BUCKET_ENUM })
  @ApiParam({ name: 'fileCode', description: 'File code returned from upload' })
  @ApiResponse({ status: 200, description: 'Integrity verification result' })
  @ApiResponse({ status: 404, description: 'File not found' })
  async verifyIntegrity(
    @Param('bucketName') bucketName: string,
    @Param('fileCode') fileCode: string,
  ): Promise<{ verified: boolean; expectedHash: string; actualHash: string }> {
    this.logger.log(`Integrity verification: bucket=${bucketName}, fileCode=${fileCode}`);

    return this.storageSecurityService.verifyFileIntegrity(bucketName, fileCode);
  }

  @Get('health')
  @ApiOperation({ summary: 'Check storage service health' })
  @ApiResponse({ status: 200, description: 'Storage service health status' })
  async healthCheck(): Promise<{ healthy: boolean; initialized: boolean; buckets: string[] }> {
    return {
      healthy: this.storageSecurityService.isHealthy(),
      initialized: this.storageSecurityService.isHealthy(),
      buckets: this.storageSecurityService.getConfiguredBuckets(),
    };
  }
}