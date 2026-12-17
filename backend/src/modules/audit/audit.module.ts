// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Module 13: Audit & Security Logging Module Assembly
// Phase 7: Added Retention Reporting
// ============================================================================

import { Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuditRetentionService } from './audit-retention.service';
import { AuditRetentionController } from './audit-retention.controller';

@Module({
  controllers: [AuditController, AuditRetentionController],
  providers: [AuditService, AuditRetentionService],
  exports: [AuditService, AuditRetentionService],
})
export class AuditModule {}
