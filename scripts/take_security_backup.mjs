import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('=== TAKING PRE-SECURITY-CORRECTION BACKUP ===');
const candidates = await client.query('SELECT * FROM rms_candidate_profiles');
const applications = await client.query('SELECT * FROM rms_applications');
const funcs = await client.query(`
  SELECT proname, prosrc, pg_get_function_identity_arguments(oid) as args
  FROM pg_proc
  WHERE proname IN ('rms_resolve_candidate_profile', 'rms_submit_candidate_application')
`);

const backupData = {
  timestamp: new Date().toISOString(),
  target_project: 'vlpschmvotaunsxcunnn',
  candidates_count: candidates.rows.length,
  applications_count: applications.rows.length,
  candidates: candidates.rows,
  applications: applications.rows,
  functions: funcs.rows,
};

fs.writeFileSync('project/scripts/pre_security_correction_backup.json', JSON.stringify(backupData, null, 2));
console.log('✓ Staging backup saved to project/scripts/pre_security_correction_backup.json');
console.log(`Backed up ${candidates.rows.length} candidates and ${applications.rows.length} applications.`);

await client.end();
