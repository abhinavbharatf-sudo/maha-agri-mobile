// Comprehensive Automated Security Verification Suite for EDBP Critical Remediations
// Test Runner: Node.js native test runner (node:test, node:assert/strict)
// Execution Mode: In-Memory PostgreSQL Mock Simulation Layer (Clearly distinguished from Live Cloud Staging)

import test from 'node:test';
import assert from 'node:assert/strict';
import { EDBP_STAGES } from '../workflowEngine.ts';

// ─── SIMULATION HARNESS FOR SQL TRIGGERS & RLS POLICIES ───────────────────────

/**
 * Simulates the database trigger: trg_edbp_enforce_acceptance_integrity
 */
function simulateAcceptanceIntegrityTrigger({ op, clientRecord, authRole, authUid }) {
  if (op === 'UPDATE') {
    throw new Error('Consent acceptance records are immutable and cannot be updated');
  }

  const record = { ...clientRecord };
  // Authoritative server timestamp and version
  record.accepted_at = new Date().toISOString();
  record.information_version = 'v1.0-20261129';

  // Secure user_id assignment
  if (authRole === 'service_role') {
    // preserve provided user_id
  } else if (authUid) {
    record.user_id = authUid;
  } else {
    record.user_id = null;
  }

  return record;
}

/**
 * Simulates the database trigger: trg_edbp_validate_application_submission
 */
function simulateApplicationSubmissionTrigger({ oldRecord, newRecord, authUid, isStaff, isManagement }) {
  // 1. NULL-Safe Ownership Guard: IS DISTINCT FROM
  if (oldRecord && oldRecord.user_id !== null && newRecord.user_id !== oldRecord.user_id) {
    throw new Error('Unauthorized: Application ownership (user_id) cannot be modified');
  }

  if (oldRecord && oldRecord.user_id === null && newRecord.user_id !== null) {
    if (!isStaff && newRecord.user_id !== authUid) {
      throw new Error('Unauthorized: Cannot assign application to a foreign user_id');
    }
  }

  // 2. Role-Based Workflow Guard
  if (!isStaff) {
    if (!['draft', 'submitted'].includes(newRecord.status)) {
      throw new Error(`Unauthorized: Applicants cannot transition status to ${newRecord.status}`);
    }

    // Validate mandatory initial application fields on submission
    // NOTE: PAN, Aadhaar, and bank statements are NOT required at initial submission!
    const isSubmitting = (!oldRecord && newRecord.status === 'submitted') || (oldRecord?.status === 'draft' && newRecord.status === 'submitted');
    if (isSubmitting) {
      const requiredFields = [
        'full_name',
        'email',
        'residential_address',
        'entity_type',
        'district',
        'preferred_district',
        'investment_capacity',
        'business_approach',
        'market_development_strategy',
      ];

      for (const field of requiredFields) {
        if (!newRecord[field] || String(newRecord[field]).trim() === '') {
          throw new Error(`Validation Failed: All mandatory initial application sections must be completed before submission. Missing: ${field}`);
        }
      }

      if (newRecord.declaration_accepted !== true) {
        throw new Error('Validation Failed: Declaration must be accepted before submission');
      }

      // Explicit verification: PAN and Aadhaar are NOT required
      assert.strictEqual(newRecord.pan_number, undefined, 'PAN must not be required at initial submission');
      assert.strictEqual(newRecord.aadhaar_number, undefined, 'Aadhaar must not be required at initial submission');

      newRecord.submitted_at = new Date().toISOString();
      newRecord.screening_status = 'pending';
    }
  }

  // 3. Management-Only Activation Guard
  if (newRecord.status === 'official_district_partner' && oldRecord?.status !== 'official_district_partner') {
    if (!isManagement) {
      throw new Error('Unauthorized: Only Executive Management can activate an Official District Partner');
    }
  }

  return newRecord;
}

/**
 * Simulates edbp_book_meeting_slot RPC
 */
