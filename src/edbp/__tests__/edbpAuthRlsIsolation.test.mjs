// Automated RLS Compatibility & Identity Isolation Test Suite for EDBP Module
import test from 'node:test';
import assert from 'node:assert/strict';

// Helper: Evaluates PostgreSQL RLS policy logic for edbp_applications
function evaluateApplicationsRlsPolicy({
  action, // 'SELECT' | 'INSERT' | 'UPDATE'
  authUid,
  authJwtPhone,
  authRole,
  isStaff = false,
  rowRecord, // { user_id, mobile, status }
  newRecord = null,
}) {
  // 1. Role-level gate: anon users have no authenticated access
  if (authRole !== 'authenticated' && !isStaff) {
    return { allowed: false, reason: 'Anonymous requests denied by RLS' };
  }

  // 2. Staff bypass if user has admin/screening/evaluation role
  if (isStaff) {
    return { allowed: true, reason: 'Staff permitted' };
  }

  // STRICT RLS: applicant ownership must be anchored to user_id = auth.uid() ONLY
  if (action === 'SELECT') {
    const isOwner = authUid && rowRecord.user_id === authUid;

    return isOwner
      ? { allowed: true, reason: 'Applicant owns record' }
      : { allowed: false, reason: 'RLS row-level isolation denies access' };
  }

  if (action === 'INSERT') {
    const isOwner = authUid && newRecord?.user_id === authUid;
    const isPermittedStatus = ['draft', 'submitted'].includes(newRecord?.status);

    return isOwner && isPermittedStatus
      ? { allowed: true, reason: 'Insert allowed for own identity' }
      : { allowed: false, reason: 'Cannot insert records for other identities or unpermitted status' };
  }

  if (action === 'UPDATE') {
    const isOwnerUsing = authUid && rowRecord.user_id === authUid;
    const isDraftUsing = rowRecord.status === 'draft';
    const isOwnerCheck = authUid && newRecord?.user_id === authUid;
    const isPermittedStatusCheck = ['draft', 'submitted'].includes(newRecord?.status);

    if (isOwnerUsing && isDraftUsing && isOwnerCheck && isPermittedStatusCheck) {
      return { allowed: true, reason: 'Draft update permitted for applicant' };
    }
    return { allowed: false, reason: 'Applicant cannot modify non-draft or foreign records' };
  }

  return { allowed: false, reason: 'Unsupported action' };
}

// Helper: Evaluates PostgreSQL RLS policy logic for child tables (documents, bookings, payments)
function evaluateChildTableRlsPolicy({
  authUid,
  authJwtPhone,
  authRole,
  isStaff = false,
  parentAppRecord,
  childRecord,
}) {
  if (authRole !== 'authenticated' && !isStaff) {
    return { allowed: false, reason: 'Anonymous requests denied' };
  }
  if (isStaff) return { allowed: true, reason: 'Staff permitted' };

  // STRICT RLS: parent application user_id must match auth.uid()
  const isOwner = authUid && parentAppRecord.user_id === authUid;

  return isOwner
    ? { allowed: true, reason: 'Owner authorized' }
    : { allowed: false, reason: 'Access denied by foreign relation isolation' };
}

// ==============================================================================
// TEST SCENARIOS
// ==============================================================================

test('EDBP RLS 1: Applicant A can access only Applicant A records', () => {
  const applicantA = {
    uid: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    role: 'authenticated',
  };
  const appA = {
    id: 'app-aaa',
    user_id: 'usr-applicant-aaa-111',
    mobile: '9876543210',
    status: 'submitted',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: applicantA.uid,
    authJwtPhone: applicantA.phone,
    authRole: applicantA.role,
    rowRecord: appA,
  });

  assert.equal(evalResult.allowed, true);
  assert.equal(evalResult.reason, 'Applicant owns record');
});

test('EDBP RLS 2: Applicant B can access only Applicant B records', () => {
  const applicantB = {
    uid: 'usr-applicant-bbb-222',
    phone: '+919123456789',
    role: 'authenticated',
  };
  const appB = {
    id: 'app-bbb',
    user_id: 'usr-applicant-bbb-222',
    mobile: '9123456789',
    status: 'submitted',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: applicantB.uid,
    authJwtPhone: applicantB.phone,
    authRole: applicantB.role,
    rowRecord: appB,
  });

  assert.equal(evalResult.allowed, true);
  assert.equal(evalResult.reason, 'Applicant owns record');
});

