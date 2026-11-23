import pg from 'pg';
import fs from 'fs';

const envPath = fs.existsSync('.env.staging') ? '.env.staging' : 'project/.env.staging';
const env = fs.readFileSync(envPath, 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

console.log('--- Step 0: Test Connection to Staging DB ---');

const testUserId = 'c1f289bf-570b-4230-b882-9299e954acff';
const testJobId = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'; // Area Sales Manager

// 1. Get profile PK
const profRes = await client.query('SELECT id, user_id, mobile FROM rms_candidate_profiles WHERE user_id = $1', [testUserId]);
const profileId = profRes.rows[0].id;
console.log('Profile PK:', profileId);

// 2. Test Step 1: Update Profile with Full Name, DOB, Gender
console.log('--- Step 1: Testing Profile Gender & DOB Update ---');
await client.query(`
  UPDATE rms_candidate_profiles
  SET full_name = 'BANYA ANNA PATIL',
      date_of_birth = '1991-01-07',
      gender = 'female',
      alternate_mobile = '9876543210'
  WHERE id = $1
`, [profileId]);

let check1 = await client.query('SELECT full_name, date_of_birth, gender, alternate_mobile FROM rms_candidate_profiles WHERE id = $1', [profileId]);
console.log('Updated Step 1 in DB:', check1.rows[0]);

// 3. Test Step 2: Update Profile with Aadhaar & Address
console.log('--- Step 2: Testing Aadhaar Hash & Address Update ---');
await client.query(`
  UPDATE rms_candidate_profiles
  SET aadhaar_hash = 'sha256_mock_hash_patil_9012',
      caste_category = 'General (Open)',
      address_line1 = '123 Market Road',
      district = 'Pune',
      taluka = 'Haveli',
      pincode = '411001',
      permanent_same_as_current = true,
      permanent_address_line1 = '123 Market Road',
      permanent_district = 'Pune',
      permanent_taluka = 'Haveli',
      permanent_pincode = '411001'
  WHERE id = $1
`, [profileId]);

let check2 = await client.query('SELECT full_name, gender, aadhaar_hash, district, taluka, pincode FROM rms_candidate_profiles WHERE id = $1', [profileId]);
console.log('Updated Step 2 in DB:', check2.rows[0]);

// 4. Test Step 3: Insert or update draft application
console.log('--- Step 3: Testing Draft Application in rms_applications ---');
// Clean any existing test application for this job
await client.query('DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2', [profileId, testJobId]);

const appDataPayload = {
  master_profile: {
    fullName: 'BANYA ANNA PATIL',
    dateOfBirth: '1991-01-07',
    gender: 'female',
    mobile: '9075510234',
    aadhaarNumber: 'XXXX-XXXX-9012',
    casteCategory: 'General (Open)'
  },
  job_specific: {
    preferredDistrict: 'Pune',
    preferredTaluka: 'Haveli',
    willingToRelocate: true
  }
};

const draftRes = await client.query(`
  INSERT INTO rms_applications (
    candidate_id,
    job_posting_id,
    status,
    application_data,
    preferred_district,
    preferred_location,
    updated_at
  ) VALUES ($1, $2, 'draft', $3, 'Pune', 'Haveli', now())
  RETURNING id, application_number, status, application_data
`, [profileId, testJobId, JSON.stringify(appDataPayload)]);

console.log('Draft created:', {
  id: draftRes.rows[0].id,
  status: draftRes.rows[0].status,
  app_data_gender: draftRes.rows[0].application_data.master_profile.gender
});

// 5. Test Final Submission: Promote draft to submitted
console.log('--- Step 4: Testing Final Submission (Promoting Draft to Submitted) ---');
const submitRes = await client.query(`
  UPDATE rms_applications
  SET status = 'submitted',
      submitted_at = now(),
      last_status_change_at = now(),
      updated_at = now()
  WHERE id = $1
  RETURNING id, application_number, status, submitted_at
`, [draftRes.rows[0].id]);

console.log('Submitted Application:', submitRes.rows[0]);

if (submitRes.rows[0].status !== 'submitted') {
  throw new Error(`Expected submitted status, got: ${submitRes.rows[0].status}`);
}

// 6. Clean up test application
console.log('--- Step 5: Clean up test application from Staging ---');
await client.query('DELETE FROM rms_applications WHERE id = $1', [draftRes.rows[0].id]);
console.log('Test application cleaned up successfully!');

await client.end();
console.log('\n>>> STAGING DATABASE FORM SAVE & SUBMIT TEST COMPLETED SUCCESSFULLY WITH 0 ERRORS! <<<');
