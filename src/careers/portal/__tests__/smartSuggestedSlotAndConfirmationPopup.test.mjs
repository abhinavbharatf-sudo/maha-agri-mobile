import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

test('MAHA-AGRI RMS – Smart Suggested Slot & Confirmation Popup Suite', async (t) => {
  const step4Path = resolve(process.cwd(), 'project/src/careers/portal/steps/Step4Confirmation.tsx');
  const apiPath = resolve(process.cwd(), 'project/src/careers/lib/api.ts');

  assert.ok(existsSync(step4Path), 'Step4Confirmation.tsx must exist');
  assert.ok(existsSync(apiPath), 'api.ts must exist');

  const step4Source = readFileSync(step4Path, 'utf8');
  const apiSource = readFileSync(apiPath, 'utf8');

  // ── 1. Root Cause Resolution: bookApplicationToSlot resolves booking_id ───
  await t.test('1. bookApplicationToSlot in api.ts safely extracts booking_id from RPC response', () => {
    assert.match(
      apiSource,
      /const resolvedBookingId = rpcRes\.booking_id \|\| rpcRes\.booking\?\.id \|\| rpcRes\.id;/,
      'Must extract booking_id from rpcRes.booking_id to resolve authoritative booking ID'
    );
    assert.match(
      apiSource,
      /id: resolvedBookingId/,
      'bookingData must assign resolvedBookingId as id'
    );
  });

  // ── 2. Smart Suggested Slot: Subtle Pulse & Never Auto-Finalized ───────────
  await t.test('2. Suggested slot is computed dynamically and never marked as final selection silently', () => {
    assert.match(
      step4Source,
      /const suggestedSlot = useMemo\(\(\) => \{/,
      'Must dynamically calculate suggestedSlot from filteredSlots'
    );
    assert.match(
      step4Source,
      /isSuggested/,
      'Must determine isSuggested flag for slots'
    );
    assert.match(
      step4Source,
      /motion-safe:animate-pulse/,
      'Suggested slot card must use motion-safe:animate-pulse for subtle blinking/pulsing'
    );
    assert.match(
      step4Source,
      /motion-reduce:animate-none/,
      'Suggested slot must respect accessibility motion-reduce:animate-none'
    );
    assert.match(
      step4Source,
      /Suggested/,
      'Must display "Suggested" badge on the suggested slot'
    );

    // Verify there is NO automatic assignment of selectedSlotId on load
    assert.doesNotMatch(
      step4Source,
      /setSelectedSlotId\(filteredSlots\[0\]\.id\)/,
      'Must NOT silently auto-select the first slot as candidate final selection'
    );
  });

  // ── 3. Candidate-Driven Slot Selection & Confirmation Popup ────────────────
  await t.test('3. Candidate-driven slot selection opens dedicated confirmation popup with required fields and actions', () => {
    assert.match(
      step4Source,
      /pendingConfirmationSlot/,
      'Must manage pendingConfirmationSlot state'
    );
    assert.match(
      step4Source,
      /handleSlotClick/,
      'Must have handleSlotClick handler for candidate slot interaction'
    );
    assert.match(
      step4Source,
      /Confirm Interview Slot Selection/,
      'Confirmation popup must display title "Confirm Interview Slot Selection"'
    );
    assert.match(
      step4Source,
      /Confirm Selection/,
      'Confirmation popup must provide "Confirm Selection" action'
    );
    assert.match(
      step4Source,
      /Change Date \/ Time/,
      'Confirmation popup must provide "Change Date / Time" action'
    );
  });

  // ── 4. Concurrency & Race Condition Error Handling ─────────────────────────
  await t.test('4. Safe concurrency and race condition handling keeps candidate on picker with clear notice', () => {
    assert.match(
      step4Source,
      /SLOT_FULL/,
      'Must detect SLOT_FULL or capacity errors'
    );
    assert.match(
      step4Source,
      /This slot was just booked by another applicant/,
      'Must display actionable race condition message'
    );
    assert.match(
      step4Source,
      /handleOpenSlotPicker\(\)/,
      'Must refresh live slots on conflict without navigating away'
    );
  });

  // ── 5. Successful Navigation Flow ──────────────────────────────────────────
  await t.test('5. Successful booking navigates to dedicated confirmation page', () => {
    assert.match(
      step4Source,
      /navigate\(`\/careers\/interview\/confirmation\/\$\{data\.id\}`/,
      'Must redirect to /careers/interview/confirmation/:bookingId after backend confirmation'
    );
  });
});
