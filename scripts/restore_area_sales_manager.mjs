import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('CRITICAL ERROR: Not connected to Staging vlpschmvotaunsxcunnn!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ERROR: Production project reference detected!');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

console.log('CONNECTED TO STAGING: vlpschmvotaunsxcunnn');

// Exact original record captured from authoritative production baseline
const asmRecord = {
  id: 'feb0f61f-4361-4c54-a8af-3b3e531ba809',
  title: 'Area Sales Manager',
  slug: 'area-sales-manager',
  department: 'AkashDoot Drones',
  location: '4 Districts, Maharashtra',
  employment_type: 'full_time',
  experience_required: '1 to 3 Years Experience',
  description: 'Verified Admin Description updated at 2026-11-05T16:18:06.567Z',
  eligibility_criteria: JSON.stringify([{ label: '12th', required: true }]),
  required_documents: JSON.stringify([{ key: 'drone_certification', label: 'drone certification' }]),
  skills_required: JSON.stringify([]),
  application_fee_amount: 0,
  onboarding_fee_amount: 0,
  fee_currency: 'INR',
  fee_label_application: 'Application Fee',
  fee_label_onboarding: 'Onboarding Fee',
  workflow_template_id: null,
  status: 'published',
  created_by: null,
  created_at: '2026-10-24T11:56:56.715922+00:00',
  updated_at: '2026-11-05T20:33:45.664147+00:00',
  total_vacancies: 104,
  vacancies_per_district: 2,
  min_age: 21,
  max_age: 40,
  salary_honorarium: '',
  recruitment_mode: 'Online',
  project_pdf_url: '',
  project_video_url: '',
  jd_pdf_url: '',
  project_overview: '',
  project_duration: '',
  recruitment_status: 'open',
  acknowledgement_text: '',
  project_pdf_enabled: true,
  project_video_enabled: true,
  is_trashed: false,
  trashed_at: null,
  is_featured: false,
  is_urgent: true,
  sort_order: 0,
  publish_date: '2026-11-05T06:21:00+00:00',
  closing_date: '2027-01-01T05:41:00+00:00',
  application_close_date: null,
  vacancies_per_taluka: 2,
  never_close_applications: false,
  display_deadline_public: true,
  salary_amount: 38000,
  salary_type: 'Per Month',
  salary_package_type: 'Salary Includes Incentive, T.A. & D.A.',
  salary_package_custom: ''
};

// Check if it already exists
const existing = await client.query(`SELECT id, title FROM rms_job_postings WHERE id = $1`, [asmRecord.id]);
if (existing.rows.length > 0) {
  console.log('Record already exists in Staging:', existing.rows[0]);
} else {
  console.log('Inserting authentic original Area Sales Manager record into Staging...');
  const cols = Object.keys(asmRecord);
  const vals = Object.values(asmRecord);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');

  await client.query(`
    INSERT INTO rms_job_postings (${cols.join(', ')})
    VALUES (${placeholders})
  `, vals);
  console.log('Successfully restored Area Sales Manager with ID:', asmRecord.id);
}

// Verification query
const allJobs = await client.query(`
  SELECT id, title, department, status, is_trashed, total_vacancies, publish_date, closing_date
  FROM rms_job_postings
  ORDER BY title ASC;
`);

console.log('\n=== CURRENT JOBS IN STAGING DATABASE ===');
console.table(allJobs.rows);
console.log(`Total jobs in database: ${allJobs.rows.length}`);

await client.end();