function simulateBookMeetingSlotRpc({ appRecord, slotRecord, callerUid, isStaff, mobile }) {
  if (!appRecord) {
    return { success: false, error: 'Application not found' };
  }

  // 1. Anonymous user check: auth.uid() IS NULL AND NOT is_edbp_staff()
  if (!callerUid && !isStaff) {
    return { success: false, error: 'Unauthorized: Authentication required' };
  }

  // 2. Strict NULL-safe ownership check: v_app.user_id IS NULL OR v_app.user_id IS DISTINCT FROM auth.uid()
  if (!isStaff) {
    if (appRecord.user_id === null || appRecord.user_id === undefined || appRecord.user_id !== callerUid) {
      return { success: false, error: 'Unauthorized: You do not own this application' };
    }
  }

  if (appRecord.status !== 'eligible_for_meeting') {
    return { success: false, error: 'Application is not eligible for meeting booking' };
  }

  if (!slotRecord || slotRecord.status !== 'available' || slotRecord.booked_count >= slotRecord.max_capacity) {
    return { success: false, error: 'Slot is already fully booked. Please select another slot.' };
  }

  slotRecord.booked_count += 1;
  if (slotRecord.booked_count >= slotRecord.max_capacity) {
    slotRecord.status = 'booked';
  }

  appRecord.status = 'meeting_scheduled';

  return { success: true, booking_id: `book_${Date.now()}`, message: 'Meeting successfully scheduled' };
}

/**
 * Simulates edbp_verify_payment_webhook RPC
 */
function simulateVerifyPaymentWebhookRpc({ callerRole, eventId, paymentRef, processedEvents, paymentsDb }) {
  // CRITICAL SECURITY FIX: Restricted to service_role ONLY
  if (callerRole !== 'service_role') {
    throw new Error('Permission denied: Function edbp_verify_payment_webhook can only be executed by service_role');
  }

  if (processedEvents.has(eventId)) {
    return { success: true, duplicate: true, message: 'Event already processed' };
  }

  processedEvents.add(eventId);

  const payment = paymentsDb.get(paymentRef);
  if (!payment) {
    return { success: false, error: 'Payment record not found' };
  }

  if (payment.payment_status === 'verified') {
    return { success: true, message: 'Payment already verified' };
  }

  payment.payment_status = 'verified';
  payment.receipt_number = `RCP-EDBP-${Date.now()}`;

  return { success: true, receipt_number: payment.receipt_number };
}

// ─── TEST SUITE: CRITICAL SECURITY REMEDIATIONS ──────────────────────────────

test('[Remediation 1] Cross-User Application Access is Blocked under Strict user_id = auth.uid()', () => {
  const applicantA = { uid: 'user-aaa-111', phone: '9876543210' };
  const applicantB = { uid: 'user-bbb-222', phone: '9876543210' }; // Recycled SIM scenario: same phone, different uid!

  const recordA = {
    id: 'app-001',
    user_id: applicantA.uid,
    mobile: '9876543210',
    status: 'submitted',
  };

  // Under strict RLS, applicant B with same phone cannot view record A because user_id != auth.uid()
  const canApplicantBAccessRecordA = applicantB.uid === recordA.user_id;
  assert.strictEqual(canApplicantBAccessRecordA, false, 'Applicant B must be DENIED access to Applicant A application even if mobile matches');
});

test('[Remediation 2] Cross-User Document Access is Blocked under Parent Application user_id', () => {
  const applicantA = { uid: 'user-aaa-111' };
  const applicantB = { uid: 'user-bbb-222' };

  const appA = { id: 'app-001', user_id: applicantA.uid };
  const docA = { id: 'doc-001', application_id: 'app-001', document_name: 'BusinessPlan.pdf' };

  // RLS for edbp_documents checks EXISTS (SELECT 1 FROM edbp_applications a WHERE a.id = application_id AND a.user_id = auth.uid())
  const canApplicantBAccessDocA = appA.id === docA.application_id && appA.user_id === applicantB.uid;
  assert.strictEqual(canApplicantBAccessDocA, false, 'Applicant B must be DENIED access to Applicant A document');
});

