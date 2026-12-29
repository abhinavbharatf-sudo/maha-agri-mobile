// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Production Health Probes & Prometheus Metrics Controller
// ============================================================================

import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { Public, Roles } from '../../common/auth-decorators';
import { HealthService } from './health.service';

@Controller('api/v1')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('health/liveness')
  @Public()
  @HttpCode(HttpStatus.OK)
  getLiveness() {
    return this.healthService.getLiveness();
  }

  @Get('health/readiness')
  @Public()
  @HttpCode(HttpStatus.OK)
  async getReadiness() {
    return this.healthService.getReadiness();
  }

  @Get('metrics')
  @Roles('admin', 'super_admin')
  getPrometheusMetrics() {
    return this.healthService.getPrometheusMetrics();
  }
}
