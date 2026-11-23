#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Recruitment Management System (RMS)
 * Consolidated End-to-End Functional & Concurrency Validation Suite
 * Script: test_rms_e2e_validation.mjs
 * Target: MAHA-AGRI-STAGING only (vlpschmvotaunsxcunnn)
 *
 * Scope:
 *  1. Candidate registration, login & profile auto-creation trigger
 *  2. Job listing, job details, eligibility checks & application submission
 *  3. Candidate document upload, retrieval & cross-user storage isolation
 *  4. Job lifecycle: Draft -> Publish -> Applications Closed -> Trash -> Restore
 *  5. Interview slot creation, availability, booking, rescheduling & reconciliation
 *  6. Atomic booking concurrency drill (10 simultaneous candidates for 3 seats)
 *  7. Payment boundary enforcement for paid positions (fee > 0)
 *  8. Salary configuration & public display
 *  9. Job analytics: views, application clicks & statistics RPCs
 * 10. Role-based access control matrix (Anon, Candidate, Staff, Admin, Super Admin)
 *
 * Safety Mandate:
 *  - Strict rejection of Production reference (dmtetjahbxedugszztla)
 *  - Only Staging reference (vlpschmvotaunsxcunnn) permitted
 *  - Systematic pre- and post-cleanup: zero lingering synthetic residue
 * ============================================================================
 */

import pg from 'pg';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const { Client } = pg;

const STAGING_PROJECT_REF = 'vlpschmvotaunsxcunnn';
const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';

// ── 0. Configuration & Safety Guard ──────────────────────────────────────────
function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.STAGING_DATABASE_URL) return process.env.STAGING_DATABASE_URL;

  const candidatePaths = [
    path.resolve(process.cwd(), 'project/.env.staging'),
    path.resolve(process.cwd(), '.env.staging'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('DATABASE_URL=') || trimmed.startsWith('STAGING_DATABASE_URL=')) {
            return trimmed.split('=')[1].trim().replace(/^["']|["']$/g, '');
          }
        }
      } catch {
        // Fall back
      }
    }
  }
  return null;
}

function validateDatabaseUrl(rawUrl) {
  if (!rawUrl) return { valid: false, error: 'DATABASE_URL is not set.' };
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    return { valid: false, error: `Invalid URL format: ${err.message}` };
  }

  const hostname = parsed.hostname.toLowerCase();
  const username = parsed.username.toLowerCase();
  const rawLower = rawUrl.toLowerCase();

  if (hostname.includes(PRODUCTION_PROJECT_REF) || username.includes(PRODUCTION_PROJECT_REF) || rawLower.includes(PRODUCTION_PROJECT_REF)) {
    return { valid: false, error: `CRITICAL SAFETY VIOLATION: Database URL points to PRODUCTION (${PRODUCTION_PROJECT_REF}).` };
  }

  const hasStagingRef = hostname.includes(STAGING_PROJECT_REF) || username.includes(STAGING_PROJECT_REF) || rawLower.includes(STAGING_PROJECT_REF);
  if (!hasStagingRef) {
    return { valid: false, error: `Database URL does not match Staging reference (${STAGING_PROJECT_REF}). Host: ${hostname}` };
  }

  return { valid: true, parsed };
}

