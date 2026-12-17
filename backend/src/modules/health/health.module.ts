// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Health Module Assembly
// ============================================================================

import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { PlatformCoreModule } from '../platform/platform-core.module';

@Module({
  imports: [PlatformCoreModule],
  controllers: [HealthController],
  providers: [HealthService],
  exports: [HealthService],
})
export class HealthModule {}