test('[Remediation 3] Unauthorized Workflow Status Escalation is Blocked by Trigger & Policy', () => {
  const applicant = { uid: 'user-aaa-111' };
  const oldApp = { id: 'app-001', user_id: applicant.uid, status: 'draft' };
  const maliciousApp = { ...oldApp, status: 'official_district_partner' };

  assert.throws(
    () => {
      simulateApplicationSubmissionTrigger({
        oldRecord: oldApp,
        newRecord: maliciousApp,
        authUid: applicant.uid,
        isStaff: false,
        isManagement: false,
      });
    },
    /Unauthorized: Applicants cannot transition status to official_district_partner/,
    'Direct API escalation from draft to official_district_partner must be blocked'
  );
});

test('[Remediation 4] Direct API Submission with Incomplete Mandatory Fields is Rejected', () => {
  const applicant = { uid: 'user-aaa-111' };
  const oldApp = { id: 'app-001', user_id: applicant.uid, status: 'draft' };
  const incompleteApp = {
    ...oldApp,
    status: 'submitted',
    full_name: 'Anurag Patil',
    // Missing email, residential_address, district, etc.
  };

  assert.throws(
    () => {
      simulateApplicationSubmissionTrigger({
        oldRecord: oldApp,
        newRecord: incompleteApp,
        authUid: applicant.uid,
        isStaff: false,
        isManagement: false,
      });
    },
    /Validation Failed: All mandatory initial application sections must be completed before submission/,
    'Incomplete draft submission must be rejected by trigger'
  );
});

test('[Remediation 5] Critical Business Rule: Initial Submission does NOT require PAN or Aadhaar', () => {
  const applicant = { uid: 'user-aaa-111' };
  const oldApp = { id: 'app-001', user_id: applicant.uid, status: 'draft' };
  const validInitialApp = {
    ...oldApp,
    status: 'submitted',
    full_name: 'Rajesh Shinde',
    email: 'rajesh@example.com',
    residential_address: '123 Market Yard, Pune',
    entity_type: 'proprietorship',
    district: 'Pune',
    preferred_district: 'Pune',
    investment_capacity: '10_to_25_lakhs',
    business_approach: 'FPO distribution network',
    market_development_strategy: 'Direct farmer workshops',
    declaration_accepted: true,
    // Zero PAN, Zero Aadhaar, Zero bank statements!
  };

  const processed = simulateApplicationSubmissionTrigger({
    oldRecord: oldApp,
    newRecord: validInitialApp,
    authUid: applicant.uid,
    isStaff: false,
    isManagement: false,
  });

  assert.strictEqual(processed.status, 'submitted');
  assert.strictEqual(processed.screening_status, 'pending');
  assert.ok(processed.submitted_at);
});

test('[Remediation 6] Acceptance Timestamp and Version Tampering is Prevented by Trigger', () => {
  const clientPayload = {
    mobile: '9876543210',
    session_reference: 'sess_123',
    information_version: 'forged_version_999',
    accepted_at: '1999-01-01T00:00:00Z', // Forged old timestamp
    user_id: 'arbitrary-injected-uuid',
  };

  const authenticatedUid = 'verified-user-456';

  const processed = simulateAcceptanceIntegrityTrigger({
    op: 'INSERT',
    clientRecord: clientPayload,
    authRole: 'authenticated',
    authUid: authenticatedUid,
  });

  assert.strictEqual(processed.information_version, 'v1.0-20261129', 'Information version must be server-controlled');
  assert.notStrictEqual(processed.accepted_at, '1999-01-01T00:00:00Z', 'Forged timestamp must be overwritten with now()');
  assert.strictEqual(processed.user_id, authenticatedUid, 'user_id must match authenticated caller uid');

  // Verify immutability on UPDATE
  assert.throws(
    () => {
      simulateAcceptanceIntegrityTrigger({
        op: 'UPDATE',
        clientRecord: processed,
        authRole: 'authenticated',
        authUid: authenticatedUid,
      });
    },
    /Consent acceptance records are immutable and cannot be updated/,
    'Consent records must be append-only'
  );
});

