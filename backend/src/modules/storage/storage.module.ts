// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Secure Private Storage Module
// ============================================================================

import { Module, Global } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageSecurityService } from './storage-security.service';
import { StorageController } from './storage.controller';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [StorageSecurityService],
  controllers: [StorageController],
  exports: [StorageSecurityService],
})
export class StorageModule {}