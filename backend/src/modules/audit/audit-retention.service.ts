// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Phase 7: Audit Retention Service - Retention Reporting Only
// No automatic deletion; SecDataPolicy integration for compliance
// ============================================================================

import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../platform/services/prisma.service';

export interface RetentionPolicy {
  id: string;
  name: string;
  description: string;
  entityType: string; // e.g., 'audit_logs', 'candidate_applications', 'interview_sessions', 'storage_objects'
  retentionDays: number;
  legalBasis: string; // GDPR Article 6 basis, Indian IT Act, etc.
  jurisdiction: string; // 'IN', 'EU', 'GLOBAL'
  autoDelete: boolean; // MUST be false per policy
  archiveAfterDays?: number;
  archiveStorageBucket?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RetentionReport {
  generatedAt: Date;
  environment: string;
  policies: RetentionPolicyReport[];
  summary: RetentionSummary;
}

export interface RetentionPolicyReport {
  policy: RetentionPolicy;
  entityCount: number;
  expiringSoon: number; // within 30 days
  expired: number;      // past retention period
  oldestRecord: Date | null;
  newestRecord: Date | null;
  totalSizeBytes?: number;
  complianceStatus: 'COMPLIANT' | 'WARNING' | 'VIOLATION';
  details: RetentionDetail[];
}

export interface RetentionDetail {
  entityId: string;
  entityType: string;
  createdAt: Date;
  expiresAt: Date;
  daysUntilExpiry: number;
  status: 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED';
  sizeBytes?: number;
  metadata?: Record<string, unknown>;
}

export interface RetentionSummary {
  totalEntities: number;
  totalExpiringSoon: number;
  totalExpired: number;
  policiesCompliant: number;
  policiesWarning: number;
  policiesViolation: number;
  oldestDataAgeDays: number;
}

export interface SecDataPolicyMapping {
  policyId: string;
  secDataPolicyRef: string; // Reference to SecDataPolicy in security schema
  policyCode: string;
  policyName: string;
  retentionDays: number;
  isActive: boolean;
}

const DEFAULT_RETENTION_POLICIES: Omit<RetentionPolicy, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: 'Audit Logs - Standard',
    description: 'Standard audit log retention per compliance requirements',
    entityType: 'audit_logs',
    retentionDays: 2555, // 7 years
    legalBasis: 'GDPR Art. 6(1)(c) Legal obligation; Indian IT Act 2000 Sec. 67C',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 365,
    archiveStorageBucket: 'vault-files',
  },
  {
    name: 'Audit Logs - Security Events',
    description: 'Security-relevant audit events (auth failures, privilege escalation)',
    entityType: 'audit_logs_security',
    retentionDays: 3650, // 10 years
    legalBasis: 'GDPR Art. 6(1)(f) Legitimate interest; NIST 800-53 AU-11',
    jurisdiction: 'GLOBAL',
    autoDelete: false,
    archiveAfterDays: 730,
    archiveStorageBucket: 'vault-files',
  },
  {
    name: 'Candidate Applications',
    description: 'Candidate application records and associated documents',
    entityType: 'candidate_applications',
    retentionDays: 1095, // 3 years
    legalBasis: 'GDPR Art. 6(1)(b) Contract; Equal Opportunity Employment',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 365,
    archiveStorageBucket: 'candidate-documents',
  },
  {
    name: 'Interview Sessions',
    description: 'Interview session records, recordings, and evaluations',
    entityType: 'interview_sessions',
    retentionDays: 1095, // 3 years
    legalBasis: 'GDPR Art. 6(1)(b) Contract; Recruitment compliance',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 365,
    archiveStorageBucket: 'vault-files',
  },
  {
    name: 'Storage Objects - Documents',
    description: 'Uploaded documents in private storage buckets',
    entityType: 'storage_objects',
    retentionDays: 2555, // 7 years
    legalBasis: 'GDPR Art. 6(1)(c) Legal obligation; Document retention laws',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 730,
    archiveStorageBucket: 'vault-files',
  },
  {
    name: 'Health Cards & Medical Records',
    description: 'Farmer health cards and medical examination records',
    entityType: 'health_records',
    retentionDays: 3650, // 10 years (medical records requirement)
    legalBasis: 'GDPR Art. 9(2)(h) Health data; Indian Clinical Establishments Act',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 1095,
    archiveStorageBucket: 'health-cards',
  },
  {
    name: 'Soil Reports & Analysis',
    description: 'Soil test reports and agricultural analysis data',
    entityType: 'soil_reports',
    retentionDays: 3650, // 10 years
    legalBasis: 'GDPR Art. 6(1)(e) Public task; Agricultural compliance',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 1095,
    archiveStorageBucket: 'soil-reports',
  },
  {
    name: 'Workforce Identity Records',
    description: 'Employee/contractor identity verification documents',
    entityType: 'workforce_identity',
    retentionDays: 2555, // 7 years post-employment
    legalBasis: 'GDPR Art. 6(1)(c) Legal obligation; Labor law compliance',
    jurisdiction: 'IN',
    autoDelete: false,
    archiveAfterDays: 365,
    archiveStorageBucket: 'workforce-identity',
  },
];