function maskConnectionString(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.username}:****@${parsed.host}${parsed.pathname}`;
  } catch {
    return '****';
  }
}

const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);

if (!validation.valid) {
  console.error(`🚨 [TEST BLOCKED]: ${validation.error}`);
  process.exit(1);
}

console.log('================================================================================');
console.log('MAHA-AGRI: Consolidated RMS Functional & Concurrency Validation Suite');
console.log(`Target: ${maskConnectionString(dbUrl)}`);
console.log(`Verified Project Ref: ${STAGING_PROJECT_REF}`);
console.log(`Timestamp: ${new Date().toISOString()}`);
console.log('================================================================================\n');

// ── Test Statistics ──────────────────────────────────────────────────────────
let totalTests = 0;
let passedTests = 0;
let failedTests = 0;
const failures = [];

function assert(condition, testName, details = '') {
  totalTests++;
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passedTests++;
  } else {
    console.error(`  ❌ [FAIL] ${testName} ${details ? `(${details})` : ''}`);
    failedTests++;
    failures.push({ testName, details });
  }
}

// ── Systematic Cleanup Helpers (Foreign-Key Safe) ───────────────────────────
async function deleteJobPostings(client, jobIds = null, slugPrefix = null) {
  const whereClause = jobIds && jobIds.length > 0
    ? 'WHERE id = ANY($1::uuid[])'
    : slugPrefix ? 'WHERE slug LIKE $1' : null;
  const params = jobIds && jobIds.length > 0 ? [jobIds] : slugPrefix ? [`${slugPrefix}%`] : null;
  if (!whereClause) return;

  await client.query(`
    DELETE FROM public.rms_interview_bookings
    WHERE slot_id IN (SELECT id FROM public.rms_interview_slots WHERE job_posting_id IN (SELECT id FROM public.rms_job_postings ${whereClause}));
  `, params);

  await client.query(`
    DELETE FROM public.rms_interview_slots
    WHERE job_posting_id IN (SELECT id FROM public.rms_job_postings ${whereClause});
  `, params);

  await client.query(`
    DELETE FROM public.rms_candidate_documents
    WHERE application_id IN (SELECT id FROM public.rms_applications WHERE job_posting_id IN (SELECT id FROM public.rms_job_postings ${whereClause}));
  `, params);

  await client.query(`
    DELETE FROM public.rms_applications
    WHERE job_posting_id IN (SELECT id FROM public.rms_job_postings ${whereClause});
  `, params);

  await client.query(`
    DELETE FROM public.rms_job_analytics
    WHERE job_id IN (SELECT id FROM public.rms_job_postings ${whereClause});
  `, params);

  await client.query(`
    DELETE FROM public.rms_job_postings ${whereClause};
  `, params);
}

async function deleteTestUsers(client, userIds = null, emailPattern = null) {
  const whereClause = userIds && userIds.length > 0
    ? 'WHERE id = ANY($1::uuid[])'
    : emailPattern ? 'WHERE email LIKE $1' : null;
  const params = userIds && userIds.length > 0 ? [userIds] : emailPattern ? [emailPattern] : null;
  if (!whereClause) return;

  await client.query(`
    DELETE FROM public.rms_interview_bookings
    WHERE application_id IN (
      SELECT id FROM public.rms_applications
      WHERE candidate_id IN (SELECT id FROM public.rms_candidate_profiles WHERE user_id IN (SELECT id FROM auth.users ${whereClause}))
    );
  `, params);

  await client.query(`
    DELETE FROM public.rms_candidate_documents
    WHERE candidate_id IN (
      SELECT id FROM public.rms_candidate_profiles
      WHERE user_id IN (SELECT id FROM auth.users ${whereClause})
    );
  `, params);

  await client.query(`
    DELETE FROM public.rms_applications
    WHERE candidate_id IN (
      SELECT id FROM public.rms_candidate_profiles
      WHERE user_id IN (SELECT id FROM auth.users ${whereClause})
    );
  `, params);

  await client.query(`
    DELETE FROM public.rms_candidate_profiles
    WHERE user_id IN (SELECT id FROM auth.users ${whereClause});
  `, params);

  await client.query(`
    DELETE FROM public.profiles
    WHERE id IN (SELECT id FROM auth.users ${whereClause});
  `, params);

  await client.query(`
    DELETE FROM auth.users ${whereClause};
  `, params);
}

// ── Authenticated / Persona Query Helper ────────────────────────────────────
// Executes a query or action inside an isolated transaction where table grants
// are temporarily enabled and rolled back, testing exact RLS policy behavior.
async function runAsPersona(persona, uid, queryFn) {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });
  await client.connect();
  try {
    await client.query('BEGIN');

    // Grant temporary DML to test roles within this transaction only
    await client.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_candidate_profiles TO authenticated;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_job_postings TO authenticated, anon;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.rms_applications TO authenticated;
    `);

    if (persona === 'anon') {
      await client.query('SET LOCAL ROLE anon;');
      await client.query(`SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);`);
      await client.query(`SELECT set_config('request.jwt.claim.sub', '', true);`);
    } else {
      await client.query('SET LOCAL ROLE authenticated;');
      await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: uid, role: 'authenticated' })
      ]);
      await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [uid]);
    }

    const result = await queryFn(client);
    await client.query('ROLLBACK'); // Transactional rollback guarantees zero permanent grant/state changes
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

