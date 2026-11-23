/**
 * Specialized Agent C: Database & API Review Agent
 */

export class DatabaseAgent {
  audit(task, changedFiles = []) {
    const findings = [];
    let requiresApproval = false;

    // Check for any modified schema/migration files
    const dbFiles = changedFiles.filter(f =>
      f.includes('database/') ||
      f.includes('supabase/migrations') ||
      f.includes('backend/src/modules/') && f.includes('.entity.') ||
      f.includes('prisma/schema.prisma')
    );

    if (dbFiles.length > 0) {
      findings.push(`Schema / migration modification detected in: ${dbFiles.join(', ')}`);
      requiresApproval = true;
    }

    // Check prompt for database write intent
    const prompt = (task.prompt || '').toLowerCase();
    if (prompt.includes('drop table') || prompt.includes('truncate') || prompt.includes('delete from')) {
      findings.push('Destructive SQL statement detected in task specification.');
      requiresApproval = true;
    }

    if (prompt.includes('alter table') || prompt.includes('add column')) {
      findings.push('Schema evolution detected; migration review required.');
      requiresApproval = true;
    }

    return {
      requiresApproval,
      findings,
      safeForAutonomousExecution: !requiresApproval,
      summary: requiresApproval
        ? `Database Agent flagged ${findings.length} schema/data issues requiring human gate.`
        : 'Database Agent verified task does not alter database schemas or production data.',
    };
  }
}

export const databaseAgent = new DatabaseAgent();
