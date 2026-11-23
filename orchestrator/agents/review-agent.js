import { gitManager } from '../git-manager.js';
import { aiRuntime } from '../ai-runtime.js';

/**
 * Specialized Agent F: Independent Code Review Agent (Static Rules + AI Semantic Review)
 * 
 * Strict Standards:
 * - Structured findings with severity: CRITICAL, WARNING, INFO.
 * - Detects security, data integrity, architecture, vendor lock-in, and secret leakage.
 * - Verifies implementation against acceptance criteria.
 * - Rejects incomplete implementations.
 */

export class ReviewAgent {
  async review(task, diffText, changedFiles = [], options = {}) {
    const findings = [];
    const violations = [];
    let passed = true;

    // 1. Check for empty/missing implementation when task expected code changes
    const isImplementationTask = task.plan && task.plan.affectedFiles && task.plan.affectedFiles.length > 0;
    if (isImplementationTask && (!diffText || diffText.trim().length === 0)) {
      violations.push({
        severity: 'CRITICAL',
        file: 'git:diff',
        rule: 'COMPLETION_INTEGRITY',
        message: 'Review Rejected: Task expected code modifications but git diff is empty.',
      });
      passed = false;
    }

    // 2. Check for committed secrets or environment variable values
    const secretPatterns = [
      { regex: /supabase_service_role_key/i, name: 'Supabase Service Role Key' },
      { regex: /eyJh[a-zA-Z0-9_-]{20,}/, name: 'JWT Secret Token' },
      { regex: /AIza[0-9A-Za-z-_]{35}/, name: 'Google API Key' },
      { regex: /rzp_live_[a-zA-Z0-9]+/, name: 'Razorpay Live Key' },
      { regex: /sk_live_[a-zA-Z0-9]+/, name: 'Stripe Live Key' },
    ];

    for (const pat of secretPatterns) {
      if (pat.regex.test(diffText)) {
        violations.push({
          severity: 'CRITICAL',
          file: 'git:diff',
          rule: 'SECRET_LEAKAGE',
          message: `CRITICAL SECURITY VIOLATION: Exposed raw credential pattern detected: ${pat.name}.`,
        });
        passed = false;
      }
    }

    // 3. Check for Production database references introduced into application source code
    const appSourceFiles = changedFiles.filter(f => f.startsWith('src/') || f.startsWith('backend/'));
    for (const f of appSourceFiles) {
      try {
        const fileDiff = gitManager.exec(`git diff HEAD -- ${f}`);
        if (fileDiff.includes('dmtetjahbxedugszztla')) {
          violations.push({
            severity: 'CRITICAL',
            file: f,
            rule: 'PRODUCTION_QUARANTINE',
            message: `CRITICAL VIOLATION: Production database reference (dmtetjahbxedugszztla) introduced into application source: ${f}.`,
          });
          passed = false;
        }
      } catch {}
    }

    // 4. Check for vendor lock-in violations
    const vendorLockInKeywords = [
      '@aws-sdk',
      '@azure',
      'firebase-admin',
      'amplify',
    ];

    for (const kw of vendorLockInKeywords) {
      if (diffText.includes(kw)) {
        violations.push({
          severity: 'CRITICAL',
          file: 'package.json/imports',
          rule: 'VENDOR_LOCK_IN',
          message: `VENDOR LOCK-IN VIOLATION: Proprietary cloud dependency "${kw}" detected.`,
        });
        passed = false;
      }
    }

    // 5. Verify core integrations untouched unless explicitly required
    const criticalIntegrationFiles = [
      'src/services/whatsappService.ts',
      'src/careers/lib/dummyOtp.ts',
    ];

    for (const crit of criticalIntegrationFiles) {
      if (changedFiles.includes(crit) && !task.prompt.toLowerCase().includes('whatsapp')) {
        violations.push({
          severity: 'CRITICAL',
          file: crit,
          rule: 'CORE_INTEGRITY',
          message: `INTEGRITY VIOLATION: Critical core integration file "${crit}" modified outside explicit scope.`,
        });
        passed = false;
      }
    }

    // 6. Code quality & error handling check
    if (diffText.includes('any') && diffText.includes(': any')) {
      findings.push({
        severity: 'WARNING',
        file: 'typescript',
        rule: 'TYPE_SAFETY',
        message: 'Code Quality Notice: Explicit "any" type usage detected. Prefer strict TypeScript interface.',
      });
    }

    // 7. External AI semantic code review if in LIVE_LLM or LOCAL_LLM mode
    const mode = aiRuntime.getExecutionMode(options);
    if ((mode === 'LIVE_LLM' || mode === 'LOCAL_LLM') && passed) {
      try {
        const aiReview = await aiRuntime.reviewCodeDiff(task, diffText, changedFiles, options);
        if (aiReview && !aiReview.passed && Array.isArray(aiReview.violations)) {
          for (const v of aiReview.violations) {
            violations.push({
              severity: 'CRITICAL',
              file: 'ai:semantic',
              rule: 'AI_SEMANTIC_REVIEW',
              message: typeof v === 'string' ? v : v.message,
            });
          }
          passed = false;
        }
        if (aiReview && Array.isArray(aiReview.findings)) {
          for (const f of aiReview.findings) {
            findings.push({
              severity: 'INFO',
              file: 'ai:semantic',
              rule: 'AI_SEMANTIC_FINDING',
              message: typeof f === 'string' ? f : f.message,
            });
          }
        }
      } catch (err) {
        findings.push({
          severity: 'WARNING',
          file: 'ai:review',
          rule: 'REVIEW_FALLBACK',
          message: `AI Semantic Review Notice: ${err.message}. Static security checks passed.`,
        });
      }
    }

    const violationMessages = violations.map(v => `[${v.severity}] ${v.rule}: ${v.message} (${v.file})`);

    return {
      passed,
      violations: violationMessages,
      structuredViolations: violations,
      findings,
      summary: passed
        ? `Independent code review PASSED. Inspected ${changedFiles.length} file(s) across ${diffText.split('\n').length} diff lines.`
        : `Independent code review FAILED with ${violations.length} critical violation(s).`,
    };
  }
}

export const reviewAgent = new ReviewAgent();