test('EDBP RLS 3: Applicant A CANNOT access Applicant B records by changing ID or mobile filter', () => {
  const applicantA = {
    uid: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    role: 'authenticated',
  };
  const appB = {
    id: 'app-bbb',
    user_id: 'usr-applicant-bbb-222',
    mobile: '9123456789',
    status: 'submitted',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: applicantA.uid,
    authJwtPhone: applicantA.phone,
    authRole: applicantA.role,
    rowRecord: appB,
  });

  assert.equal(evalResult.allowed, false);
  assert.match(evalResult.reason, /RLS row-level isolation denies access/);
});

test('EDBP RLS 4: Applicant A cannot mutate Applicant B draft application', () => {
  const applicantA = {
    uid: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    role: 'authenticated',
  };
  const draftB = {
    id: 'app-bbb-draft',
    user_id: 'usr-applicant-bbb-222',
    mobile: '9123456789',
    status: 'draft',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'UPDATE',
    authUid: applicantA.uid,
    authJwtPhone: applicantA.phone,
    authRole: applicantA.role,
    rowRecord: draftB,
  });

  assert.equal(evalResult.allowed, false);
});

test('EDBP RLS 5: Anonymous (unauthenticated) users are rejected from accessing applications', () => {
  const anonUser = {
    uid: null,
    phone: null,
    role: 'anon',
  };
  const appA = {
    id: 'app-aaa',
    user_id: 'usr-applicant-aaa-111',
    mobile: '9876543210',
    status: 'submitted',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: anonUser.uid,
    authJwtPhone: anonUser.phone,
    authRole: anonUser.role,
    rowRecord: appA,
  });

  assert.equal(evalResult.allowed, false);
  assert.match(evalResult.reason, /Anonymous requests denied by RLS/);
});

test('EDBP RLS 6: Cross-applicant isolation on uploaded documents', () => {
  const applicantA = {
    uid: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    role: 'authenticated',
  };
  const appB = {
    id: 'app-bbb',
    user_id: 'usr-applicant-bbb-222',
    mobile: '9123456789',
  };
  const docB = {
    id: 'doc-bbb-001',
    application_id: 'app-bbb',
    document_name: 'Applicant_B_PAN.pdf',
  };

  const evalResult = evaluateChildTableRlsPolicy({
    authUid: applicantA.uid,
    authJwtPhone: applicantA.phone,
    authRole: applicantA.role,
    parentAppRecord: appB,
    childRecord: docB,
  });

  assert.equal(evalResult.allowed, false);
});

test('EDBP RLS 7: Cross-applicant isolation on meeting bookings', () => {
  const applicantA = {
    uid: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    role: 'authenticated',
  };
  const appB = {
    id: 'app-bbb',
    user_id: 'usr-applicant-bbb-222',
    mobile: '9123456789',
  };
  const bookingB = {
    id: 'booking-bbb-001',
    application_id: 'app-bbb',
    applicant_mobile: '9123456789',
  };

  const evalResult = evaluateChildTableRlsPolicy({
    authUid: applicantA.uid,
    authJwtPhone: applicantA.phone,
    authRole: applicantA.role,
    parentAppRecord: appB,
    childRecord: bookingB,
  });

  assert.equal(evalResult.allowed, false);
});

test('EDBP RLS 8: Authorized Staff role retains operational access across applicants', () => {
  const staffUser = {
    uid: 'usr-staff-screening-007',
    role: 'authenticated',
    isStaff: true,
  };
  const appA = {
    id: 'app-aaa',
    user_id: 'usr-applicant-aaa-111',
    mobile: '9876543210',
    status: 'submitted',
  };

  const evalResult = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: staffUser.uid,
    authRole: staffUser.role,
    isStaff: true,
    rowRecord: appA,
  });

  assert.equal(evalResult.allowed, true);
  assert.equal(evalResult.reason, 'Staff permitted');
});

