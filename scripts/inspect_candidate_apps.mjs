import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

console.log('--- Inspecting Foreign Key of rms_applications.candidate_id ---');
const fks = await client.query(`
  SELECT
    tc.table_schema, 
    tc.table_name, 
    kcu.column_name, 
    ccu.table_name AS foreign_table_name,
    ccu.column_name AS foreign_column_name 
  FROM information_schema.table_constraints AS tc 
  JOIN information_schema.key_column_usage AS kcu
    ON tc.constraint_name = kcu.constraint_name
  JOIN information_schema.constraint_column_usage AS ccu
    ON ccu.constraint_name = tc.constraint_name
  WHERE tc.constraint_type = 'FOREIGN KEY' 
    AND tc.table_name = 'rms_applications'
    AND kcu.column_name = 'candidate_id';
`);
console.log('FK on candidate_id:', fks.rows);

console.log('\n--- Checking sample rms_applications ---');
const sample = await client.query('SELECT id, application_number, candidate_id, job_posting_id, status FROM rms_applications LIMIT 5');
console.log(sample.rows);

console.log('\n--- Checking for candidate_profiles id f342f8f0-65ae-42d1-971c-6c2cf72e269e ---');
const profMatch = await client.query('SELECT id, application_number, candidate_id, job_posting_id, status FROM rms_applications WHERE candidate_id = $1', ['f342f8f0-65ae-42d1-971c-6c2cf72e269e']);
console.log('Match candidate_profiles.id:', profMatch.rows);

console.log('\n--- Checking for auth.users id c1f289bf-570b-4230-b882-9299e954acff ---');
const userMatch = await client.query('SELECT id, application_number, candidate_id, job_posting_id, status FROM rms_applications WHERE candidate_id = $1', ['c1f289bf-570b-4230-b882-9299e954acff']);
console.log('Match auth.users.id:', userMatch.rows);

console.log('\n--- Checking for phone 9075510234 in application_data ---');
const phoneMatch = await client.query("SELECT id, application_number, candidate_id, job_posting_id, status FROM rms_applications WHERE application_data::text LIKE '%9075510234%'");
console.log('Match phone in application_data:', phoneMatch.rows);

console.log('\n--- Checking applications for job feb0f61f-4361-4c54-a8af-3b3e531ba809 ---');
const asmApps = await client.query("SELECT id, application_number, candidate_id, job_posting_id, status FROM rms_applications WHERE job_posting_id = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'");
console.log('ASM Job Applications:', asmApps.rows);

await client.end();
