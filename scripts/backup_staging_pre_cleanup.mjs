import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`VALIDATION FAILED: ${validation.error}`);
  process.exit(1);
}

// Security Check: Target must be Staging
if (!dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error(`SECURITY VIOLATION: Target is not Staging (${STAGING_PROJECT_REF}). Aborting.`);
  process.exit(1);
}

console.log('====================================================================');
console.log('MAHA-AGRI: SECURE PRE-CLEANUP STAGING BACKUP');
console.log(`Target: MAHA-AGRI-STAGING (${STAGING_PROJECT_REF})`);
console.log('====================================================================\n');

const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

await client.connect();

try {
  // 1. Export Auth Users metadata (EXCLUDING password_hash, encrypted_password, secrets)
  const authUsers = await client.query(`
    SELECT 
      id,
      email,
      created_at,
      updated_at,
      last_sign_in_at,
      raw_app_meta_data,
      raw_user_meta_data,
      is_super_admin,
      role
    FROM auth.users
    ORDER BY created_at ASC;
  `);

  // 2. Export Profiles
  const profiles = await client.query(`
    SELECT * FROM public.profiles ORDER BY created_at ASC;
  `);

  // 3. Export Interviewers
  const interviewers = await client.query(`
    SELECT * FROM public.rms_interviewers ORDER BY authorized_at ASC;
  `);

  // 4. Export Interviewer Schedules
  const schedules = await client.query(`
    SELECT * FROM public.rms_interviewer_schedules ORDER BY interviewer_id, day_of_week;
  `);

  // 5. Export Interviewer Audit Log
  const auditLogs = await client.query(`
    SELECT * FROM public.rms_interviewer_audit_log ORDER BY created_at ASC;
  `);

  // 6. Export Slots
  const slots = await client.query(`
    SELECT * FROM public.rms_interview_slots ORDER BY slot_date ASC;
  `);

  // 7. Export Bookings
  const bookings = await client.query(`
    SELECT * FROM public.rms_interview_bookings;
  `);

  // 8. Export Evaluations
  const evaluations = await client.query(`
    SELECT * FROM public.rms_interview_evaluations;
  `);

  const backupData = {
    metadata: {
      timestamp: new Date().toISOString(),
      target_project_ref: STAGING_PROJECT_REF,
      purpose: 'Pre-Cleanup Safe Snapshot for UAT Readiness',
      counts: {
        auth_users: authUsers.rows.length,
        profiles: profiles.rows.length,
        interviewers: interviewers.rows.length,
        schedules: schedules.rows.length,
        audit_logs: auditLogs.rows.length,
        slots: slots.rows.length,
        bookings: bookings.rows.length,
        evaluations: evaluations.rows.length
      }
    },
    auth_users: authUsers.rows,
    profiles: profiles.rows,
    rms_interviewers: interviewers.rows,
    rms_interviewer_schedules: schedules.rows,
    rms_interviewer_audit_log: auditLogs.rows,
    rms_interview_slots: slots.rows,
    rms_interview_bookings: bookings.rows,
    rms_interview_evaluations: evaluations.rows
  };

  console.log('--- Backup Record Counts ---');
  console.log('Auth Users:            ', authUsers.rows.length);
  console.log('Profiles:              ', profiles.rows.length);
  console.log('RMS Interviewers:      ', interviewers.rows.length);
  console.log('Interviewer Schedules: ', schedules.rows.length);
  console.log('Interviewer Audit Logs:', auditLogs.rows.length);
  console.log('Interview Slots:       ', slots.rows.length);
  console.log('Interview Bookings:    ', bookings.rows.length);
  console.log('Interview Evaluations: ', evaluations.rows.length);

  // Verification against prompt expectations
  if (authUsers.rows.length !== 40 || profiles.rows.length !== 40 || interviewers.rows.length !== 33 || schedules.rows.length !== 165 || auditLogs.rows.length !== 63) {
    console.error('❌ DISCREPANCY DETECTED against expected counts! Aborting backup.');
    process.exit(1);
  }

  // Save to database/backups/
  const backupDir = path.resolve('project/database/backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFilePath = path.join(backupDir, `staging_pre_cleanup_backup_${timestamp}.json`);
  fs.writeFileSync(backupFilePath, JSON.stringify(backupData, null, 2), 'utf-8');
  console.log(`\n✅ Backup successfully written to: ${backupFilePath}`);

  // Also save a copy to the artifacts directory
  const artifactBackupPath = path.resolve('C:/Users/anura/.gemini/antigravity/brain/d4c7d01b-d13f-4cda-97ef-bdaf62c787b2/staging_pre_cleanup_backup.json');
  fs.writeFileSync(artifactBackupPath, JSON.stringify(backupData, null, 2), 'utf-8');
  console.log(`✅ Artifact backup copy written to: ${artifactBackupPath}`);

  // Verify readability
  const readBack = JSON.parse(fs.readFileSync(backupFilePath, 'utf-8'));
  console.log(`✅ Verified readability: ${readBack.metadata.counts.auth_users} auth users and ${readBack.metadata.counts.profiles} profiles confirmed.`);

} finally {
  await client.end();
}
