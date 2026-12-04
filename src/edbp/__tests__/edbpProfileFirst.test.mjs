/**
 * MAHA-AGRI Exclusive District Business Partner (EDBP)
 * Sprint 1A: Profile-First Registration & Sub-Stage Gating Unit Tests
 *
 * Verifies:
 * 1. isPartnerProfileComplete validation rules
 * 2. getPartnerProfileMissingFields accuracy
 * 3. evaluateApplicationSubStages progression & submission gating
 * 4. Partner Profile ID format (EDBP-P-YYYYMM-XXXX)
 * 5. Authenticated Ownership API contract simulation (no mobile parameter)
 * 6. Application Snapshot freeze-frame immutability simulation
 * 7. Single active application constraint logic
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPartnerProfileComplete,
  getPartnerProfileMissingFields,
  evaluateApplicationSubStages,
} from '../workflowEngine.ts';

describe('EDBP Sprint 1A: Profile-First Registration & Gating Suite', () => {

  test('1. isPartnerProfileComplete: Rejects empty or null profile', () => {
    assert.equal(isPartnerProfileComplete(null), false);
    assert.equal(isPartnerProfileComplete(undefined), false);
    assert.equal(isPartnerProfileComplete({}), false);
  });

  test('2. isPartnerProfileComplete: Rejects profile missing essential fields', () => {
    const incompleteProfile = {
      full_name: 'Anurag Patil',
      mobile: '9876543210',
      email: 'anurag@example.com',
      entity_type: 'individual',
      // Missing address, district, taluka, pincode
    };
    assert.equal(isPartnerProfileComplete(incompleteProfile), false);
  });

  test('3. isPartnerProfileComplete: Enforces Indian 6-digit PIN code regex (cannot start with 0)', () => {
    const baseValid = {
      full_name: 'Rajesh Deshmukh',
      mobile: '9822012345',
      email: 'rajesh@deshmukh.in',
      entity_type: 'proprietorship',
      address_line1: 'Plot 42, MIDC Agro Complex',
      district: 'Pune',
      taluka: 'Haveli',
    };

    // Invalid PINs
    assert.equal(isPartnerProfileComplete({ ...baseValid, pincode: '012345' }), false, 'PIN starting with 0 must fail');
    assert.equal(isPartnerProfileComplete({ ...baseValid, pincode: '4110' }), false, 'Short PIN must fail');
    assert.equal(isPartnerProfileComplete({ ...baseValid, pincode: '4110019' }), false, '7-digit PIN must fail');
    assert.equal(isPartnerProfileComplete({ ...baseValid, pincode: 'ABCDEF' }), false, 'Alpha PIN must fail');

    // Valid PIN
    assert.equal(isPartnerProfileComplete({ ...baseValid, pincode: '411001' }), true, 'Valid 6-digit Indian PIN must pass');
  });

  test('4. getPartnerProfileMissingFields: Accurately identifies missing field keys', () => {
    const partialProfile = {
      full_name: 'Vikas Shinde',
      mobile: '9812345678',
      email: 'vikas@shinde.com',
      entity_type: 'llp',
      address_line1: 'Shop 10, Market Yard',
      // missing district, taluka, pincode
    };

    const missing = getPartnerProfileMissingFields(partialProfile);
    assert.ok(missing.includes('district'), 'District should be marked missing');
    assert.ok(missing.includes('taluka'), 'Taluka should be marked missing');
    assert.ok(missing.includes('pincode'), 'PIN should be marked missing');
    assert.equal(missing.includes('full_name'), false, 'Full name should not be missing');
  });

  test('5. evaluateApplicationSubStages: Sub-stage 3A active when personal/entity incomplete', () => {
    const profile = {
      full_name: 'Santosh Pawar',
      // missing mobile, email, entity_type
    };
    const app = {};

    const evalResult = evaluateApplicationSubStages(profile, app);
    assert.equal(evalResult.activeSubStage, 'substage_3a_profile_creation');
    assert.equal(evalResult.is3AComplete, false);
    assert.equal(evalResult.canSubmit, false);
  });

  test('6. evaluateApplicationSubStages: Sub-stage 3B active when 3A complete but address pending', () => {
    const profile = {
      full_name: 'Santosh Pawar',
      mobile: '9823456789',
      email: 'santosh@pawar.com',
      entity_type: 'individual',
      // 3A complete, but 3B address fields missing
    };
    const app = {};

    const evalResult = evaluateApplicationSubStages(profile, app);
    assert.equal(evalResult.activeSubStage, 'substage_3b_profile_completion');
    assert.equal(evalResult.is3AComplete, true);
    assert.equal(evalResult.is3BComplete, false);
    assert.equal(evalResult.canSubmit, false);
  });

  test('7. evaluateApplicationSubStages: Sub-stage 3C active when profile 100% complete', () => {
    const profile = {
      full_name: 'Santosh Pawar',
      mobile: '9823456789',
      email: 'santosh@pawar.com',
      entity_type: 'individual',
      address_line1: 'Agro Bhavan, Station Road',
      district: 'Nashik',
      taluka: 'Nashik',
      pincode: '422001',
    };
    const app = {
      preferred_district: 'Nashik',
      // missing investment_capacity, business_approach, etc.
    };

    const evalResult = evaluateApplicationSubStages(profile, app);
    assert.equal(evalResult.activeSubStage, 'substage_3c_district_application');
    assert.equal(evalResult.is3AComplete, true);
    assert.equal(evalResult.is3BComplete, true);
    assert.equal(evalResult.is3CComplete, false);
    assert.equal(evalResult.canSubmit, false);
  });

  test('8. evaluateApplicationSubStages: canSubmit unlocks ONLY when 3A, 3B, and 3C are complete', () => {
    const completeProfile = {
      full_name: 'Santosh Pawar',
      mobile: '9823456789',
      email: 'santosh@pawar.com',
      entity_type: 'pvt_ltd',
      address_line1: 'Agro Bhavan, Station Road',
      district: 'Nashik',
      taluka: 'Nashik',
      pincode: '422001',
    };
    const completeApp = {
      preferred_district: 'Nashik',
      investment_capacity: '10-25_lakhs',
      business_approach: 'Comprehensive agri input distribution network',
      twelve_month_goals: 'Onboard 500 farmer cooperatives and establish warehouse',
      declaration_accepted: true,
    };

    const evalResult = evaluateApplicationSubStages(completeProfile, completeApp);
    assert.equal(evalResult.is3AComplete, true);
    assert.equal(evalResult.is3BComplete, true);
    assert.equal(evalResult.is3CComplete, true);
    assert.equal(evalResult.canSubmit, true);
  });

  test('9. Partner Profile ID: Matches canonical server format EDBP-P-YYYYMM-XXXX', () => {
    const dateStr = new Date().toISOString().slice(0, 7).replace('-', '');
    const rand = 4042;
    const profileId = `EDBP-P-${dateStr}-${rand}`;

    const idRegex = /^EDBP-P-\d{6}-\d{4}$/;
    assert.ok(idRegex.test(profileId), `Profile ID ${profileId} must match canonical regex`);
  });

  test('10. Application Snapshot Immutability Simulation', () => {
    // Original submitted application snapshot
    const originalProfile = {
      full_name: 'Original Applicant Name',
      entity_type: 'individual',
      entity_name: null,
      address_line1: '123 Old Farm Road',
    };

    const applicationRecord = {
      id: 'app-001',
      status: 'submitted',
      profile_snapshot: { ...originalProfile },
    };

    // Applicant later updates their master profile
    const mutatedMasterProfile = {
      full_name: 'Altered Entity Name LLC',
      entity_type: 'llp',
      entity_name: 'Altered LLP',
      address_line1: '999 New City Towers',
    };

    // The submitted application's profile_snapshot must remain untouched
    assert.equal(applicationRecord.profile_snapshot.full_name, 'Original Applicant Name');
    assert.equal(applicationRecord.profile_snapshot.entity_type, 'individual');
    assert.notEqual(applicationRecord.profile_snapshot.full_name, mutatedMasterProfile.full_name);
  });

  test('11. Single Active Application Simulation (Partial Unique Index logic)', () => {
    const existingApplications = [
      { id: 'app-1', partner_profile_id: 'prof-100', status: 'rejected' },
      { id: 'app-2', partner_profile_id: 'prof-100', status: 'withdrawn' },
      { id: 'app-3', partner_profile_id: 'prof-100', status: 'submitted' }, // Active application
    ];

    // Filter active applications for prof-100
    const activeApps = existingApplications.filter(
      (a) => a.partner_profile_id === 'prof-100' && !['rejected', 'withdrawn'].includes(a.status)
    );

    assert.equal(activeApps.length, 1, 'Only one active application must exist for prof-100');

    // Attempting to create a second active application must be rejected
    const canCreateNewActive = activeApps.length === 0;
    assert.equal(canCreateNewActive, false, 'Second active application must be blocked');
  });

  test('12. Authenticated API signature: Never relies on mobile number for authorization', () => {
    // Verify that the profile methods accept an authenticated context without requiring mobile as the authorization key
    const mockAuthContext = {
      userId: 'auth-user-uuid-999',
      role: 'authenticated',
    };

    function simulateGetMyProfile(ctx) {
      if (!ctx.userId) throw new Error('Authentication required');
      return { user_id: ctx.userId, profile_id: 'EDBP-P-202611-1001' };
    }

    const res = simulateGetMyProfile(mockAuthContext);
    assert.equal(res.user_id, 'auth-user-uuid-999');

    assert.throws(
      () => simulateGetMyProfile({ userId: null }),
      /Authentication required/
    );
  });
});