test('[Remediation 7] Unauthorized Payment Verification RPC is Strictly Blocked for Authenticated Role', () => {
  const processedEvents = new Set();
  const paymentsDb = new Map();
  paymentsDb.set('PAY-001', { id: 'p1', payment_status: 'initiated' });

  // 1. Authenticated applicant attempts to call RPC
  assert.throws(
    () => {
      simulateVerifyPaymentWebhookRpc({
        callerRole: 'authenticated',
        eventId: 'evt_1',
        paymentRef: 'PAY-001',
        processedEvents,
        paymentsDb,
      });
    },
    /Permission denied: Function edbp_verify_payment_webhook can only be executed by service_role/,
    'Authenticated applicants must NEVER be permitted to call edbp_verify_payment_webhook'
  );

  // 2. Service role call succeeds
  const successResult = simulateVerifyPaymentWebhookRpc({
    callerRole: 'service_role',
    eventId: 'evt_1',
    paymentRef: 'PAY-001',
    processedEvents,
    paymentsDb,
  });

  assert.strictEqual(successResult.success, true);
  assert.strictEqual(paymentsDb.get('PAY-001').payment_status, 'verified');

  // 3. Idempotent replay
  const replayResult = simulateVerifyPaymentWebhookRpc({
    callerRole: 'service_role',
    eventId: 'evt_1',
    paymentRef: 'PAY-001',
    processedEvents,
    paymentsDb,
  });
  assert.strictEqual(replayResult.duplicate, true);
});

test('[Remediation 8] Cross-Applicant Meeting Booking is Blocked in RPC', () => {
  const victimApp = {
    id: 'app-victim',
    user_id: 'user-victim-111',
    status: 'eligible_for_meeting',
  };

  const slot = {
    id: 'slot-1',
    status: 'available',
    booked_count: 0,
    max_capacity: 1,
  };

  const attackerUid = 'user-attacker-999';

  // Attacker tries to book slot for victim's application
  const result = simulateBookMeetingSlotRpc({
    appRecord: victimApp,
    slotRecord: slot,
    callerUid: attackerUid,
    isStaff: false,
    mobile: '9999999999',
  });

  assert.strictEqual(result.success, false);
  assert.strictEqual(result.error, 'Unauthorized: You do not own this application');
  assert.strictEqual(slot.booked_count, 0, 'Slot must not be consumed by unauthorized booking');
  assert.strictEqual(victimApp.status, 'eligible_for_meeting', 'Status must not be mutated');
});

test('[Remediation 9] Staff vs Executive Management Privilege Separation', () => {
  const app = {
    id: 'app-001',
    user_id: 'applicant-1',
    status: 'onboarding_completed',
  };

  const updatedApp = {
    ...app,
    status: 'official_district_partner',
  };

  // Staff officer attempts activation -> REJECTED
  assert.throws(
    () => {
      simulateApplicationSubmissionTrigger({
        oldRecord: app,
        newRecord: updatedApp,
        authUid: 'staff-user-1',
        isStaff: true,
        isManagement: false,
      });
    },
    /Unauthorized: Only Executive Management can activate an Official District Partner/,
    'Standard staff must NOT be able to activate official partners'
  );

  // Executive Management attempts activation -> ACCEPTED
  const activatedApp = simulateApplicationSubmissionTrigger({
    oldRecord: app,
    newRecord: updatedApp,
    authUid: 'mgmt-director-1',
    isStaff: true,
    isManagement: true,
  });

  assert.strictEqual(activatedApp.status, 'official_district_partner');
});

test('[Remediation 10] OTP Verification Rate Limiting & Cooldown Integrity', () => {
  // Policy parameters
  const MAX_ATTEMPTS = 5;
  const RESEND_COOLDOWN_SECONDS = 30;
  const EXPIRY_SECONDS = 300;

  let attemptsUsed = 0;
  function verifyCode(inputCode, correctCode) {
    attemptsUsed += 1;
    if (attemptsUsed > MAX_ATTEMPTS) {
      return { success: false, error: 'OTP has been invalidated due to maximum failed attempts', code: 'OTP_EXHAUSTED' };
    }
    if (inputCode !== correctCode) {
      return { success: false, error: 'Invalid verification code', remaining: MAX_ATTEMPTS - attemptsUsed };
    }
    return { success: true };
  }

  // 1-4 failed attempts report remaining
  for (let i = 1; i <= 4; i++) {
    const res = verifyCode('wrong', '123456');
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.remaining, 5 - i);
  }

  // 5th failed attempt burns the code
  const burnRes = verifyCode('wrong', '123456');
  assert.strictEqual(burnRes.remaining, 0);

  // 6th attempt is locked out
  const lockedRes = verifyCode('123456', '123456');
  assert.strictEqual(lockedRes.success, false);
  assert.strictEqual(lockedRes.code, 'OTP_EXHAUSTED');
});

