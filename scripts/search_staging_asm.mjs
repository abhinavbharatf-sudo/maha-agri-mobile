import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL: Staging ONLY!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('SEARCHING STAGING rms_job_postings FOR AREA SALES MANAGER...');

const q1 = await client.query(`
  SELECT * FROM rms_job_postings 
  WHERE id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'
     OR title ILIKE '%area%sales%'
     OR title ILIKE '%sales%manager%'
     OR title ILIKE '%area%manager%'
`);
console.log('Query 1 result count:', q1.rows.length);
console.table(q1.rows);

// Also check audit log or other tables in staging
try {
  const auditRes = await client.query(`
    SELECT * FROM audit_log 
    WHERE entity_id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'
       OR payload::text ILIKE '%Area Sales Manager%'
    ORDER BY created_at DESC LIMIT 5;
  `);
  console.log('Audit log matches:', auditRes.rows.length);
  console.table(auditRes.rows);
} catch (e) {
  console.log('Audit log query note:', e.message);
}

await client.end();