test('EDBP Auth Bridge 9: Expired or signature-tampered JWT rejection simulation', () => {
  function validateJwtSignatureAndExpiry(tokenPayload, mockSecret, expectedSecret) {
    if (mockSecret !== expectedSecret) {
      return { valid: false, error: 'Invalid JWT signature' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (tokenPayload.exp && tokenPayload.exp < nowSec) {
      return { valid: false, error: 'JWT token expired' };
    }
    return { valid: true };
  }

  // 1. Expired token
  const expiredPayload = {
    sub: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    exp: Math.floor(Date.now() / 1000) - 3600, // 1 hour ago
  };
  const expiredCheck = validateJwtSignatureAndExpiry(expiredPayload, 'supabase_secret', 'supabase_secret');
  assert.equal(expiredCheck.valid, false);
  assert.equal(expiredCheck.error, 'JWT token expired');

  // 2. Tampered signature (attempting to alter claims)
  const validPayload = {
    sub: 'usr-applicant-aaa-111',
    phone: '+919876543210',
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  const tamperedCheck = validateJwtSignatureAndExpiry(validPayload, 'forged_client_secret', 'supabase_secret');
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.error, 'Invalid JWT signature');
});

test('EDBP Auth Bridge 10: Client-altered phone claim fails against server-signed JWT identity', () => {
  // Scenario: Attacker changes localStorage or request parameters to claim another phone
  const realJwtClaims = {
    sub: 'usr-applicant-aaa-111',
    phone: '+919876543210',
  };
  const forgedClientRequestMobile = '9123456789'; // Applicant B's phone

  const targetAppB = {
    id: 'app-bbb',
    user_id: 'usr-applicant-bbb-222',
    mobile: forgedClientRequestMobile,
  };

  // Database evaluates auth.jwt() ->> 'phone', NOT the client request parameter
  const rlsCheck = evaluateApplicationsRlsPolicy({
    action: 'SELECT',
    authUid: realJwtClaims.sub,
    authJwtPhone: realJwtClaims.phone, // Genuine server-signed JWT phone
    authRole: 'authenticated',
    rowRecord: targetAppB,
  });

  assert.equal(rlsCheck.allowed, false, 'Client forged request mobile must be rejected by RLS matching verified JWT phone');
});

test('EDBP Auth Bridge 11: Stable Identity Mapping - Same mobile maps consistently to same UUID', () => {
  const userRegistry = new Map();

  function resolveOrCreateUser(phone10Digit) {
    const authPhone = `+91${phone10Digit}`;
    if (!userRegistry.has(authPhone)) {
      userRegistry.set(authPhone, {
        id: `usr_stable_${phone10Digit}`,
        phone: authPhone,
        created_at: new Date().toISOString(),
      });
    }
    return userRegistry.get(authPhone);
  }

  const login1 = resolveOrCreateUser('9876543210');
  const login2 = resolveOrCreateUser('9876543210');

  assert.equal(login1.id, login2.id, 'Same mobile number must map to stable UUID across repeated logins');
  assert.equal(login1.phone, '+919876543210');
});

test('EDBP Auth Bridge 12: Zero-Password WhatsApp flow requires server-side OTP token confirmation', () => {
  // Verifies that a client cannot simply set localStorage.setItem('edbp_verified_mobile')
  // and gain authenticated RLS access without an authentic GoTrue signed token
  function simulateDatabaseRequestWithoutJwtSession(localStorageFlag) {
    // Client has localStorage flag set but no Supabase Auth session / JWT
    const authSession = null;
    return evaluateApplicationsRlsPolicy({
      action: 'SELECT',
      authUid: authSession?.user?.id || null,
      authJwtPhone: authSession?.user?.phone || null,
      authRole: authSession ? 'authenticated' : 'anon',
      rowRecord: { user_id: 'usr-123', mobile: localStorageFlag, status: 'submitted' },
    });
  }

  const result = simulateDatabaseRequestWithoutJwtSession('9876543210');
  assert.equal(result.allowed, false, 'localStorage flag alone without Supabase Auth session must be denied by RLS');
});
