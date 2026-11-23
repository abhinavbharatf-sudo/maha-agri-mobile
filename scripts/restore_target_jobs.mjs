import pg from 'pg';
import fs from 'fs';

const env = fs.readFileSync('project/.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const dbUrl = match[1].trim();

// STRICT SAFETY GUARD
if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('FATAL SAFETY VIOLATION: Database URL is not Staging (vlpschmvotaunsxcunnn)!');
  process.exit(1);
}
if (dbUrl.includes('dmtetjahbxedugszztla')) {
  console.error('CRITICAL ABORT: Production database referenced! Aborting.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

// 1. Take fresh backup of existing rms_job_postings
const existingJobs = await client.query('SELECT * FROM rms_job_postings ORDER BY created_at DESC');
const backupData = {
  timestamp: new Date().toISOString(),
  target_project: 'vlpschmvotaunsxcunnn',
  count: existingJobs.rows.length,
  jobs: existingJobs.rows,
};

fs.writeFileSync('project/scripts/staging_jobs_pre_restore_backup.json', JSON.stringify(backupData, null, 2));
console.log(`✓ Backup of ${existingJobs.rows.length} existing jobs saved to project/scripts/staging_jobs_pre_restore_backup.json`);

// 2. Ensure workflow template exists to satisfy fk_rms_job_posting_workflow
await client.query(`
  INSERT INTO public.rms_workflow_templates (id, name, description, created_at, updated_at)
  VALUES (
    '21331539-f736-4074-8459-5009f8006b00',
    'Standard Operational Workflow',
    'Default operational workflow template for field and sales positions',
    now(),
    now()
  )
  ON CONFLICT (id) DO NOTHING;
`);
console.log('✓ Verified workflow template 21331539-f736-4074-8459-5009f8006b00 in rms_workflow_templates.');

// 3. Load the 4 target jobs from old_jobs.json
const rawOldJobs = JSON.parse(fs.readFileSync('project/old_jobs.json', 'utf8'));

// Prepare records with exact fields, ensuring Sales Executive status = 'coming_soon'
const jobsToRestore = rawOldJobs.map(j => {
  if (j.id === '0f7edd2a-41d4-48a8-a897-0092c0b38171') {
    return { ...j, status: 'coming_soon' };
  }
  return j;
});

for (const job of jobsToRestore) {
  const insertSql = `
    INSERT INTO public.rms_job_postings (
      id, title, slug, department, location, employment_type, experience_required,
      description, eligibility_criteria, required_documents, skills_required,
      application_fee_amount, onboarding_fee_amount, fee_currency,
      fee_label_application, fee_label_onboarding, workflow_template_id,
      status, created_by, created_at, updated_at, total_vacancies,
      vacancies_per_district, min_age, max_age, salary_honorarium,
      recruitment_mode, project_pdf_url, project_video_url, jd_pdf_url,
      project_overview, project_duration, recruitment_status, acknowledgement_text,
      project_pdf_enabled, project_video_enabled, is_trashed, trashed_at,
      is_featured, is_urgent, sort_order, publish_date, closing_date,
      application_close_date, vacancies_per_taluka, never_close_applications,
      display_deadline_public, salary_amount, salary_type, salary_package_type,
      salary_package_custom
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11,
      $12, $13, $14,
      $15, $16, $17,
      $18, $19, $20, $21, $22,
      $23, $24, $25, $26,
      $27, $28, $29, $30,
      $31, $32, $33, $34,
      $35, $36, $37, $38,
      $39, $40, $41, $42, $43,
      $44, $45, $46,
      $47, $48, $49, $50,
      $51
    )
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      slug = EXCLUDED.slug,
      department = EXCLUDED.department,
      location = EXCLUDED.location,
      employment_type = EXCLUDED.employment_type,
      experience_required = EXCLUDED.experience_required,
      description = EXCLUDED.description,
      eligibility_criteria = EXCLUDED.eligibility_criteria,
      required_documents = EXCLUDED.required_documents,
      skills_required = EXCLUDED.skills_required,
      application_fee_amount = EXCLUDED.application_fee_amount,
      onboarding_fee_amount = EXCLUDED.onboarding_fee_amount,
      fee_currency = EXCLUDED.fee_currency,
      fee_label_application = EXCLUDED.fee_label_application,
      fee_label_onboarding = EXCLUDED.fee_label_onboarding,
      workflow_template_id = EXCLUDED.workflow_template_id,
      status = EXCLUDED.status,
      total_vacancies = EXCLUDED.total_vacancies,
      vacancies_per_district = EXCLUDED.vacancies_per_district,
      min_age = EXCLUDED.min_age,
      max_age = EXCLUDED.max_age,
      salary_honorarium = EXCLUDED.salary_honorarium,
      recruitment_mode = EXCLUDED.recruitment_mode,
      project_pdf_url = EXCLUDED.project_pdf_url,
      project_video_url = EXCLUDED.project_video_url,
      jd_pdf_url = EXCLUDED.jd_pdf_url,
      project_overview = EXCLUDED.project_overview,
      project_duration = EXCLUDED.project_duration,
      recruitment_status = EXCLUDED.recruitment_status,
      acknowledgement_text = EXCLUDED.acknowledgement_text,
      project_pdf_enabled = EXCLUDED.project_pdf_enabled,
      project_video_enabled = EXCLUDED.project_video_enabled,
      is_trashed = EXCLUDED.is_trashed,
      trashed_at = EXCLUDED.trashed_at,
      is_featured = EXCLUDED.is_featured,
      is_urgent = EXCLUDED.is_urgent,
      sort_order = EXCLUDED.sort_order,
      publish_date = EXCLUDED.publish_date,
      closing_date = EXCLUDED.closing_date,
      application_close_date = EXCLUDED.application_close_date,
      vacancies_per_taluka = EXCLUDED.vacancies_per_taluka,
      never_close_applications = EXCLUDED.never_close_applications,
      display_deadline_public = EXCLUDED.display_deadline_public,
      salary_amount = EXCLUDED.salary_amount,
      salary_type = EXCLUDED.salary_type,
      salary_package_type = EXCLUDED.salary_package_type,
      salary_package_custom = EXCLUDED.salary_package_custom,
      updated_at = now();
  `;

  await client.query(insertSql, [
    job.id,
    job.title,
    job.slug,
    job.department,
    job.location,
    job.employment_type,
    job.experience_required,
    job.description,
    JSON.stringify(job.eligibility_criteria || []),
    JSON.stringify(job.required_documents || []),
    JSON.stringify(job.skills_required || []),
    job.application_fee_amount,
    job.onboarding_fee_amount,
    job.fee_currency || 'INR',
    job.fee_label_application || 'Application Fee',
    job.fee_label_onboarding || 'Onboarding Fee',
    job.workflow_template_id,
    job.status,
    job.created_by,
    job.created_at,
    job.updated_at,
    job.total_vacancies,
    job.vacancies_per_district,
    job.min_age,
    job.max_age,
    job.salary_honorarium,
    job.recruitment_mode,
    job.project_pdf_url,
    job.project_video_url,
    job.jd_pdf_url,
    job.project_overview,
    job.project_duration,
    job.recruitment_status,
    job.acknowledgement_text,
    job.project_pdf_enabled ?? true,
    job.project_video_enabled ?? true,
    job.is_trashed ?? false,
    job.trashed_at,
    job.is_featured ?? false,
    job.is_urgent ?? false,
    job.sort_order ?? 0,
    job.publish_date,
    job.closing_date,
    job.application_close_date,
    job.vacancies_per_taluka,
    job.never_close_applications ?? false,
    job.display_deadline_public ?? true,
    job.salary_amount,
    job.salary_type,
    job.salary_package_type,
    job.salary_package_custom,
  ]);

  console.log(`✓ Restored: [${job.title}] (ID: ${job.id}) as '${job.status}'`);
}

// 4. Verify restored state
const allJobs = await client.query(`
  SELECT id, title, slug, department, status, is_trashed, closing_date, never_close_applications
  FROM rms_job_postings
  ORDER BY created_at DESC;
`);

console.log(`\n=== Verification: Total Jobs in rms_job_postings: ${allJobs.rows.length} ===`);
console.table(allJobs.rows);

await client.end();
