import pg from 'pg';
import fs from 'fs';

const { Client } = pg;

async function check() {
  const envContent = fs.readFileSync('.env.staging', 'utf8');
  let dbUrl = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('DATABASE_URL=')) dbUrl = line.split('=')[1].trim();
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const testProfiles = await client.query(`
    SELECT id, user_id, full_name, mobile 
    FROM public.rms_candidate_profiles 
    WHERE full_name ILIKE '%test%' OR mobile LIKE '99999%' OR mobile LIKE '98765%'
    LIMIT 5;
  `);
  console.log('Existing test candidate profiles:', testProfiles.rows);

  const testJobs = await client.query(`
    SELECT id, title, status FROM public.rms_job_postings WHERE status = 'published' LIMIT 3;
  `);
  console.log('Sample published jobs:', testJobs.rows);

  const adminUsers = await client.query(`
    SELECT p.id, p.full_name, r.key as role_key 
    FROM public.profiles p 
    JOIN public.rbac_roles r ON r.id = p.role_id 
    WHERE r.key IN ('admin', 'super_admin', 'hr') AND p.is_active = true
    LIMIT 3;
  `);
  console.log('Sample admin users:', adminUsers.rows);

  await client.end();
}

check().catch(console.error);