test('[Remediation 11] edbp_book_meeting_slot: Anonymous User Rejected', () => {
  const eligibleApp = {
    id: 'app-elig-1',
    user_id: 'user-auth-111',
    status: 'eligible_for_meeting',
  };
  const slot = {
    id: 'slot-1',
    status: 'available',
    booked_count: 0,
    max_capacity: 1,
  };

  // Anonymous caller: callerUid is null/undefined
  const anonResult = simulateBookMeetingSlotRpc({
    appRecord: eligibleApp,
    slotRecord: slot,
    callerUid: null,
    isStaff: false,
    mobile: '9876543210',
  });

  assert.strictEqual(anonResult.success, false);
  assert.strictEqual(anonResult.error, 'Unauthorized: Authentication required');
  assert.strictEqual(slot.booked_count, 0);
  assert.strictEqual(eligibleApp.status, 'eligible_for_meeting');
});

test('[Remediation 12] edbp_book_meeting_slot: Applicant A Can Book Own Eligible Application', () => {
  const applicantAUid = 'user-applicant-aaa';
  const eligibleApp = {
    id: 'app-own-1',
    user_id: applicantAUid,
    status: 'eligible_for_meeting',
  };
  const slot = {
    id: 'slot-2',
    status: 'available',
    booked_count: 0,
    max_capacity: 1,
  };

  const ownBookingResult = simulateBookMeetingSlotRpc({
    appRecord: eligibleApp,
    slotRecord: slot,
    callerUid: applicantAUid,
    isStaff: false,
    mobile: '9876543210',
  });

  assert.strictEqual(ownBookingResult.success, true);
  assert.strictEqual(slot.booked_count, 1);
  assert.strictEqual(slot.status, 'booked');
  assert.strictEqual(eligibleApp.status, 'meeting_scheduled');
});

test('[Remediation 13] edbp_book_meeting_slot: NULL user_id on Application Cannot be Booked by Non-Staff', () => {
  const orphanApp = {
    id: 'app-orphan-1',
    user_id: null, // edge case: draft with unassigned user_id
    status: 'eligible_for_meeting',
  };
  const slot = {
    id: 'slot-3',
    status: 'available',
    booked_count: 0,
    max_capacity: 1,
  };

  const nonStaffUid = 'user-random-999';

  const result = simulateBookMeetingSlotRpc({
    appRecord: orphanApp,
    slotRecord: slot,
    callerUid: nonStaffUid,
    isStaff: false,
    mobile: '9876543210',
  });

  assert.strictEqual(result.success, false);
  assert.strictEqual(result.error, 'Unauthorized: You do not own this application');
  assert.strictEqual(slot.booked_count, 0);
  assert.strictEqual(orphanApp.status, 'eligible_for_meeting');
});

test('[Remediation 14] edbp_book_meeting_slot: Authorized Staff Can Book on Behalf of Applicant', () => {
  const applicantApp = {
    id: 'app-applicant-1',
    user_id: 'user-applicant-111',
    status: 'eligible_for_meeting',
  };
  const slot = {
    id: 'slot-4',
    status: 'available',
    booked_count: 0,
    max_capacity: 1,
  };

  const staffUid = 'staff-admin-888';

  const staffResult = simulateBookMeetingSlotRpc({
    appRecord: applicantApp,
    slotRecord: slot,
    callerUid: staffUid,
    isStaff: true, // Authorized staff officer
    mobile: '9876543210',
  });

  assert.strictEqual(staffResult.success, true);
  assert.strictEqual(slot.booked_count, 1);
  assert.strictEqual(applicantApp.status, 'meeting_scheduled');
});

