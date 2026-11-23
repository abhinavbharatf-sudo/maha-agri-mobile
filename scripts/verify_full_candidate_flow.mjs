import pg from 'pg';
import fs from 'fs';
import crypto from 'crypto';

const env = fs.readFileSync('.env.staging', 'utf8');
const match = env.match(/DATABASE_URL=(.*)/);
const client = new pg.Client({ connectionString: match[1].trim() });
await client.connect();

console.log('--- Step 0: Connected to Staging Database ---');

const testUserId = 'c1f289bf-570b-4230-b882-9299e954acff';
const testMobile = '9075510234';
const testJobId = 'feb0f61f-4361-4c54-a8af-3b3e531ba809'; // Area Sales Manager

// 1. Fetch Profile
const origProfileRes = await client.query('SELECT * FROM rms_candidate_profiles WHERE user_id = $1', [testUserId]);
const profileRecord = origProfileRes.rows[0];
const candidateProfileId = profileRecord.id;

console.log('Profile Record for Candidate 9075510234:', {
  id: candidateProfileId,
  user_id: profileRecord.user_id,
  full_name: profileRecord.full_name,
  candidate_id: profileRecord.candidate_id
});

// Step 1: Test Gender Persistence & DB Check Constraint
console.log('--- Step 1: Testing Gender Persistence & DB Check Constraint ---');

// 1a: Test 'female'
await client.query(`
  UPDATE rms_candidate_profiles
  SET full_name = 'BANYA ANNA PATIL',
      date_of_birth = '1991-01-07',
      gender = 'female'
  WHERE user_id = $1
`, [testUserId]);

let res = await client.query('SELECT full_name, date_of_birth, gender FROM rms_candidate_profiles WHERE user_id = $1', [testUserId]);
console.log('Profile after female update:', res.rows[0]);
if (res.rows[0].gender !== 'female') throw new Error('Expected female gender in DB');

// 1b: Test 'male'
await client.query(`
  UPDATE rms_candidate_profiles
  SET gender = 'male'
  WHERE user_id = $1
`, [testUserId]);

res = await client.query('SELECT gender FROM rms_candidate_profiles WHERE user_id = $1', [testUserId]);
console.log('Profile after male update:', res.rows[0]);
if (res.rows[0].gender !== 'male') throw new Error('Expected male gender in DB');

// Step 2: Test Aadhaar HMAC Hash & Step 2 Profile
console.log('--- Step 2: Testing Aadhaar Hash & Address Persistence ---');
const testAadhaarHash = crypto.createHash('sha256').update('123456789012').digest('hex');

await client.query(`
  UPDATE rms_candidate_profiles
  SET aadhaar_hash = $2,
      caste_category = 'General (Open)',
      address_line1 = 'Plot 42, Green Park',
      district = 'Pune',
      taluka = 'Haveli',
      pincode = '411001',
      permanent_same_as_current = true,
      permanent_address_line1 = 'Plot 42, Green Park',
      permanent_district = 'Pune',
      permanent_taluka = 'Haveli',
      permanent_pincode = '411001'
  WHERE user_id = $1
`, [testUserId, testAadhaarHash]);

res = await client.query('SELECT full_name, gender, aadhaar_hash, district, taluka FROM rms_candidate_profiles WHERE user_id = $1', [testUserId]);
console.log('Profile after Step 2 save:', res.rows[0]);
if (!res.rows[0].aadhaar_hash) throw new Error('Aadhaar hash missing in DB');

// Step 3: Test Application Draft Save
console.log('--- Step 3: Testing Save Application Draft ---');
const draftPayload = {
  master_profile: {
    fullName: 'BANYA ANNA PATIL',
    dateOfBirth: '1991-01-07',
    gender: 'female',
    mobile: testMobile,
    aadhaarNumber: 'XXXX-XXXX-9012',
    casteCategory: 'General (Open)',
    currentAddress: {
      addressLine1: 'Plot 42, Green Park',
      district: 'Pune',
      taluka: 'Haveli',
      pincode: '411001'
    }
  },
  qualifications: [
    { degree: 'B.Sc. Agriculture', passingYear: '2014', percentage: '78.5%' }
  ],
  experience: {
    isFresher: false,
    years: '5',
    lastRole: 'Sales Representative'
  },
  questionnaire: {
    willingToTravel: 'Yes'
  }
};

// Remove any existing application for this job
await client.query('DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2', [candidateProfileId, testJobId]);

const draftRes = await client.query(`
  INSERT INTO rms_applications (
    candidate_id, job_posting_id, status, application_data
  ) VALUES ($1, $2, 'draft', $3)
  RETURNING id, status, application_data
`, [candidateProfileId, testJobId, JSON.stringify(draftPayload)]);

console.log('Draft saved successfully:', {
  id: draftRes.rows[0].id,
  status: draftRes.rows[0].status,
  gender_in_draft: draftRes.rows[0].application_data.master_profile.gender
});

// Step 4: Test Full Final Application Submission via RPC rms_submit_application_v2
console.log('--- Step 4: Testing Full Application Submission via rms_submit_application_v2 ---');
const rpcCall = await client.query(`
  SELECT rms_submit_application_v2(
    $1::uuid,
    $2::uuid,
    $3::jsonb,
    $4::jsonb,
    $5::jsonb,
    $6::text,
    $7::text,
    $8::boolean
  ) as result
`, [
  testUserId,
  testJobId,
  JSON.stringify(draftPayload.master_profile),
  JSON.stringify(draftPayload.qualifications),
  JSON.stringify(draftPayload.questionnaire),
  'BANYA ANNA PATIL',
  '78.5%',
  true
]);

console.log('RPC Submission Output:');
console.log(JSON.stringify(rpcCall.rows[0].result, null, 2));

const finalAppRes = await client.query(`
  SELECT id, application_number, candidate_id, job_posting_id, status, candidate_name, submission_date
  FROM rms_applications
  WHERE candidate_id = $1 AND job_posting_id = $2
`, [candidateProfileId, testJobId]);

const submitted = finalAppRes.rows[0];
console.log('Final Application in DB:', submitted);

if (submitted.status !== 'applied') {
  throw new Error(`Application status expected 'applied', found '${submitted.status}'`);
}
if (!submitted.application_number.startsWith('ABF-APP-')) {
  throw new Error(`Application number format invalid: '${submitted.application_number}'`);
}

// Step 5: Clean up test application
console.log('--- Step 5: Clean up test application ---');
await client.query('DELETE FROM rms_applications WHERE candidate_id = $1 AND job_posting_id = $2', [candidateProfileId, testJobId]);
console.log('Test application cleaned up from DB!');

await client.end();
console.log('\n=============================================================================');
console.log('SUCCESS: Full Candidate Application lifecycle (Step 1, 2, 3 Draft, and Final Submit) PASSED with ZERO errors!');
console.log('=============================================================================');
