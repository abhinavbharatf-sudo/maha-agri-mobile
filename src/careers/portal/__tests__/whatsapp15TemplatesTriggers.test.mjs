import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WHATSAPP_TEMPLATE_SLUGS,
  buildTemplateVariables,
} from '../../../services/whatsappTemplates.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../../..');

function readRel(relPath) {
  return fs.readFileSync(path.resolve(PROJECT_ROOT, relPath), 'utf8');
}

describe('MAHA-AGRI RMS — 15 Meta-Approved WhatsApp Templates & Lifecycle Triggers Suite', () => {
  test('1. buildTemplateVariables produces exact positional counts & ordering for OTP, Welcome, and 01–15', () => {
    const sample = {
      otp: '482910',
      candidate_name: 'Ramesh Patil',
      application_number: 'ABF-APP-000123',
      job_title: 'Field Officer',
      department: 'AkashDoot Drones',
      submission_date: '2026-12-11T05:00:00Z',
      amount: 500,
      payment_deadline: '31 Dec 2026, 05:00 PM IST',
      payment_id: 'pay_Test12345',
      payment_date: '2026-12-11T06:00:00Z',
      transaction_ref: 'pay_Fail999',
      transaction_date: '2026-12-11T06:05:00Z',
      booking_deadline: '16 Dec 2026, 06:00 PM IST',
      interview_date: '18 Dec 2026',
      interview_time: '11:00 AM IST',
      meet_link: 'https://meet.google.com/abc-defg-hij',
      new_date: '20 Dec 2026',
      new_time: '03:00 PM IST',
    };

    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.OTP, sample), ['482910']);
    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.WELCOME_ROUTER_TYPE, sample), []);

    // 01: Name, AppID, Position, Dept, SubmissionDate (5)
    const v01 = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED, sample);
    assert.equal(v01.length, 5);
    assert.equal(v01[0], 'Ramesh Patil');
    assert.equal(v01[1], 'ABF-APP-000123');
    assert.equal(v01[2], 'Field Officer');
    assert.equal(v01[3], 'AkashDoot Drones');
    assert.match(v01[4], /11 Dec 2026/);

    // 02, 07, 15: Name, Position, AppID (3)
    for (const slug of [
      WHATSAPP_TEMPLATE_SLUGS.APPLICATION_UNDER_REVIEW,
      WHATSAPP_TEMPLATE_SLUGS.HR_NOT_SHORTLISTED,
      WHATSAPP_TEMPLATE_SLUGS.FINAL_NOT_SELECTED,
    ]) {
      assert.deepEqual(buildTemplateVariables(slug, sample), [
        'Ramesh Patil',
        'Field Officer',
        'ABF-APP-000123',
      ]);
    }

    // 03: Name, Position, AppID, Fee, Deadline (5)
    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.PAYMENT_PENDING_REMINDER, sample), [
      'Ramesh Patil',
      'Field Officer',
      'ABF-APP-000123',
      'Rs. 500',
      '31 Dec 2026, 05:00 PM IST',
    ]);

    // 04: Name, Position, AppID, Amount, TxnRef, PaymentDate (6)
    const v04 = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.PAYMENT_SUCCESSFUL, sample);
    assert.equal(v04.length, 6);
    assert.equal(v04[0], 'Ramesh Patil');
    assert.equal(v04[1], 'Field Officer');
    assert.equal(v04[2], 'ABF-APP-000123');
    assert.equal(v04[3], 'Rs. 500');
    assert.equal(v04[4], 'pay_Test12345');

    // 05: Name, Position, AppID, TxnRef, TxnDate (5)
    const v05 = buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.PAYMENT_FAILED, sample);
    assert.equal(v05.length, 5);
    assert.equal(v05[3], 'pay_Fail999');

    // 06, 08, 13: Name, Position, AppID, Deadline (4)
    for (const slug of [
      WHATSAPP_TEMPLATE_SLUGS.HR_SHORTLISTED,
      WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_INVITATION,
      WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REATTEMPT_APPROVED,
    ]) {
      assert.deepEqual(buildTemplateVariables(slug, sample), [
        'Ramesh Patil',
        'Field Officer',
        'ABF-APP-000123',
        '16 Dec 2026, 06:00 PM IST',
      ]);
    }

    // 09, 10: Name, Position, AppID, Date, Time (5)
    for (const slug of [
      WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_BOOKING_CONFIRMED,
      WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_REMINDER_24H,
    ]) {
      assert.deepEqual(buildTemplateVariables(slug, sample), [
        'Ramesh Patil',
        'Field Officer',
        'ABF-APP-000123',
        '18 Dec 2026',
        '11:00 AM IST',
      ]);
    }

    // 11: Name, Position, AppID, Date, Time, MeetLink (6)
    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_JOINING_LINK, sample), [
      'Ramesh Patil',
      'Field Officer',
      'ABF-APP-000123',
      '18 Dec 2026',
      '11:00 AM IST',
      'https://meet.google.com/abc-defg-hij',
    ]);

    // 12: Name, Position, AppID, NewDate, NewTime (5)
    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.INTERVIEW_RESCHEDULED, sample), [
      'Ramesh Patil',
      'Field Officer',
      'ABF-APP-000123',
      '20 Dec 2026',
      '03:00 PM IST',
    ]);

    // 14: Name, Position, Dept, AppID (4)
    assert.deepEqual(buildTemplateVariables(WHATSAPP_TEMPLATE_SLUGS.FINAL_SELECTED, sample), [
      'Ramesh Patil',
      'Field Officer',
      'AkashDoot Drones',
      'ABF-APP-000123',
    ]);
  });

  test('2. Edge Function whatsapp/index.ts maps all 17 routes deterministically without Object.values(jsonb) scrambling', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');

    assert.ok(!edgeSrc.includes('Object.values(itemPayload)'), 'Must never use unsorted PostgreSQL jsonb Object.values');
    assert.ok(edgeSrc.includes('abf_recruitment_otp_verification'), 'Must route OTP to abf_recruitment_otp_verification');
    assert.ok(edgeSrc.includes('welcome_to_recruitment_portal'), 'Must preserve welcome_to_recruitment_portal');
    assert.ok(edgeSrc.includes('resolveWhatApiRouteAndVars'), 'Must resolve ordered WhatAPI route vars deterministically');
    assert.ok(edgeSrc.includes('if (payload.action === "dispatchEntityNotification")'), 'Must support entity-scoped immediate dispatch');

    for (let i = 1; i <= 15; i++) {
      const prefix = String(i).padStart(2, '0');
      assert.match(edgeSrc, new RegExp(`${prefix}_mode_`), `Edge function must map template ${prefix}`);
    }
  });

  test('3. Portal submission, booking, screening, reschedule, reattempt, meet link, payment, and scheduler integrate cleanly', () => {
    const portalApiSrc = readRel('src/careers/portal/api.ts');
    const libApiSrc = readRel('src/careers/lib/api.ts');
    const paymentSvcSrc = readRel('backend/src/modules/integration/services/rms-payment.service.ts');
    const schedulerSrc = readRel('scripts/run_notification_scheduler.mjs');
    const migSrc = readRel('supabase/migrations/20261211000000_rms_whatsapp_15_template_lifecycle_triggers.sql');

    // Portal submission triggers both Free & Paid via dispatchEntityNotifications + fallback
    assert.ok(portalApiSrc.includes('dispatchEntityNotifications(finalAppId)'));
    assert.ok(!portalApiSrc.includes('if (isFree && mobile && !finalAlreadySubmitted)'), 'Paid applications must also receive application receipt');

    // Booking avoids duplicate client + queue confirm send
    assert.ok(!libApiSrc.includes('await sendInterviewConfirmedTemplate('), 'Duplicate client booking confirm must be removed');
    assert.ok(libApiSrc.includes('dispatchEntityNotifications(targetAppId)'));
    assert.ok(libApiSrc.includes('dispatchEntityNotifications(applicationId)'));

    // Payment service uses 04, 05, and Mode B 02 + cancels pending 03 reminder + triggers Edge dispatch
    assert.ok(paymentSvcSrc.includes('04_mode_ab_payment_successful_confirmation'));
    assert.ok(paymentSvcSrc.includes('05_mode_ab_payment_failed_notification'));
    assert.ok(paymentSvcSrc.includes('02_mode_b_application_under_review'));
    assert.ok(paymentSvcSrc.includes('triggerEdgeNotificationDispatch'));

    // Scheduler invokes WhatAPI via Supabase Edge Function processNotificationQueue & uses repo-root workflow paths
    const ymlSrc = readRel('.github/workflows/rms_notification_scheduler.yml');
    assert.ok(schedulerSrc.includes('processQueueViaEdgeFunction'));
    assert.ok(schedulerSrc.includes("action: 'processNotificationQueue'"));
    assert.ok(ymlSrc.includes("cache-dependency-path: 'package-lock.json'"));
    assert.ok(ymlSrc.includes('node scripts/run_notification_scheduler.mjs'));
    assert.ok(!ymlSrc.includes('project/package-lock.json'), 'Workflow YAML must reference repo-root package-lock.json');
    assert.ok(!ymlSrc.includes('project/scripts/run_notification_scheduler.mjs'), 'Workflow YAML must reference repo-root scripts/');

    // SQL Migration restores 24h & 10m reminders and covers 01, 02, 03, 06, 07, 09, 10, 11, 12, 13, 14, 15
    assert.ok(migSrc.includes('rms_enqueue_interview_reminders'));
    assert.ok(migSrc.includes("interval '10 minutes'"));
    assert.ok(migSrc.includes("'notif_join_10m_'"));
    assert.ok(!migSrc.includes("interval '30 minutes'"), 'Joining link window must strictly be 10 minutes, not 30 minutes');
    assert.ok(migSrc.includes("'10_mode_ab_interview_reminder_24_hours'"));
    assert.ok(migSrc.includes("'11_mode_ab_interview_joining_link'"));
    assert.ok(migSrc.includes("'entity_id', v_item.entity_id"));
    assert.ok(migSrc.includes("'booking_id', v_item.booking_id"));
  });

  test('4. OTP separation config & var1 plaintext log masking security invariants', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');

    assert.ok(edgeSrc.includes('OTP_LOGIN_TEMPLATE'));
    assert.ok(edgeSrc.includes('OTP_LETTER_SIGNING_TEMPLATE'));
    assert.ok(edgeSrc.includes('OTP_LETTER_SIGNING_ROUTE'));
    assert.ok(edgeSrc.includes('safeLogPayload.template === OTP_LOGIN_TEMPLATE'));
    assert.ok(edgeSrc.includes('safeLogPayload.template === OTP_LETTER_SIGNING_TEMPLATE'));
    assert.ok(edgeSrc.includes('safeLogPayload.var1 = "******"'));
  });

  test('5. Idempotent Application Received (01) across submitCandidateApplication, Apply.tsx, and Edge Function', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
    const svcSrc = readRel('src/services/whatsappService.ts');
    const portalApiSrc = readRel('src/careers/portal/api.ts');
    const applySrc = readRel('src/careers/pages/Apply.tsx');

    assert.ok(edgeSrc.includes('buildLogIdempotencyKey'));
    assert.ok(edgeSrc.includes('`01_mode_ab_application_receive:${entityId}`'));
    assert.ok(edgeSrc.includes('Deduplicated with direct Application Received dispatch'));
    assert.ok(svcSrc.includes('${WHATSAPP_TEMPLATE_SLUGS.APPLICATION_RECEIVED}:${applicationId}'));
    assert.ok(portalApiSrc.includes('`01_mode_ab_application_receive:${finalAppId}`'));
    assert.ok(applySrc.includes('`01_mode_ab_application_receive:${data.id}`'));
  });

  test('6. Enforces 10m joining link window, duplicate suppression, confirmed-only 24h, Mode A/B gating, & HR no-show guard', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
    const migSrc = readRel('supabase/migrations/20261211000000_rms_whatsapp_15_template_lifecycle_triggers.sql');
    const paymentSvcSrc = readRel('backend/src/modules/integration/services/rms-payment.service.ts');

    // Joining link 10m pre-interview enforcement & duplicate suppression
    assert.ok(edgeSrc.includes('slotStartMs - 10 * 60 * 1000'));
    assert.ok(edgeSrc.includes('Deferred until 10-minute pre-interview joining-link window'));
    assert.ok(edgeSrc.includes('`11_mode_ab_interview_joining_link:${bookingId}:'));
    assert.ok(migSrc.includes('ON CONFLICT (idempotency_key) DO UPDATE'));
    assert.ok(migSrc.includes('WHERE public.rms_notification_queue.status = \'pending\''));

    // Confirmed booking only for 24h reminder & batch processor
    assert.ok(edgeSrc.includes('bookingRow.attendance_status !== "booked"'));
    assert.ok(edgeSrc.includes('appStatus !== "interview_scheduled"'));
    assert.ok(migSrc.includes("v_booking_status IS NULL OR v_booking_status <> 'booked'"));

    // Mode A never receives HR Screening messages (02, 06, 07) & Paid Mode B 02 gated on payment verified
    assert.ok(edgeSrc.includes('Mode A (direct_interview) applications never receive HR Screening notifications'));
    assert.ok(edgeSrc.includes('Paid Mode B candidate cannot receive Application Under Review before payment verification'));
    assert.ok(migSrc.includes("v_app.resolved_mode = 'hr_screening'"));
    assert.ok(paymentSvcSrc.includes("COALESCE(a.effective_workflow_mode, j.interview_workflow_mode, 'hr_screening')"));

    // No-show notification (13) requires authorized HR/Admin approval
    assert.ok(edgeSrc.includes('Authorized HR/Admin no-show reattempt confirmation missing'));

    // Helper RPC rms_enqueue_interview_reminders enforces hardened search_path & least-privilege grants
    assert.ok(migSrc.includes('SET search_path = pg_catalog, public, pg_temp'));
    assert.match(
      migSrc,
      /REVOKE ALL ON FUNCTION public\.rms_enqueue_interview_reminders\([\s\S]*?\)\s*FROM PUBLIC, anon, authenticated;/,
      'Must revoke execute on helper rms_enqueue_interview_reminders from PUBLIC, anon, authenticated',
    );
    assert.match(
      migSrc,
      /GRANT EXECUTE ON FUNCTION public\.rms_enqueue_interview_reminders\([\s\S]*?\)\s*TO service_role;/,
      'Must grant execute on helper rms_enqueue_interview_reminders strictly to service_role',
    );

    // Batch processor must fail closed (no `OR auth.uid() IS NULL`) & revoke PUBLIC/anon across RPCs
    assert.ok(!migSrc.includes('OR auth.uid() IS NULL'), 'Batch RPC must never allow unauthenticated auth.uid() IS NULL bypass');
    assert.ok(migSrc.includes('REVOKE ALL ON FUNCTION public.rms_process_notification_batch(int) FROM PUBLIC, anon;'));

    // Edge Function & Scheduler must never emit raw phone numbers or unmasked Path B payloads to logs
    assert.ok(edgeSrc.includes('maskPhoneForLog('));
    assert.ok(edgeSrc.includes('sanitizeLogPayload('));
    assert.ok(!edgeSrc.includes('JSON.stringify(webhookPayload)'), 'Path B must log sanitized payload, never raw webhookPayload');
    const schedulerSrc = readRel('scripts/run_notification_scheduler.mjs');
    assert.ok(schedulerSrc.includes('maskMobile('));
    assert.ok(!schedulerSrc.includes('JSON.stringify(payload)'), 'Scheduler fallback must never print raw PII payload');
  });

  test('7. enforces PostgREST service_role guards, whatsapp_message_logs grants, and clean queue completion writes', () => {
    const edgeSrc = readRel('supabase/functions/whatsapp/index.ts');
    const fixMigSrc = readRel('supabase/migrations/20261211010000_fix_postgrest_service_role_and_wml_grants.sql');

    // Queue table has no sent_at column; dispatchQueueItems must not send sent_at to rms_notification_queue
    const msgIdIdx = edgeSrc.indexOf('const msgId = String(');
    const queueSentBlock = edgeSrc.slice(
      edgeSrc.indexOf('.from("rms_notification_queue").update({', msgIdIdx),
      edgeSrc.indexOf('.from("whatsapp_message_logs").upsert({', msgIdIdx)
    );
    assert.ok(queueSentBlock.includes('status: "sent"'));
    assert.ok(!queueSentBlock.includes('sent_at:'), 'rms_notification_queue update must not write non-existent sent_at column');
    assert.ok(edgeSrc.includes('if (confirmError || !confirmResult || confirmResult.success === false)'));

    // Migration restores service_role DML grants on whatsapp_message_logs and fixes current_user PostgREST guard
    assert.ok(fixMigSrc.includes('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_message_logs TO service_role;'));
    assert.ok(fixMigSrc.includes("current_user NOT IN ('postgres', 'service_role')"));
    assert.ok(fixMigSrc.includes('REVOKE ALL ON FUNCTION public.rms_confirm_interview_invitation_delivery('));
    assert.ok(fixMigSrc.includes('REVOKE ALL ON FUNCTION public.rms_process_invitation_automation('));
  });
});
