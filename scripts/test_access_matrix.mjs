#!/usr/bin/env node

/**
 * ============================================================================
 * MAHA-AGRI: Access Control Test Matrix Runner
 * Script: test_access_matrix.mjs
 * Target: MAHA-AGRI-STAGING only (vlpschmvotaunsxcunnn)
 * Description:
 *   Validates RLS behavior across 5 personas:
 *   1. Anonymous (anon)
 *   2. Authenticated Candidate (member)
 *   3. Staff (staff)
 *   4. Admin (admin)
 *   5. Super Admin (super_admin)
 * Safety:
 *   Runs inside a rolling test transaction rolled back at the end. Zero test artifacts left.
 * ============================================================================
 */

import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, maskConnectionString } from './deploy_batch1.mjs';

const { Client } = pg;
const dbUrl = loadDatabaseUrl();

const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error(`🚨 [TEST BLOCKED]: ${validation.error}`);
  process.exit(1);
}

console.log('====================================================================');
console.log('MAHA-AGRI: 5-Persona Access Control Test Matrix');
console.log(`Target: ${maskConnectionString(dbUrl)}`);
console.log('====================================================================\n');

let passedCount = 0;
let failedCount = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passedCount++;
  } else {
    console.error(`  ❌ FAIL: ${testName}`);
    failedCount++;
  }
}

