// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Supabase Backup Module
// ============================================================================

import { Module, Global } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SupabaseBackupService } from './supabase-backup.service';
import { BackupController } from './backup.controller';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [SupabaseBackupService],
  controllers: [BackupController],
  exports: [SupabaseBackupService],
})
export class BackupModule {}