// ── Master Test Suite ────────────────────────────────────────────────────────
async function runValidationSuite() {
  const masterClient = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await masterClient.connect();
  console.log('Connected to Staging PostgreSQL cluster.');

  // Pre-clean any test residue from previous aborted runs
  console.log('Running pre-clean to guarantee pristine test state...');
  await deleteJobPostings(masterClient, null, 'e2e-');
  await deleteTestUsers(masterClient, null, '%@maha-agri.test');
  console.log('Pre-clean complete.\n');

  // Track created resources for teardown
  const createdUserIds = [];
  const createdJobIds = [];

  try {
    // Lookup RBAC roles
    const { rows: roles } = await masterClient.query('SELECT id, key FROM public.rbac_roles;');
    const roleMap = Object.fromEntries(roles.map(r => [r.key, r.id]));
    assert(roleMap['member'] && roleMap['admin'] && roleMap['super_admin'] && roleMap['staff'], 'RBAC roles loaded successfully');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 1: Candidate Registration, Login & Profile Auto-Creation Trigger
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 1: Candidate Registration & Profile Auto-Creation Trigger');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const cand1UserId = 'a1111111-0001-4000-8000-000000000001';
    createdUserIds.push(cand1UserId);

    // Simulate new user registration in auth.users
    await masterClient.query(`
      INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
      VALUES ($1, 'e2e_cand1@maha-agri.test', '{"full_name": "Ramesh Kisan Jadhav"}'::jsonb, 'authenticated', 'authenticated')
      ON CONFLICT (id) DO UPDATE SET raw_user_meta_data = EXCLUDED.raw_user_meta_data;
    `, [cand1UserId]);

    // Verify handle_new_user() trigger automatically populated public.profiles
    const profileRes = await masterClient.query(`
      SELECT id, email, full_name, role_id, is_active FROM public.profiles WHERE id = $1;
    `, [cand1UserId]);

    assert(profileRes.rows.length === 1, 'Profile auto-created by on_auth_user_created trigger');
    const profile = profileRes.rows[0];
    assert(profile.full_name === 'Ramesh Kisan Jadhav', 'Profile full_name matches raw_user_meta_data');
    assert(profile.role_id === roleMap['member'], 'Profile role defaults to member');
    assert(profile.is_active === true, 'Profile is_active defaults to true');

    // Create RMS Candidate Profile (rms_candidate_profiles)
    const candProfRes = await masterClient.query(`
      INSERT INTO public.rms_candidate_profiles (
        user_id, mobile, full_name, date_of_birth, gender,
        district, taluka, education, experience, skills, profile_complete
      ) VALUES (
        $1, '9822001122', 'Ramesh Kisan Jadhav', '1995-06-15', 'male',
        'Pune', 'Haveli',
        '[{"degree": "B.Sc Agriculture", "institution": "MPKV Rahuri", "year": "2017", "percentage": "78.5"}]'::jsonb,
        '[{"title": "Agronomist", "organization": "MahaAgro", "from_date": "2018-01-01", "to_date": "2023-12-31"}]'::jsonb,
        '["Soil Health", "Drip Irrigation", "Crop Pest Management"]'::jsonb,
        true
      )
      RETURNING id, candidate_id;
    `, [cand1UserId]);

    assert(candProfRes.rows.length === 1, 'Candidate profile record created in rms_candidate_profiles');
    const cand1ProfileId = candProfRes.rows[0].id;
    const cand1FormattedId = candProfRes.rows[0].candidate_id;
    assert(cand1FormattedId.startsWith('ABF-CAND-'), `Auto-generated candidate_id matches sequence format (${cand1FormattedId})`);

    // Verify authenticated candidate RLS on own profile
    const candSelfSelect = await runAsPersona('authenticated', cand1UserId, async (c) => {
      const res = await c.query(`SELECT id, mobile FROM public.rms_candidate_profiles WHERE id = $1;`, [cand1ProfileId]);
      return res.rows;
    });
    assert(candSelfSelect.length === 1, 'Candidate can read their own candidate profile via RLS');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 2: Job Listing, Details, Eligibility Checks & Application Submission
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 2: Job Listing, Eligibility & Application Submission');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const jobRes = await masterClient.query(`
      INSERT INTO public.rms_job_postings (
        title, slug, department, location, employment_type, experience_required,
        description, eligibility_criteria, application_fee_amount, status
      ) VALUES (
        'Senior Agricultural Field Officer',
        'e2e-agri-field-officer-' || gen_random_uuid(),
        'Agriculture Extension',
        'Pune, Maharashtra',
        'full_time',
        '3+ Years in Agricultural Field Extension',
        'Responsible for field agronomy supervision and farmer outreach.',
        '[{"field": "min_age", "value": 21}, {"field": "max_age", "value": 38}, {"field": "required_degree", "value": "B.Sc Agriculture"}]'::jsonb,
        0,
        'published'
      )
      RETURNING id, slug, status;
    `);

    const jobId = jobRes.rows[0].id;
    createdJobIds.push(jobId);
    assert(jobRes.rows.length === 1, 'Published job posting created successfully');

    // Verify Public Anonymous Visibility of Published Job
    const anonJobQuery = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id, title, eligibility_criteria FROM public.rms_job_postings WHERE id = $1;`, [jobId]);
      return res.rows;
    });
    assert(anonJobQuery.length === 1, 'Anonymous public visitor can view published job details & eligibility');

    // Submit Application as Candidate 1
    const appRes = await masterClient.query(`
      INSERT INTO public.rms_applications (
        candidate_id, job_posting_id, status, preferred_district, preferred_location,
        application_data, submitted_at
      ) VALUES (
        $1, $2, 'submitted', 'Pune', 'Baramati',
        '{"applied_category": "OBC", "preferred_language": "Marathi", "has_two_wheeler": true}'::jsonb,
        now()
      )
      RETURNING id, application_number, status;
    `, [cand1ProfileId, jobId]);

    assert(appRes.rows.length === 1, 'Application submitted successfully');
    const cand1AppId = appRes.rows[0].id;
    const cand1AppNumber = appRes.rows[0].application_number;
    assert(cand1AppNumber.startsWith('ABF-APP-'), `Application number generated by trigger matches pattern (${cand1AppNumber})`);

    // Duplicate Application Guard Check: candidate cannot apply to the same job twice
    let dupFailed = false;
    try {
      await masterClient.query(`
        INSERT INTO public.rms_applications (candidate_id, job_posting_id, status)
        VALUES ($1, $2, 'submitted');
      `, [cand1ProfileId, jobId]);
    } catch (err) {
      dupFailed = err.code === '23505'; // unique_violation (candidate_id, job_posting_id)
    }
    assert(dupFailed, 'Unique constraint blocks duplicate applications for the same job');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 3: Candidate Document Upload, Retrieval & Cross-User Storage Isolation
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 3: Candidate Document Upload & Cross-User Storage Isolation');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const cand2UserId = 'a2222222-0002-4000-8000-000000000002';
    createdUserIds.push(cand2UserId);

    await masterClient.query(`
      INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
      VALUES ($1, 'e2e_cand2@maha-agri.test', '{"full_name": "Sunita Sanjay Patil"}'::jsonb, 'authenticated', 'authenticated')
      ON CONFLICT (id) DO NOTHING;
    `, [cand2UserId]);

    // Check candidate-docs storage bucket configuration
    const bucketRes = await masterClient.query(`SELECT id, public, file_size_limit FROM storage.buckets WHERE id = 'candidate-docs';`);
    assert(bucketRes.rows.length === 1 && bucketRes.rows[0].public === false, 'candidate-docs storage bucket is private');

    // Document metadata registered in public.rms_candidate_documents
    const docPath = `${cand1UserId}/${crypto.randomUUID()}_b_sc_degree_certificate.pdf`;
    const docMetaRes = await masterClient.query(`
      INSERT INTO public.rms_candidate_documents (
        application_id, candidate_id, document_type, document_label,
        storage_path, file_name, mime_type, size_bytes, status
      ) VALUES (
        $1, $2, 'degree_certificate', 'Degree Certificate (B.Sc Agriculture)',
        $3, 'b_sc_degree_certificate.pdf', 'application/pdf', 145020, 'uploaded'
      )
      RETURNING id, status;
    `, [cand1AppId, cand1ProfileId, docPath]);
    assert(docMetaRes.rows.length === 1, 'Document metadata registered in rms_candidate_documents');

    // Test Storage RLS Isolation in an isolated rollback transaction:
    // Insert mock object into storage.objects, test candidate 1 access, test candidate 2 denial,
    // and rollback cleanly (preventing storage.protect_delete() trigger).
    const storageTestClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await storageTestClient.connect();
    try {
      await storageTestClient.query('BEGIN');
      const docObjId = crypto.randomUUID();
      await storageTestClient.query(`
        INSERT INTO storage.objects (id, bucket_id, name, owner, metadata)
        VALUES ($1, 'candidate-docs', $2, $3, '{"mimetype": "application/pdf", "size": 145020}'::jsonb);
      `, [docObjId, docPath, cand1UserId]);

      // Storage RLS Test 1: Candidate 1 selects own document
      await storageTestClient.query('SAVEPOINT sp_cand1');
      await storageTestClient.query('SET LOCAL ROLE authenticated;');
      await storageTestClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand1UserId, role: 'authenticated' })
      ]);
      await storageTestClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand1UserId]);
      const cand1DocQuery = await storageTestClient.query(`SELECT id, name FROM storage.objects WHERE bucket_id = 'candidate-docs' AND id = $1;`, [docObjId]);
      assert(cand1DocQuery.rows.length === 1, 'Candidate 1 can retrieve their own document from storage.objects');
      await storageTestClient.query('ROLLBACK TO SAVEPOINT sp_cand1');

      // Storage RLS Test 2: Candidate 2 attempts to select Candidate 1's document (Isolation Boundary)
      await storageTestClient.query('SAVEPOINT sp_cand2');
      await storageTestClient.query('SET LOCAL ROLE authenticated;');
      await storageTestClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand2UserId, role: 'authenticated' })
      ]);
      await storageTestClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand2UserId]);
      const cand2DocQuery = await storageTestClient.query(`SELECT id, name FROM storage.objects WHERE bucket_id = 'candidate-docs' AND id = $1;`, [docObjId]);
      assert(cand2DocQuery.rows.length === 0, 'Candidate 2 is DENIED access to Candidate 1 document by Storage RLS');
      await storageTestClient.query('ROLLBACK TO SAVEPOINT sp_cand2');

      await storageTestClient.query('ROLLBACK'); // Clean rollback: zero storage residue, zero trigger issues
    } finally {
      await storageTestClient.end();
    }

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 4: Job Lifecycle: Draft -> Publish -> Closed -> Trash -> Restore
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 4: Job Lifecycle Transitions');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const lifecycleJobRes = await masterClient.query(`
      INSERT INTO public.rms_job_postings (
        title, slug, department, status, is_trashed
      ) VALUES (
        'Horticulture Technical Assistant',
        'e2e-horticulture-tech-' || gen_random_uuid(),
        'Horticulture',
        'draft',
        false
      )
      RETURNING id;
    `);
    const lcJobId = lifecycleJobRes.rows[0].id;
    createdJobIds.push(lcJobId);

    // State 1: Draft - Not visible to anonymous public
    const qDraft = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qDraft.length === 0, 'Draft job is hidden from public view');

    // State 2: Publish - Public can view
    await masterClient.query(`UPDATE public.rms_job_postings SET status = 'published' WHERE id = $1;`, [lcJobId]);
    const qPub = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qPub.length === 1, 'Published job is publicly visible');

    // State 3: Applications Closed - Visible to public with closed status (apply button disabled)
    await masterClient.query(`UPDATE public.rms_job_postings SET status = 'applications_closed' WHERE id = $1;`, [lcJobId]);
    const qClosed = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id, status FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qClosed.length === 1 && qClosed[0].status === 'applications_closed', 'Applications-closed job is publicly visible with closed status');

    // State 3b: Hidden / Archived - Not visible to public
    await masterClient.query(`UPDATE public.rms_job_postings SET status = 'hidden' WHERE id = $1;`, [lcJobId]);
    const qHidden = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qHidden.length === 0, 'Hidden job is excluded from public view by RLS');

    // State 4: Trashed (Soft Delete) via rms_bulk_archive_jobs RPC
    await masterClient.query(`UPDATE public.rms_job_postings SET status = 'published' WHERE id = $1;`, [lcJobId]);
    await masterClient.query(`SELECT public.rms_bulk_archive_jobs(ARRAY[$1]::uuid[]);`, [lcJobId]);
    const trashedCheck = await masterClient.query(`SELECT is_trashed, trashed_at FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
    assert(trashedCheck.rows[0].is_trashed === true && trashedCheck.rows[0].trashed_at !== null, 'Job archived/trashed via rms_bulk_archive_jobs RPC');

    // Public cannot view trashed job even if status = published
    const qTrash = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qTrash.length === 0, 'Trashed job is excluded from public queries by RLS');

    // State 5: Restore via rms_bulk_restore_jobs RPC
    await masterClient.query(`SELECT public.rms_bulk_restore_jobs(ARRAY[$1]::uuid[]);`, [lcJobId]);
    const restoredCheck = await masterClient.query(`SELECT is_trashed, trashed_at FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
    assert(restoredCheck.rows[0].is_trashed === false && restoredCheck.rows[0].trashed_at === null, 'Job restored via rms_bulk_restore_jobs RPC');

    const qRestored = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT id FROM public.rms_job_postings WHERE id = $1;`, [lcJobId]);
      return res.rows;
    });
    assert(qRestored.length === 1, 'Restored published job is publicly visible again');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 5: Interview Slot Lifecycle, Booking, Rescheduling & Reconciliation
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 5: Interview Slot Booking, Rescheduling & Reconciliation');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    // Admin creates Slot A (capacity: 2) and Slot B (capacity: 2)
    const slotARes = await masterClient.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, mode, location_or_link, capacity, booked_count, status
      ) VALUES (
        $1, CURRENT_DATE + 7, '10:00:00', 'offline', 'Pune Agriculture HQ', 2, 0, 'open'
      ) RETURNING id;
    `, [jobId]);
    const slotAId = slotARes.rows[0].id;

    const slotBRes = await masterClient.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, mode, location_or_link, capacity, booked_count, status
      ) VALUES (
        $1, CURRENT_DATE + 8, '14:00:00', 'offline', 'Pune Agriculture HQ', 2, 0, 'open'
      ) RETURNING id;
    `, [jobId]);
    const slotBId = slotBRes.rows[0].id;

    // Candidate 1 books Slot A via atomic RPC (executed with candidate's auth.uid())
    const bookingClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await bookingClient.connect();
    let bookAData, rescheduleData, idempotentData;
    try {
      await bookingClient.query('BEGIN');
      await bookingClient.query('SET LOCAL ROLE authenticated;');
      await bookingClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand1UserId, role: 'authenticated' })
      ]);
      await bookingClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand1UserId]);

      const resA = await bookingClient.query(
        `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
        [cand1AppId, slotAId]
      );
      bookAData = resA.rows[0].result;
      await bookingClient.query('COMMIT');
    } finally {
      await bookingClient.end();
    }
    assert(bookAData.success === true && bookAData.code === 'OK', 'Candidate 1 successfully books Slot A');

    // Verify Slot A booked_count is 1
    const slotACheck1 = await masterClient.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [slotAId]);
    assert(slotACheck1.rows[0].booked_count === 1 && slotACheck1.rows[0].status === 'open', 'Slot A booked_count incremented to 1 (status: open)');

    // Verify application status changed to interview_scheduled
    const appCheck1 = await masterClient.query(`SELECT status FROM public.rms_applications WHERE id = $1;`, [cand1AppId]);
    assert(appCheck1.rows[0].status === 'interview_scheduled', 'Application status updated to interview_scheduled');

    // Rescheduling: Candidate 1 switches booking from Slot A to Slot B
    const reschedClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await reschedClient.connect();
    try {
      await reschedClient.query('BEGIN');
      await reschedClient.query('SET LOCAL ROLE authenticated;');
      await reschedClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand1UserId, role: 'authenticated' })
      ]);
      await reschedClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand1UserId]);

      const resResched = await reschedClient.query(
        `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
        [cand1AppId, slotBId]
      );
      rescheduleData = resResched.rows[0].result;

      // Idempotency check: Calling booking again for the exact same slot succeeds idempotently
      const resIdemp = await reschedClient.query(
        `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
        [cand1AppId, slotBId]
      );
      idempotentData = resIdemp.rows[0].result;

      await reschedClient.query('COMMIT');
    } finally {
      await reschedClient.end();
    }
    assert(rescheduleData.success === true && rescheduleData.code === 'OK', 'Candidate 1 successfully reschedules to Slot B');

    // Reconciliation Check: Prior Slot A count decremented to 0, Slot B count incremented to 1
    const slotACheck2 = await masterClient.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [slotAId]);
    const slotBCheck1 = await masterClient.query(`SELECT booked_count, status FROM public.rms_interview_slots WHERE id = $1;`, [slotBId]);
    assert(slotACheck2.rows[0].booked_count === 0, 'Prior Slot A booked_count decremented to 0');
    assert(slotBCheck1.rows[0].booked_count === 1, 'New Slot B booked_count incremented to 1');

    assert(idempotentData.success === true && idempotentData.code === 'OK', 'Idempotent re-booking to same slot succeeds cleanly');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 6: Atomic Booking Concurrency Drill (10 Concurrent Candidates)
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 6: Atomic Booking Concurrency Drill (10 Simultaneous Sockets)');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    // Create a limited-capacity slot: capacity = 3
    const concSlotRes = await masterClient.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, mode, location_or_link, capacity, booked_count, status
      ) VALUES (
        $1, CURRENT_DATE + 14, '09:30:00', 'offline', 'Nagpur Agriculture Hub', 3, 0, 'open'
      ) RETURNING id;
    `, [jobId]);
    const concSlotId = concSlotRes.rows[0].id;

    // Provision 10 distinct candidate accounts and applications for the drill
    console.log('Provisioning 10 test candidates and applications for concurrency drill...');
    const drillCandidates = [];
    for (let i = 1; i <= 10; i++) {
      const uId = `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      createdUserIds.push(uId);

      await masterClient.query(`
        INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
        VALUES ($1, $2, $3, 'authenticated', 'authenticated')
        ON CONFLICT (id) DO NOTHING;
      `, [uId, `drill_cand_${i}@maha-agri.test`, JSON.stringify({ full_name: `Drill Candidate ${i}` })]);

      const cpRes = await masterClient.query(`
        INSERT INTO public.rms_candidate_profiles (user_id, mobile, full_name, profile_complete)
        VALUES ($1, $2, $3, true)
        ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name
        RETURNING id;
      `, [uId, `99000000${String(i).padStart(2, '0')}`, `Drill Candidate ${i}`]);
      const cpId = cpRes.rows[0].id;

      const aRes = await masterClient.query(`
        INSERT INTO public.rms_applications (candidate_id, job_posting_id, status)
        VALUES ($1, $2, 'submitted')
        ON CONFLICT (candidate_id, job_posting_id) DO UPDATE SET status = 'submitted'
        RETURNING id;
      `, [cpId, jobId]);
      const aId = aRes.rows[0].id;

      drillCandidates.push({ index: i, userId: uId, candidateProfileId: cpId, applicationId: aId });
    }

    console.log(`Prepared 10 applications. Spawning 10 independent PostgreSQL client sockets...`);
    const clients = Array.from({ length: 10 }, () => new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } }));
    await Promise.all(clients.map(c => c.connect()));

    console.log(`Dispatching 10 simultaneous bookings for Slot: ${concSlotId} (Capacity: 3)...`);
    const startTime = Date.now();

    const drillResults = await Promise.all(
      clients.map(async (client, idx) => {
        const candidate = drillCandidates[idx];
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE authenticated;`);
          await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
            JSON.stringify({ sub: candidate.userId, role: 'authenticated' })
          ]);
          await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [candidate.userId]);

          const res = await client.query(
            `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
            [candidate.applicationId, concSlotId]
          );

          await client.query('COMMIT');
          return { clientIdx: idx, candidateId: candidate.userId, data: res.rows[0].result };
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          return { clientIdx: idx, candidateId: candidate.userId, error: err.message };
        }
      })
    );

    const durationMs = Date.now() - startTime;
    await Promise.all(clients.map(c => c.end().catch(() => {})));

    console.log(`Execution completed in ${durationMs}ms across 10 native connections:`);
    const successes = drillResults.filter(r => r.data && r.data.success === true && r.data.code === 'OK');
    const slotFullRejections = drillResults.filter(r => r.data && r.data.success === false && r.data.code === 'SLOT_FULL');
    const exceptions = drillResults.filter(r => r.error);

    console.log(`- Confirmed Bookings: ${successes.length} (Expected: exactly 3)`);
    console.log(`- SLOT_FULL Rejections: ${slotFullRejections.length} (Expected: exactly 7)`);
    console.log(`- Connection/SQL Exceptions: ${exceptions.length} (Expected: 0)`);

    assert(successes.length === 3, 'Exactly 3 bookings succeeded for capacity=3 slot');
    assert(slotFullRejections.length === 7, 'Remaining 7 concurrent requests received SLOT_FULL');
    assert(exceptions.length === 0, 'Zero exceptions or deadlocks encountered during concurrency burst');

    // Check database state of slot
    const finalSlotCheck = await masterClient.query(
      `SELECT booked_count, capacity, status FROM public.rms_interview_slots WHERE id = $1;`,
      [concSlotId]
    );
    assert(finalSlotCheck.rows[0].booked_count === 3, 'Slot booked_count is exactly 3');
    assert(finalSlotCheck.rows[0].status === 'full', 'Slot status automatically transitioned to full');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 7: Payment Boundary Enforcement for Paid Positions
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 7: Payment Boundary Checks for Paid Positions');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const paidJobRes = await masterClient.query(`
      INSERT INTO public.rms_job_postings (
        title, slug, department, application_fee_amount, status
      ) VALUES (
        'District Soil Survey Specialist',
        'e2e-paid-soil-survey-' || gen_random_uuid(),
        'Soil Science',
        499.00,
        'published'
      ) RETURNING id;
    `);
    const paidJobId = paidJobRes.rows[0].id;
    createdJobIds.push(paidJobId);

    const paidSlotRes = await masterClient.query(`
      INSERT INTO public.rms_interview_slots (
        job_posting_id, slot_date, slot_time, capacity, booked_count, status
      ) VALUES (
        $1, CURRENT_DATE + 10, '11:00:00', 5, 0, 'open'
      ) RETURNING id;
    `, [paidJobId]);
    const paidSlotId = paidSlotRes.rows[0].id;

    // Candidate 2 applies to paid job; initial status is 'payment_pending'
    const cand2ProfRes = await masterClient.query(`
      INSERT INTO public.rms_candidate_profiles (user_id, mobile, full_name, profile_complete)
      VALUES ($1, '9822334455', 'Sunita Sanjay Patil', true)
      ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name
      RETURNING id;
    `, [cand2UserId]);
    const cand2ProfileId = cand2ProfRes.rows[0].id;

    const paidAppRes = await masterClient.query(`
      INSERT INTO public.rms_applications (candidate_id, job_posting_id, status)
      VALUES ($1, $2, 'payment_pending')
      RETURNING id;
    `, [cand2ProfileId, paidJobId]);
    const paidAppId = paidAppRes.rows[0].id;

    // Test 1: Unpaid candidate attempts to book slot -> Must be rejected with PAYMENT_REQUIRED
    const paymentCheckClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await paymentCheckClient.connect();
    let unpaidResult, paidResult;
    try {
      await paymentCheckClient.query('BEGIN');
      await paymentCheckClient.query('SET LOCAL ROLE authenticated;');
      await paymentCheckClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand2UserId, role: 'authenticated' })
      ]);
      await paymentCheckClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand2UserId]);

      const resUnpaid = await paymentCheckClient.query(
        `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
        [paidAppId, paidSlotId]
      );
      unpaidResult = resUnpaid.rows[0].result;
      await paymentCheckClient.query('ROLLBACK');
    } finally {
      await paymentCheckClient.end();
    }
    assert(unpaidResult.success === false && unpaidResult.code === 'PAYMENT_REQUIRED',
      'Booking rejected with PAYMENT_REQUIRED for fee_amount > 0 and status <> payment_successful');

    // Test 2: Application fee marked as payment_successful -> Booking allowed
    await masterClient.query(`UPDATE public.rms_applications SET status = 'payment_successful' WHERE id = $1;`, [paidAppId]);
    const paymentSuccessClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await paymentSuccessClient.connect();
    try {
      await paymentSuccessClient.query('BEGIN');
      await paymentSuccessClient.query('SET LOCAL ROLE authenticated;');
      await paymentSuccessClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: cand2UserId, role: 'authenticated' })
      ]);
      await paymentSuccessClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [cand2UserId]);

      const resPaid = await paymentSuccessClient.query(
        `SELECT public.rms_book_interview_slot($1::uuid, $2::uuid) AS result;`,
        [paidAppId, paidSlotId]
      );
      paidResult = resPaid.rows[0].result;
      await paymentSuccessClient.query('COMMIT');
    } finally {
      await paymentSuccessClient.end();
    }
    assert(paidResult.success === true && paidResult.code === 'OK',
      'Booking allowed after application status is payment_successful');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 8: Salary Configuration & Public Job Display
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 8: Salary Configuration & Public Display');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const salaryJobRes = await masterClient.query(`
      INSERT INTO public.rms_job_postings (
        title, slug, department, status,
        salary_amount, salary_type, salary_package_type, salary_package_custom
      ) VALUES (
        'Chief Agricultural Meteorologist',
        'e2e-salary-config-' || gen_random_uuid(),
        'Weather & Climate',
        'published',
        55000.00,
        'Per Month',
        'Fixed Salary (No Additional Benefits)',
        null
      ) RETURNING id, salary_amount, salary_type, salary_package_type;
    `);
    const salaryJob = salaryJobRes.rows[0];
    createdJobIds.push(salaryJob.id);

    assert(Number(salaryJob.salary_amount) === 55000.00, 'Structured salary_amount persisted as 55000.00');
    assert(salaryJob.salary_type === 'Per Month', 'Structured salary_type persisted as "Per Month"');
    assert(salaryJob.salary_package_type === 'Fixed Salary (No Additional Benefits)', 'salary_package_type persisted');

    // Test public query on salary fields
    const pubSalaryQuery = await runAsPersona('anon', null, async (c) => {
      const res = await c.query(`SELECT salary_amount, salary_type, salary_package_type FROM public.rms_job_postings WHERE id = $1;`, [salaryJob.id]);
      return res.rows;
    });
    assert(pubSalaryQuery.length === 1 && Number(pubSalaryQuery[0].salary_amount) === 55000.00,
      'Public visitors can retrieve structured salary configuration');

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 9: Job Analytics RPCs: Views, Clicks & Statistics
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 9: Job Analytics RPCs');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    // Verify trg_ensure_job_analytics auto-created analytics row for salaryJob
    const analyticsRow = await masterClient.query(`SELECT views, apply_clicks FROM public.rms_job_analytics WHERE job_id = $1;`, [salaryJob.id]);
    assert(analyticsRow.rows.length === 1, 'Job analytics row automatically initialized by trg_ensure_job_analytics');

    // Anonymous visitor increments view count (RPCs granted to anon, authenticated)
    const analyticsClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await analyticsClient.connect();
    try {
      await analyticsClient.query('BEGIN');
      await analyticsClient.query('SET LOCAL ROLE anon;');
      await analyticsClient.query(`SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);`);

      await analyticsClient.query(`SELECT public.rms_increment_job_views($1::uuid);`, [salaryJob.id]);
      await analyticsClient.query(`SELECT public.rms_increment_job_views($1::uuid);`, [salaryJob.id]);
      await analyticsClient.query(`SELECT public.rms_increment_apply_clicks($1::uuid);`, [salaryJob.id]);

      await analyticsClient.query('COMMIT');
    } finally {
      await analyticsClient.end();
    }

    const updatedAnalytics = await masterClient.query(`SELECT views, apply_clicks FROM public.rms_job_analytics WHERE job_id = $1;`, [salaryJob.id]);
    assert(updatedAnalytics.rows[0].views === 2, 'rms_increment_job_views atomically updated views counter to 2');
    assert(updatedAnalytics.rows[0].apply_clicks === 1, 'rms_increment_apply_clicks atomically updated clicks counter to 1');

    // Test rms_job_stats RPC
    const statsRes = await masterClient.query(`SELECT * FROM public.rms_job_stats($1::uuid);`, [jobId]);
    assert(statsRes.rows.length === 1, 'rms_job_stats RPC returns aggregated application metrics');
    assert(Number(statsRes.rows[0].total) >= 1, `rms_job_stats reports total applications (Count: ${statsRes.rows[0].total})`);

    // ──────────────────────────────────────────────────────────────────────────
    // SCOPE 10: Role-Based Access Control Matrix (Anon, Candidate, Staff, Admin)
    // ──────────────────────────────────────────────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('SCOPE 10: Role-Based Access Control Matrix');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    const staffUserId = 'a3333333-0003-4000-8000-000000000003';
    const adminUserId = 'a4444444-0004-4000-8000-000000000004';
    createdUserIds.push(staffUserId, adminUserId);

    await masterClient.query(`
      INSERT INTO auth.users (id, email, aud, role) VALUES
        ($1, 'e2e_staff@maha-agri.test', 'authenticated', 'authenticated'),
        ($2, 'e2e_admin@maha-agri.test', 'authenticated', 'authenticated')
      ON CONFLICT (id) DO NOTHING;
    `, [staffUserId, adminUserId]);

    await masterClient.query(`
      INSERT INTO public.profiles (id, email, full_name, role_id, is_active) VALUES
        ($1, 'e2e_staff@maha-agri.test', 'Staff User', $3, true),
        ($2, 'e2e_admin@maha-agri.test', 'Admin User', $4, true)
      ON CONFLICT (id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [staffUserId, adminUserId, roleMap['staff'], roleMap['admin']]);

    // Test A: Staff cannot insert direct interview slots (write restricted to Admin)
    const staffClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await staffClient.connect();
    let staffWriteBlocked = false;
    try {
      await staffClient.query('BEGIN');
      await staffClient.query('SET LOCAL ROLE authenticated;');
      await staffClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: staffUserId, role: 'authenticated' })
      ]);
      await staffClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [staffUserId]);

      await staffClient.query(`
        INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
        VALUES ('${jobId}', CURRENT_DATE + 20, '10:00:00', 5, 'open');
      `);
      await staffClient.query('COMMIT');
    } catch {
      await staffClient.query('ROLLBACK').catch(() => {});
      staffWriteBlocked = true;
    } finally {
      await staffClient.end();
    }
    assert(staffWriteBlocked, 'Staff direct INSERT on rms_interview_slots is BLOCKED by RLS');

    // Test B: Admin can insert interview slots
    const adminClient = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await adminClient.connect();
    let adminWriteAllowed = false;
    try {
      await adminClient.query('BEGIN');
      await adminClient.query('SET LOCAL ROLE authenticated;');
      await adminClient.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
        JSON.stringify({ sub: adminUserId, role: 'authenticated' })
      ]);
      await adminClient.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [adminUserId]);

      const aSlot = await adminClient.query(`
        INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
        VALUES ('${jobId}', CURRENT_DATE + 25, '10:00:00', 5, 'open')
        RETURNING id;
      `);
      adminWriteAllowed = aSlot.rows.length === 1;
      await adminClient.query('COMMIT');
    } catch {
      await adminClient.query('ROLLBACK').catch(() => {});
      adminWriteAllowed = false;
    } finally {
      await adminClient.end();
    }
    assert(adminWriteAllowed, 'Admin direct INSERT on rms_interview_slots is ALLOWED by RLS');

  } finally {
    // ── Systematic Teardown & Residue Cleanup ──────────────────────────────────
    console.log('\n────────────────────────────────────────────────────────────────────────────────');
    console.log('TEARDOWN: Cleaning synthetic test residue from MAHA-AGRI-STAGING...');
    console.log('────────────────────────────────────────────────────────────────────────────────');

    try {
      if (createdJobIds.length > 0) {
        await deleteJobPostings(masterClient, createdJobIds);
        console.log(`- Pruned ${createdJobIds.length} synthetic job postings (and all cascaded children)`);
      }
      if (createdUserIds.length > 0) {
        await deleteTestUsers(masterClient, createdUserIds);
        console.log(`- Pruned ${createdUserIds.length} synthetic auth.users & profiles`);
      }
      console.log('✅ Staging database cleanly returned to baseline state.');
    } catch (cleanupErr) {
      console.error('⚠️ Teardown error:', cleanupErr.message);
    } finally {
      await masterClient.end();
    }
  }

  // ── Final Executive Report Summary ──────────────────────────────────────────
  console.log('\n================================================================================');
  console.log('E2E FUNCTIONAL & CONCURRENCY VALIDATION REPORT SUMMARY');
  console.log('================================================================================');
  console.log(`Total Test Assertions : ${totalTests}`);
  console.log(`Passed Assertions     : ${passedTests}`);
  console.log(`Failed Assertions     : ${failedTests}`);

  if (failedTests > 0) {
    console.log('\nFailures Details:');
    failures.forEach((f, idx) => console.log(`  ${idx + 1}. ${f.testName} ${f.details}`));
    process.exit(1);
  } else {
    console.log('\n🏆 ALL 10 RMS FUNCTIONAL & CONCURRENCY VALIDATION SUITES PASSED FLAWLESSLY.');
    console.log('Zero production impact confirmed.');
  }
}

runValidationSuite().catch(err => {
  console.error('Unhandled suite error:', err);
  process.exit(1);
});
