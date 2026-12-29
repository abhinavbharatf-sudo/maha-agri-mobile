// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Audit Retention Controller
// REST API endpoints for retention reporting (no deletion)
// ============================================================================

import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Logger,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBody, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { AuditRetentionService, RetentionReport, RetentionPolicy, SecDataPolicyMapping } from './audit-retention.service';
import { Roles } from '../../common/auth-decorators';

@ApiTags('Audit - Retention Reporting & Compliance')
@Controller('api/v1/audit/retention')
@Roles('admin', 'super_admin', 'compliance_officer')
export class AuditRetentionController {
  private readonly logger = new Logger(AuditRetentionController.name);

  constructor(private readonly retentionService: AuditRetentionService) {}

  @Get('report')
  @ApiOperation({ summary: 'Generate comprehensive retention compliance report' })
  @ApiResponse({ status: 200, description: 'Retention report generated' })
  async getRetentionReport(): Promise<RetentionReport> {
    this.logger.log('Retention report requested');
    return this.retentionService.generateRetentionReport();
  }

  @Get('report/export')
  @ApiOperation({ summary: 'Export retention report in JSON or CSV format' })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'], description: 'Export format (default: json)' })
  @ApiResponse({ status: 200, description: 'Retention report exported' })
  async exportRetentionReport(@Query('format') format?: 'json' | 'csv'): Promise<string> {
    this.logger.log(`Retention report export requested: ${format || 'json'}`);
    return this.retentionService.exportRetentionReport(format || 'json');
  }

  @Get('policies')
  @ApiOperation({ summary: 'Get all configured retention policies' })
  @ApiResponse({ status: 200, description: 'List of retention policies' })
  async getPolicies(): Promise<RetentionPolicy[]> {
    this.logger.log('Retention policies requested');
    return this.retentionService.getPolicies();
  }

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or update a retention policy (admin only)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Policy ID (optional for create)' },
        name: { type: 'string', description: 'Policy name' },
        description: { type: 'string', description: 'Policy description' },
        entityType: { type: 'string', description: 'Entity type (e.g., audit_logs, candidate_applications)' },
        retentionDays: { type: 'number', description: 'Retention period in days' },
        legalBasis: { type: 'string', description: 'Legal basis for retention' },
        jurisdiction: { type: 'string', description: 'Jurisdiction (IN, EU, GLOBAL)' },
        autoDelete: { type: 'boolean', description: 'Must be false per policy', default: false },
        archiveAfterDays: { type: 'number', description: 'Archive after days (optional)' },
        archiveStorageBucket: { type: 'string', description: 'Archive storage bucket (optional)' },
      },
      required: ['name', 'description', 'entityType', 'retentionDays', 'legalBasis', 'jurisdiction'],
    },
  })
  @ApiResponse({ status: 201, description: 'Policy created/updated' })
  async upsertPolicy(@Body() policy: Partial<RetentionPolicy> & { id?: string }): Promise<RetentionPolicy> {
    this.logger.log(`Policy upsert requested: ${policy.name}`);

    // Enforce no auto-delete
    if (policy.autoDelete === true) {
      throw new BadRequestException('autoDelete must be false - automatic deletion is prohibited per policy');
    }

    return this.retentionService.upsertPolicy(policy as any);
  }

  @Get('sec-data-policies')
  @ApiOperation({ summary: 'Get SecDataPolicy mappings for compliance cross-reference' })
  @ApiResponse({ status: 200, description: 'SecDataPolicy mappings' })
  async getSecDataPolicyMappings(): Promise<SecDataPolicyMapping[]> {
    this.logger.log('SecDataPolicy mappings requested');
    return this.retentionService.getSecDataPolicyMappings();
  }

  @Get('health')
  @ApiOperation({ summary: 'Check retention service health' })
  @ApiResponse({ status: 200, description: 'Retention service health status' })
  async healthCheck(): Promise<{ healthy: boolean; initialized: boolean; policyCount: number }> {
    return {
      healthy: this.retentionService.isHealthy(),
      initialized: this.retentionService.isHealthy(),
      policyCount: this.retentionService.getPolicies().length,
    };
  }
}