@Injectable()
export class AuditRetentionService implements OnModuleInit {
  private readonly logger = new Logger(AuditRetentionService.name);
  private policies: Map<string, RetentionPolicy> = new Map();
  private isInitialized = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.loadPolicies();
    this.isInitialized = true;
    this.logger.log('AuditRetentionService initialized with retention policies');
  }

  private async loadPolicies(): Promise<void> {
    // Initialize with defaults (retentionPolicy model not in Prisma schema)
    // Policies are kept in-memory with defaults defined in code
    await this.initializeDefaultPolicies();
  }

  private async initializeDefaultPolicies(): Promise<void> {
    for (const dp of DEFAULT_RETENTION_POLICIES) {
      const id = `policy-${dp.entityType}-${Date.now()}-${Math.random().toString(36).substring(7)}`;
      const now = new Date();
      const policy: RetentionPolicy = { ...dp, id, createdAt: now, updatedAt: now };
      this.policies.set(id, policy);
    }
    this.logger.log(`Initialized ${DEFAULT_RETENTION_POLICIES.length} default retention policies`);
  }

  /**
   * Generate comprehensive retention report
   */
  async generateRetentionReport(): Promise<RetentionReport> {
    const generatedAt = new Date();
    const environment = this.configService.get<string>('NODE_ENV') || 'development';

    const policyReports: RetentionPolicyReport[] = [];

    for (const policy of this.policies.values()) {
      const report = await this.analyzePolicy(policy);
      policyReports.push(report);
    }

    const summary = this.calculateSummary(policyReports);

    return {
      generatedAt,
      environment,
      policies: policyReports,
      summary,
    };
  }

  private async analyzePolicy(policy: RetentionPolicy): Promise<RetentionPolicyReport> {
    const now = new Date();
    const expiryThreshold = new Date(now.getTime() - policy.retentionDays * 24 * 60 * 60 * 1000);
    const warningThreshold = new Date(now.getTime() - (policy.retentionDays - 30) * 24 * 60 * 60 * 1000);

    // Query entities based on entityType
    const entities = await this.queryEntitiesByType(policy.entityType, expiryThreshold);

    let expiringSoon = 0;
    let expired = 0;
    let oldestRecord: Date | null = null;
    let newestRecord: Date | null = null;
    const details: RetentionDetail[] = [];

    for (const entity of entities) {
      const createdAt = new Date(entity.createdAt);
      const expiresAt = new Date(createdAt.getTime() + policy.retentionDays * 24 * 60 * 60 * 1000);
      const daysUntilExpiry = Math.ceil((expiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));

      let status: RetentionDetail['status'] = 'ACTIVE';
      if (daysUntilExpiry <= 0) {
        status = 'EXPIRED';
        expired++;
      } else if (daysUntilExpiry <= 30) {
        status = 'EXPIRING_SOON';
        expiringSoon++;
      }

      if (!oldestRecord || createdAt < oldestRecord) oldestRecord = createdAt;
      if (!newestRecord || createdAt > newestRecord) newestRecord = createdAt;

      details.push({
        entityId: entity.id,
        entityType: policy.entityType,
        createdAt,
        expiresAt,
        daysUntilExpiry,
        status,
        sizeBytes: entity.sizeBytes,
        metadata: entity.metadata,
      });
    }

    // Determine compliance status
    let complianceStatus: RetentionPolicyReport['complianceStatus'] = 'COMPLIANT';
    if (expired > 0) {
      complianceStatus = 'VIOLATION';
    } else if (expiringSoon > 0) {
      complianceStatus = 'WARNING';
    }

    return {
      policy,
      entityCount: entities.length,
      expiringSoon,
      expired,
      oldestRecord,
      newestRecord,
      complianceStatus,
      details,
    };
  }

  private async queryEntitiesByType(entityType: string, expiryThreshold: Date): Promise<Array<{
    id: string;
    createdAt: Date | string;
    sizeBytes?: number;
    metadata?: Record<string, unknown>;
  }>> {
    // Map entity types to actual Prisma models in the schema
    switch (entityType) {
      case 'audit_logs':
      case 'audit_logs_security': {
        // Use PlatformAuditLog from platform schema
        const logs = await this.prisma.platformAuditLog.findMany({
          where: { timestamp: { lte: expiryThreshold } },
          select: { id: true, timestamp: true, actionDetails: true, moduleName: true, resourceName: true },
          take: 10000, // Limit for performance
        });
        return logs.map(l => ({
          id: l.id,
          createdAt: l.timestamp,
          metadata: {
            actionDetails: l.actionDetails,
            moduleName: l.moduleName,
            resourceName: l.resourceName
          } as Record<string, unknown>
        }));
      }
      case 'candidate_applications': {
        // Use EdpCandidate from edp schema
        const apps = await this.prisma.edpCandidate.findMany({
          where: { createdAt: { lte: expiryThreshold } },
          select: { id: true, createdAt: true, candidateCode: true, status: true, districtId: true },
          take: 10000,
        });
        return apps.map(a => ({
          id: a.id,
          createdAt: a.createdAt,
          metadata: {
            candidateCode: a.candidateCode,
            status: a.status,
            districtId: a.districtId
          } as Record<string, unknown>
        }));
      }
      case 'interview_sessions': {
        // Use EdpAttendance from edp schema as proxy for interview/workshop sessions
        const sessions = await this.prisma.edpAttendance.findMany({
          where: { createdAt: { lte: expiryThreshold } },
          select: { id: true, createdAt: true, workshopId: true, candidateId: true, isPresent: true },
          take: 10000,
        });
        return sessions.map(s => ({
          id: s.id,
          createdAt: s.createdAt,
          metadata: {
            workshopId: s.workshopId,
            candidateId: s.candidateId,
            isPresent: s.isPresent
          } as Record<string, unknown>
        }));
      }
      case 'storage_objects': {
        // Use PlatformVaultFile from platform schema
        const objects = await this.prisma.platformVaultFile.findMany({
          where: { uploadedAt: { lte: expiryThreshold } },
          select: { id: true, uploadedAt: true, fileSizeByte: true, mimeType: true, originalName: true, fileCode: true },
          take: 10000,
        });
        return objects.map(o => ({
          id: o.id,
          createdAt: o.uploadedAt,
          sizeBytes: Number(o.fileSizeByte),
          metadata: {
            mimeType: o.mimeType,
            originalName: o.originalName,
            fileCode: o.fileCode
          } as Record<string, unknown>
        }));
      }
      case 'health_records': {
        // Use SoilHealthCard from soil schema as proxy for health cards
        const records = await this.prisma.soilHealthCard.findMany({
          where: { createdAt: { lte: expiryThreshold } },
          select: { id: true, createdAt: true, cardCode: true, sampleId: true },
          take: 10000,
        });
        return records.map(r => ({
          id: r.id,
          createdAt: r.createdAt,
          metadata: {
            cardCode: r.cardCode,
            sampleId: r.sampleId
          } as Record<string, unknown>
        }));
      }
      case 'soil_reports': {
        // Use SoilSample from soil schema for soil reports
        const reports = await this.prisma.soilSample.findMany({
          where: { createdAt: { lte: expiryThreshold } },
          select: { id: true, createdAt: true, sampleCode: true, status: true, farmerId: true },
          take: 10000,
        });
        return reports.map(r => ({
          id: r.id,
          createdAt: r.createdAt,
          metadata: {
            sampleCode: r.sampleCode,
            status: r.status,
            farmerId: r.farmerId
          } as Record<string, unknown>
        }));
      }
      case 'workforce_identity': {
        // Use WorkforceIdentityCard from workforce schema
        const identities = await this.prisma.workforceIdentityCard.findMany({
          where: { createdAt: { lte: expiryThreshold } },
          select: { id: true, createdAt: true, cardCode: true, profileId: true },
          take: 10000,
        });
        return identities.map(i => ({
          id: i.id,
          createdAt: i.createdAt,
          metadata: {
            cardCode: i.cardCode,
            profileId: i.profileId
          } as Record<string, unknown>
        }));
      }
      default:
        this.logger.warn(`Unknown entity type for retention: ${entityType}`);
        return [];
    }
  }

  private calculateSummary(reports: RetentionPolicyReport[]): RetentionSummary {
    const totalEntities = reports.reduce((sum, r) => sum + r.entityCount, 0);
    const totalExpiringSoon = reports.reduce((sum, r) => sum + r.expiringSoon, 0);
    const totalExpired = reports.reduce((sum, r) => sum + r.expired, 0);
    const policiesCompliant = reports.filter(r => r.complianceStatus === 'COMPLIANT').length;
    const policiesWarning = reports.filter(r => r.complianceStatus === 'WARNING').length;
    const policiesViolation = reports.filter(r => r.complianceStatus === 'VIOLATION').length;

    // Calculate oldest data age
    let oldestDataAgeDays = 0;
    for (const r of reports) {
      if (r.oldestRecord) {
        const ageDays = Math.floor((Date.now() - r.oldestRecord.getTime()) / (24 * 60 * 60 * 1000));
        if (ageDays > oldestDataAgeDays) oldestDataAgeDays = ageDays;
      }
    }

    return {
      totalEntities,
      totalExpiringSoon,
      totalExpired,
      policiesCompliant,
      policiesWarning,
      policiesViolation,
      oldestDataAgeDays,
    };
  }

  /**
   * Get SecDataPolicy mappings for compliance cross-reference
   * SecDataPolicy in security schema has: id, policyCode, policyName, retentionDays, isActive
   */
  async getSecDataPolicyMappings(): Promise<SecDataPolicyMapping[]> {
    try {
      const mappings = await this.prisma.secDataPolicy.findMany({
        where: { isActive: true },
        select: {
          id: true,
          policyCode: true,
          policyName: true,
          retentionDays: true,
          isActive: true,
        },
      });

      return mappings.map(m => ({
        policyId: m.id,
        secDataPolicyRef: m.id,
        policyCode: m.policyCode,
        policyName: m.policyName,
        retentionDays: m.retentionDays,
        isActive: m.isActive,
      }));
    } catch (error) {
      this.logger.warn(`Could not load SecDataPolicy mappings: ${error}`);
      return [];
    }
  }

  /**
   * Export retention report as JSON for compliance audits
   */
  async exportRetentionReport(format: 'json' | 'csv' = 'json'): Promise<string> {
    const report = await this.generateRetentionReport();

    if (format === 'json') {
      return JSON.stringify(report, null, 2);
    }

    // CSV format for spreadsheet analysis
    const lines: string[] = [
      'Policy Name,Entity Type,Retention Days,Legal Basis,Jurisdiction,Entity Count,Expiring Soon,Expired,Compliance Status,Oldest Record,Newest Record',
    ];

    for (const r of report.policies) {
      lines.push([
        `"${r.policy.name}"`,
        r.policy.entityType,
        r.policy.retentionDays,
        `"${r.policy.legalBasis}"`,
        r.policy.jurisdiction,
        r.entityCount,
        r.expiringSoon,
        r.expired,
        r.complianceStatus,
        r.oldestRecord?.toISOString() || '',
        r.newestRecord?.toISOString() || '',
      ].join(','));
    }

    // Add summary row
    lines.push([
      'SUMMARY',
      '',
      '',
      '',
      '',
      report.summary.totalEntities,
      report.summary.totalExpiringSoon,
      report.summary.totalExpired,
      `${report.summary.policiesCompliant}/${report.summary.policiesWarning}/${report.summary.policiesViolation}`,
      '',
      '',
    ].join(','));

    return lines.join('\n');
  }

  /**
   * Get policies (for admin UI)
   */
  getPolicies(): RetentionPolicy[] {
    return Array.from(this.policies.values());
  }

  /**
   * Add or update a retention policy (admin only)
   * Note: Currently in-memory only as retentionPolicy model not in Prisma schema
   */
  async upsertPolicy(policy: Omit<RetentionPolicy, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<RetentionPolicy> {
    if (policy.autoDelete === true) {
      throw new BadRequestException('autoDelete must be false - automatic deletion is prohibited per policy');
    }
    if (!policy.name?.trim() || !policy.entityType?.trim() || !Number.isFinite(policy.retentionDays) || policy.retentionDays <= 0) {
      throw new BadRequestException('Valid policy name, entityType, and positive retentionDays are required.');
    }
    const now = new Date();
    const id = policy.id || `policy-${policy.entityType}-${Date.now()}`;

    const fullPolicy: RetentionPolicy = {
      ...policy,
      autoDelete: false,
      id,
      createdAt: policy.id ? this.policies.get(policy.id)?.createdAt || now : now,
      updatedAt: now,
    };

    this.policies.set(id, fullPolicy);

    this.logger.log(`Retention policy upserted (in-memory): ${fullPolicy.name} (${id})`);
    return fullPolicy;
  }

  isHealthy(): boolean {
    return this.isInitialized;
  }
}