async function runAccessMatrix() {
  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false }
  });

  await client.connect();

  try {
    await client.query('BEGIN'); // Isolated test transaction

    // 1. Setup mock role users in auth.users and public.profiles
    const { rows: roles } = await client.query('SELECT id, key FROM public.rbac_roles;');
    const roleMap = Object.fromEntries(roles.map(r => [r.key, r.id]));

    const candidateUid = '11111111-1111-1111-1111-111111111111';
    const staffUid     = '22222222-2222-2222-2222-222222222222';
    const adminUid     = '33333333-3333-3333-3333-333333333333';
    const superAdminUid= '44444444-4444-4444-4444-444444444444';

    // Insert mock users into auth.users (mock accounts for test)
    await client.query(`
      INSERT INTO auth.users (id, email, aud, role) VALUES
        ($1, 'candidate@test.local', 'authenticated', 'authenticated'),
        ($2, 'staff@test.local',     'authenticated', 'authenticated'),
        ($3, 'admin@test.local',     'authenticated', 'authenticated'),
        ($4, 'superadmin@test.local','authenticated', 'authenticated')
      ON CONFLICT (id) DO NOTHING;
    `, [candidateUid, staffUid, adminUid, superAdminUid]);

    // Insert corresponding profiles with distinct roles
    await client.query(`
      INSERT INTO public.profiles (id, email, full_name, role_id, is_active) VALUES
        ($1, 'candidate@test.local', 'Test Candidate',   $5, true),
        ($2, 'staff@test.local',     'Test Staff',       $6, true),
        ($3, 'admin@test.local',     'Test Admin',       $7, true),
        ($4, 'superadmin@test.local','Test Super Admin', $8, true)
      ON CONFLICT (id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [
      candidateUid, staffUid, adminUid, superAdminUid,
      roleMap['member'], roleMap['staff'], roleMap['admin'], roleMap['super_admin']
    ]);

    // Insert test job posting and slots
    const jobRes = await client.query(`
      INSERT INTO public.rms_job_postings (title, slug, department, status)
      VALUES ('Security Verification Post', 'sec-verif-post-' || gen_random_uuid(), 'Agriculture', 'published')
      RETURNING id;
    `);
    const jobId = jobRes.rows[0].id;

    const slotAvailRes = await client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, booked_count, status)
      VALUES ($1, CURRENT_DATE + 5, '10:00:00', 10, 0, 'open')
      RETURNING id;
    `, [jobId]);
    const slotAvailId = slotAvailRes.rows[0].id;

    const slotFullRes = await client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, booked_count, status)
      VALUES ($1, CURRENT_DATE + 5, '14:00:00', 10, 10, 'full')
      RETURNING id;
    `, [jobId]);
    const slotFullId = slotFullRes.rows[0].id;

    // Helper to switch session persona
    async function setPersona(roleName, uid) {
      if (roleName === 'anon') {
        await client.query(`SET LOCAL ROLE anon;`);
        await client.query(`SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);`);
        await client.query(`SELECT set_config('request.jwt.claim.sub', '', true);`);
      } else {
        await client.query(`SET LOCAL ROLE authenticated;`);
        await client.query(`SELECT set_config('request.jwt.claims', $1, true);`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
        await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true);`, [uid]);
      }
    }

    // Helper to run query inside savepoint
    async function execInSavepoint(fn) {
      await client.query('SAVEPOINT sp');
      try {
        const res = await fn();
        await client.query('RELEASE SAVEPOINT sp');
        return { success: true, res };
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT sp');
        return { success: false, err };
      }
    }

    // ── Persona 1: Anonymous (anon) ───────────────────────────────────────────
    console.log('Persona 1: Anonymous Visitor (role: anon, auth.uid() = null)');
    await setPersona('anon', null);

    const anonRes = await execInSavepoint(() => client.query(`SELECT id FROM public.rms_interview_slots;`));
    const anonRows = anonRes.success ? anonRes.res.rows : [];
    assert(anonRows.length === 0, 'Anonymous SELECT denied / returns 0 rows on interview slots');

    // ── Persona 2: Candidate (member) ─────────────────────────────────────────
    console.log('\nPersona 2: Authenticated Candidate (role: authenticated, role_id: member)');
    await setPersona('authenticated', candidateUid);

    // Candidate SELECT: Should see available slots, NOT full slots
    const candSelect = await execInSavepoint(() => client.query(`SELECT id, status FROM public.rms_interview_slots;`));
    const seenIds = candSelect.success ? candSelect.res.rows.map(r => r.id) : [];
    assert(seenIds.includes(slotAvailId), 'Candidate can view available interview slot');
    assert(!seenIds.includes(slotFullId), 'Candidate CANNOT view full / non-available slot');

    // Candidate direct INSERT: Must be BLOCKED
    const candInsert = await execInSavepoint(() => client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
      VALUES ('${jobId}', CURRENT_DATE + 10, '09:00:00', 5, 'open');
    `));
    assert(!candInsert.success, 'Candidate direct INSERT on rms_interview_slots is BLOCKED by RLS');

    // Candidate direct UPDATE: Must be BLOCKED
    const candUpdate = await execInSavepoint(() => client.query(`
      UPDATE public.rms_interview_slots SET capacity = 99 WHERE id = '${slotAvailId}';
    `));
    const candUpdateBlocked = !candUpdate.success || candUpdate.res.rowCount === 0;
    assert(candUpdateBlocked, 'Candidate direct UPDATE on rms_interview_slots is BLOCKED by RLS');

    // Candidate direct DELETE: Must be BLOCKED
    const candDelete = await execInSavepoint(() => client.query(`
      DELETE FROM public.rms_interview_slots WHERE id = '${slotAvailId}';
    `));
    const candDeleteBlocked = !candDelete.success || candDelete.res.rowCount === 0;
    assert(candDeleteBlocked, 'Candidate direct DELETE on rms_interview_slots is BLOCKED by RLS');

    // ── Persona 3: Staff (staff) ──────────────────────────────────────────────
    console.log('\nPersona 3: Internal Staff (role: authenticated, role_id: staff)');
    await setPersona('authenticated', staffUid);

    // Staff SELECT: Should see all slots (operational visibility)
    const staffSelect = await execInSavepoint(() => client.query(`SELECT id FROM public.rms_interview_slots;`));
    const staffSeenIds = staffSelect.success ? staffSelect.res.rows.map(r => r.id) : [];
    assert(staffSeenIds.includes(slotAvailId) && staffSeenIds.includes(slotFullId), 'Staff can view ALL slots including full/closed');

    // Staff direct INSERT: Must be BLOCKED (Staff has no write permission)
    const staffInsert = await execInSavepoint(() => client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
      VALUES ('${jobId}', CURRENT_DATE + 10, '09:00:00', 5, 'open');
    `));
    assert(!staffInsert.success, 'Staff direct INSERT on rms_interview_slots is BLOCKED (no write permission)');

    // Staff direct UPDATE: Must be BLOCKED
    const staffUpdate = await execInSavepoint(() => client.query(`
      UPDATE public.rms_interview_slots SET capacity = 99 WHERE id = '${slotAvailId}';
    `));
    const staffUpdateBlocked = !staffUpdate.success || staffUpdate.res.rowCount === 0;
    assert(staffUpdateBlocked, 'Staff direct UPDATE on rms_interview_slots is BLOCKED');

    // ── Persona 4: Administrator (admin) ──────────────────────────────────────
    console.log('\nPersona 4: Administrator (role: authenticated, role_id: admin)');
    await setPersona('authenticated', adminUid);

    // Admin direct INSERT: Must be ALLOWED
    let adminSlotId = null;
    const adminInsert = await execInSavepoint(() => client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
      VALUES ('${jobId}', CURRENT_DATE + 12, '11:00:00', 15, 'open')
      RETURNING id;
    `));
    if (adminInsert.success) adminSlotId = adminInsert.res.rows[0].id;
    assert(adminInsert.success, 'Admin direct INSERT on rms_interview_slots is ALLOWED');

    // Admin direct UPDATE: Must be ALLOWED
    const adminUpdate = await execInSavepoint(() => client.query(`
      UPDATE public.rms_interview_slots SET capacity = 20 WHERE id = '${adminSlotId}';
    `));
    assert(adminUpdate.success && adminUpdate.res.rowCount > 0, 'Admin direct UPDATE on rms_interview_slots is ALLOWED');

    // Admin direct DELETE: Must be ALLOWED
    const adminDelete = await execInSavepoint(() => client.query(`
      DELETE FROM public.rms_interview_slots WHERE id = '${adminSlotId}';
    `));
    assert(adminDelete.success && adminDelete.res.rowCount > 0, 'Admin direct DELETE on rms_interview_slots is ALLOWED');

    // ── Persona 5: Super Administrator (super_admin) ──────────────────────────
    console.log('\nPersona 5: Super Administrator (role: authenticated, role_id: super_admin)');
    await setPersona('authenticated', superAdminUid);

    const superAdminInsert = await execInSavepoint(() => client.query(`
      INSERT INTO public.rms_interview_slots (job_posting_id, slot_date, slot_time, capacity, status)
      VALUES ('${jobId}', CURRENT_DATE + 15, '15:00:00', 25, 'open')
      RETURNING id;
    `));
    assert(superAdminInsert.success, 'Super Admin direct INSERT and management is ALLOWED');

    // ── 6. Atomic Booking RPC Validation ──────────────────────────────────────
    console.log('\nRPC Check: rms_book_interview_slot function existence & privileges');
    await client.query(`SET LOCAL ROLE postgres;`);
    const { rows: rpcRows } = await client.query(`
      SELECT proname, prosecdef, provolatile
      FROM pg_proc
      WHERE proname = 'rms_book_interview_slot';
    `);
    assert(rpcRows.length > 0, 'rms_book_interview_slot function exists in Staging');
    assert(rpcRows[0]?.prosecdef === true, 'rms_book_interview_slot is SECURITY DEFINER');

    const { rows: aliasRows } = await client.query(`
      SELECT proname, prosecdef, provolatile
      FROM pg_proc
      WHERE proname = 'rms_book_interview_slot_atomic';
    `);
    assert(aliasRows.length > 0, 'rms_book_interview_slot_atomic alias function exists in Staging');

    console.log('\n====================================================================');
    console.log(`Access Matrix Summary: Passed=${passedCount}, Failed=${failedCount}`);
    console.log('====================================================================\n');

  } finally {
    // Clean rollback of test transactions — zero residue on Staging
    await client.query('ROLLBACK');
    await client.end();
  }
}

runAccessMatrix().catch(console.error);
