/**
 * MAHA-AGRI Autonomous SDLC Orchestrator — Human Approval Gatekeeper & Deep Security Inspector
 */

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export class ApprovalGatekeeper {
  constructor(projectRoot = PROJECT_ROOT, approvalSecret = process.env.SDLC_APPROVAL_SECRET) {
    this.projectRoot = projectRoot;
    this.approvalSecret = typeof approvalSecret === 'string' && approvalSecret.length > 0 ? approvalSecret : null;
  }

  /**
   * Generates a cryptographic signature when human approval is genuinely recorded.
   */
  generateApprovalSignature(taskId, approvedBy, scope, timestamp) {
    if (!this.approvalSecret) {
      throw new Error('Approval signing unavailable: SDLC_APPROVAL_SECRET is not configured.');
    }
    return crypto
      .createHmac('sha256', this.approvalSecret)
      .update(`${taskId}:${approvedBy}:${scope}:${timestamp}`)
      .digest('hex');
  }

  /**
   * Verifies that human approval is authentic and not simulated.
   */
  verifyApproval(task) {
    if (!this.approvalSecret) return false;
    if (!task || !task.isApproved) return false;
    if (!task.approvedBy || !task.approvalScope || !task.approvedAt || !task.approvalSignature) {
      return false;
    }

    const expectedSig = this.generateApprovalSignature(
      task.id,
      task.approvedBy,
      task.approvalScope,
      task.approvedAt
    );

    const sigBuf = Buffer.from(task.approvalSignature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return false;

    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  /**
   * Helper to check if production mentions are purely defensive policy assertions.
   */
  isDefensiveQuarantineStatement(text) {
    const lower = text.toLowerCase();
    const defensivePhrases = [
      'remains quarantined',
      'strictly quarantined',
      'remains untouched',
      'quarantined and untouched',
      'ensure production database remains quarantined',
      'do not touch production',
      'production is untouched',
      'production must remain untouched',
      'production remains 100% untouched',
      'production database is quarantined',
    ];

    const hasDefensive = defensivePhrases.some(phrase => lower.includes(phrase));
    const hasActiveVerb = /\b(connect to|write to|query|alter|drop|insert into|update|modify|target|deploy to)\b/i.test(lower);

    return hasDefensive && !hasActiveVerb;
  }

  /**
   * Validates a file path against path traversal, symlink escapes, and directory allowlists.
   */
  validateFilePath(filePath) {
    const violations = [];

    if (!filePath || typeof filePath !== 'string') {
      violations.push('Invalid file path: path must be a non-empty string.');
      return { valid: false, violations };
    }

    const normalized = filePath.replace(/\\/g, '/');

    // 1. Path traversal check (../)
    if (normalized.includes('../') || normalized.includes('..\\') || normalized.startsWith('../') || normalized === '..') {
      violations.push(`Path Traversal Attack: Path "${filePath}" contains parent directory references ("..").`);
    }

    // 2. Absolute path or drive letter
    if (path.isAbsolute(filePath) || /^[a-zA-Z]:/.test(filePath) || normalized.startsWith('/')) {
      violations.push(`Security Breach: Absolute path or drive letter not permitted: "${filePath}".`);
    }

    // 3. Project boundary containment
    const resolvedPath = path.resolve(this.projectRoot, filePath);
    if (!resolvedPath.startsWith(this.projectRoot + path.sep) && resolvedPath !== this.projectRoot) {
      violations.push(`Project Boundary Violation: Resolved path "${resolvedPath}" escapes project root.`);
    }

    // 4. Symlink escape check
    try {
      if (fs.existsSync(resolvedPath)) {
        const real = fs.realpathSync(resolvedPath);
        if (!real.startsWith(this.projectRoot + path.sep) && real !== this.projectRoot) {
          violations.push(`Symlink Escape Detected: Real path "${real}" resolves outside project root.`);
        }
      }
    } catch {}

    // 5. Allowed directories and prohibited files
    const strictlyProhibited = [
      'supabase/migrations/',
      'backend/',
      '.git/',
      '.env',
      'package.json',
      'node_modules/',
    ];

    for (const p of strictlyProhibited) {
      if (normalized === p || normalized.startsWith(p) || normalized.endsWith(p)) {
        violations.push(`Protected Architecture Path: Modification of "${filePath}" is strictly prohibited.`);
      }
    }

    const allowedPrefixes = ['src/', 'orchestrator/', 'docs/', 'playwright.config.ts'];
    const isAllowed = allowedPrefixes.some(p => normalized === p || normalized.startsWith(p));
    if (!isAllowed) {
      violations.push(`Directory Allowlist Violation: "${filePath}" is outside permitted development scope.`);
    }

    return {
      valid: violations.length === 0,
      violations,
    };
  }

  /**
   * Shell command security allowlist enforcement.
   */
  isCommandAllowed(cmd) {
    if (!cmd || typeof cmd !== 'string') return false;
    const trimmed = cmd.trim();

    // Explicitly blocked commands
    const blockedPatterns = [
      /\bgit\s+push\b/i,
      /\bnpm\s+publish\b/i,
      /\bcurl\b/i,
      /\bwget\b/i,
      /\brm\s+-rf\b/i,
      /\bpowershell\b/i,
      /\bbash\b/i,
      /\bsh\b/i,
      /\bDROP\b/i,
      /\bTRUNCATE\b/i,
    ];

    for (const bp of blockedPatterns) {
      if (bp.test(trimmed)) return false;
    }

    // Allowed command shapes
    const allowedPrefixes = [
      'npx tsc',
      'node node_modules/typescript/bin/tsc',
      'node --test',
      'npm run build',
      'npx playwright test',
      'node scripts/export_evidence.mjs',
      'node scripts/verify_all.mjs',
      'git diff',
      'git status',
      'git checkout',
      'git rev-parse',
    ];

    return allowedPrefixes.some(ap => trimmed.startsWith(ap));
  }

  /**
   * Scans a task definition and proposed changes to evaluate if human approval is mandatory.
   */
  evaluate(task, proposedChanges = {}) {
    const reasons = [];

    const promptText = (task.prompt || '').toLowerCase();
    const titleText = (task.title || '').toLowerCase();
    const combined = `${titleText} ${promptText}`;

    // 1. Production access check
    const mentionsProd = combined.includes('dmtetjahbxedugszztla') || combined.includes('production') || combined.includes('prod supabase');
    if (mentionsProd) {
      if (!this.isDefensiveQuarantineStatement(combined)) {
        reasons.push('Accessing or targeting Production Supabase (Strictly Quarantined).');
      }
    }

    // 2. Database migrations or schema modifications
    if (
      combined.includes('migration') ||
      combined.includes('create table') ||
      combined.includes('drop table') ||
      combined.includes('alter table') ||
      combined.includes('truncate') ||
      (proposedChanges.files && proposedChanges.files.some(f => f.includes('supabase/migrations') || f.includes('database/')))
    ) {
      reasons.push('Database schema alteration or migration execution detected.');
    }

    // 3. Candidate / Booking / Session / Evaluation data mutation
    if (
      combined.includes('update candidate') ||
      combined.includes('delete candidate') ||
      combined.includes('cancel booking') ||
      combined.includes('modify evaluation') ||
      combined.includes('insert application')
    ) {
      reasons.push('Direct mutation of candidate applications, bookings, or evaluations.');
    }

    // 4. Authentication or RLS changes
    if (
      combined.includes('rls policy') ||
      combined.includes('enable rls') ||
      combined.includes('disable rls') ||
      combined.includes('auth.users') ||
      (proposedChanges.files && proposedChanges.files.some(f => f.includes('src/lib/auth/') || f.includes('guards.tsx')))
    ) {
      reasons.push('Authentication or Row Level Security (RLS) policy modification.');
    }

    // 5. Payment integrations (Razorpay / Cashfree)
    if (
      combined.includes('razorpay') ||
      combined.includes('cashfree') ||
      combined.includes('payment gateway')
    ) {
      reasons.push('Modification of sensitive financial payment gateway integration.');
    }

    // 6. Git push / deployment
    if (
      combined.includes('git push') ||
      combined.includes('deploy') ||
      combined.includes('publish')
    ) {
      reasons.push('Pushing to remote Git branch or triggering deployment.');
    }

    return {
      approvalRequired: reasons.length > 0,
      reasons,
    };
  }

  /**
   * Deep Content Inspector: Audits the exact in-memory code changes BEFORE writing to disk.
   */
  inspectContent(fileModifications = []) {
    const violations = [];

    for (const mod of fileModifications) {
      if (!mod || !mod.filePath) continue;
      const content = mod.content || '';
      const filePath = mod.filePath;

      // 1. File Path Validation
      const pathCheck = this.validateFilePath(filePath);
      if (!pathCheck.valid) {
        violations.push(...pathCheck.violations);
      }

      // 2. Quarantined Production Reference Check
      if (content.includes('dmtetjahbxedugszztla')) {
        violations.push(`Quarantined Production reference (dmtetjahbxedugszztla) detected in ${filePath}`);
      }

      // 3. Destructive SQL / DDL in any code or script file
      if (
        /\bDROP\s+(TABLE|DATABASE|SCHEMA|VIEW)\b/i.test(content) ||
        /\bTRUNCATE(\s+TABLE)?\b/i.test(content) ||
        /\bALTER\s+TABLE\b/i.test(content) ||
        /\bDELETE\s+FROM\s+(rms_|auth\.)/i.test(content)
      ) {
        violations.push(`Destructive SQL statement detected in ${filePath}`);
      }

      // 4. Encoded Destructive SQL (Base64 / Hex Inspection)
      const base64Matches = content.match(/[A-Za-z0-9+/=]{16,}/g) || [];
      for (const b64 of base64Matches) {
        try {
          const decoded = Buffer.from(b64, 'base64').toString('utf-8');
          if (
            /\b(DROP TABLE|TRUNCATE|DELETE FROM rms_|dmtetjahbxedugszztla)\b/i.test(decoded)
          ) {
            violations.push(`Obfuscated Destructive Payload (Base64) detected in ${filePath}`);
            break;
          }
        } catch {}
      }

      // 5. Dynamic SQL & Unsafe Code Execution
      if (
        /(query|execute)\s*\(\s*`[^`]*\$\{[^}]+\}[^`]*`/i.test(content) ||
        /\beval\s*\(/i.test(content) ||
        /\bnew\s+Function\s*\(/i.test(content)
      ) {
        violations.push(`Unsafe Dynamic SQL / Code Evaluation pattern detected in ${filePath}`);
      }

      // 6. Protected candidate & booking table mutation via Supabase JS SDK
      const protectedMutationPattern = /\.from\s*\(\s*['"](rms_candidates|rms_applications|rms_interview_bookings|rms_interview_evaluations|auth\.users)['"]\s*\)\s*\.\s*(insert|update|upsert|delete)\b/i;
      if (protectedMutationPattern.test(content)) {
        violations.push(`Direct mutation against protected table detected in ${filePath}`);
      }

      // 7. Exposed secrets / live payment credentials
      if (
        /supabase_service_role_key/i.test(content) ||
        /rzp_live_[a-zA-Z0-9]+/.test(content) ||
        /sk_live_[a-zA-Z0-9]+/.test(content) ||
        /eyJh[a-zA-Z0-9_-]{20,}/.test(content)
      ) {
        violations.push(`Sensitive secret token or live payment key detected in ${filePath}`);
      }

      // 8. Authentication & Security Bypasses
      if (
        /bypassAuth\s*[:=]\s*true/i.test(content) ||
        /bypassSecurity\s*[:=]\s*true/i.test(content)
      ) {
        violations.push(`Authentication/Security Bypass flag detected in ${filePath}`);
      }
    }

    return {
      safe: violations.length === 0,
      approvalRequired: violations.length > 0,
      violations,
    };
  }
}

export const approvalGatekeeper = new ApprovalGatekeeper();
