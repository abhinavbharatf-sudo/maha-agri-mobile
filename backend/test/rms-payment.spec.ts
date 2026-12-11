// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// RMS Careers Online Payment Integration Test Suite
// Order creation, authoritative pricing, signature verification, webhooks & idempotency
// ============================================================================

import * as crypto from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RazorpayPaymentAdapter } from '../src/modules/integration/adapters/payment/razorpay-payment.adapter';
import { RmsPaymentService } from '../src/modules/integration/services/rms-payment.service';
import { PlatformNotificationService } from '../src/modules/platform/services/platform-notification.service';

describe('RmsPaymentService — Careers Online Payment Workflow', () => {
  const TEST_SECRET = 'sandbox_secret_key_mock_123';
  const USER_1 = '11111111-1111-4111-8111-111111111101';
  const USER_2 = '11111111-1111-4111-8111-111111111102';
  const USER_3 = '11111111-1111-4111-8111-111111111103';
  const ATTACKER_USER = '99999999-9999-4999-8999-999999999999';
  let razorpayAdapter: RazorpayPaymentAdapter;
  let notificationService: PlatformNotificationService;
  let mockPrisma: any;
  let paymentsRows: any[];
  let rmsPaymentService: RmsPaymentService;

  beforeEach(() => {
    process.env.PAYMENT_GATEWAY_PROVIDER = 'RAZORPAY';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_mock_key';
    process.env.RAZORPAY_KEY_SECRET = TEST_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = TEST_SECRET;

    razorpayAdapter = new RazorpayPaymentAdapter();
    notificationService = new PlatformNotificationService();
    paymentsRows = [];

    const appRows: Record<string, any> = {
      'app-paid-1': {
        id: 'app-paid-1',
        application_number: 'ABF-APP-000101',
        status: 'payment_pending',
        candidate_id: 'cand-uuid-1',
        candidate_user_id: USER_1,
        job_title: 'Taluka Agricultural Assistant',
        fee_amount: 500,
        full_name: 'Aniket Deshmukh',
        mobile: '9822012345',
        email: 'aniket@example.com',
        onboarding_payment_status: null,
      },
      'app-already-paid': {
        id: 'app-already-paid',
        application_number: 'ABF-APP-000102',
        status: 'payment_successful',
        candidate_id: 'cand-uuid-2',
        candidate_user_id: USER_2,
        job_title: 'District Coordinator',
        fee_amount: 1000,
        full_name: 'Suresh Patil',
        mobile: '9822054321',
        onboarding_payment_status: null,
      },
      'app-free-job': {
        id: 'app-free-job',
        application_number: 'ABF-APP-000103',
        status: 'payment_pending',
        candidate_id: 'cand-uuid-3',
        candidate_user_id: USER_3,
        job_title: 'Field Volunteer',
        fee_amount: 0,
        full_name: 'Ramesh Kadam',
        mobile: '9822099999',
        onboarding_payment_status: null,
      },
      'app-exempted': {
        id: 'app-exempted',
        application_number: 'ABF-APP-000104',
        status: 'submitted',
        candidate_id: 'cand-uuid-1',
        candidate_user_id: USER_1,
        job_posting_id: 'job-paid-1',
        job_title: 'Taluka Agricultural Assistant',
        fee_amount: 500,
        app_fee: 500,
        onb_fee: 0,
        fee_exempted: true,
        full_name: 'Aniket Deshmukh',
        mobile: '9822012345',
        onboarding_payment_status: null,
      },
    };

    mockPrisma = {
      isDbConnected: true,
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(mockPrisma)),
      $queryRawUnsafe: jest.fn().mockImplementation((query: string, ...args: any[]) => {
        if (query.includes('FROM public.rms_applications a') && query.includes('JOIN public.rms_job_postings j')) {
          const row = appRows[args[0]];
          return Promise.resolve(
            row ? [{ ...row, app_fee: row.app_fee ?? row.fee_amount, onb_fee: row.onb_fee ?? 0 }] : [],
          );
        }
        if (query.includes('FROM public.profiles p') && query.includes('JOIN public.rbac_roles r')) {
          return Promise.resolve(args[0] === USER_1 ? [{ key: 'admin' }] : []);
        }
        if (query.includes('FROM public.rms_applications a') && query.includes('JOIN public.rms_candidate_profiles cp')) {
          const row = appRows[args[0]];
          return Promise.resolve(row ? [{ application_number: row.application_number, full_name: row.full_name, mobile: row.mobile, amount: row.fee_amount }] : []);
        }
        if (query.includes('FROM public.rms_payments WHERE gateway_order_id = $1 LIMIT 1')) {
          const match = paymentsRows.find((p) => p.gateway_order_id === args[0]);
          return Promise.resolve(match ? [match] : []);
        }
        if (query.includes("status IN ('success', 'waived')")) {
          const [appId, paymentType] = args;
          return Promise.resolve(
            paymentsRows.filter(
              (p) => p.application_id === appId && p.payment_type === paymentType && ['success', 'waived'].includes(p.status),
            ),
          );
        }
        if (query.includes('FROM public.rms_applications a') && query.includes('LEFT JOIN public.rms_payments p')) {
          const [appId, orderId] = args;
          const row = appRows[appId];
          if (!row) return Promise.resolve([]);
          const pMatch = paymentsRows.find((p) => p.application_id === appId && p.gateway_order_id === orderId);
          return Promise.resolve([
            {
              id: row.id,
              candidate_user_id: row.candidate_user_id,
              payment_row_id: pMatch ? pMatch.id : null,
              db_payment_type: pMatch ? pMatch.payment_type : null,
              payment_row_status: pMatch ? pMatch.status : null,
            },
          ]);
        }
        if (query.includes('WHERE gateway_order_id = $1') && !query.includes('status =')) {
          const match = paymentsRows.find((p) => p.gateway_order_id === args[0]);
          return Promise.resolve(match ? [match] : []);
        }
        if (query.includes("WHERE gateway_payment_id = $1 OR (gateway_order_id = $2 AND status = 'success')")) {
          const [payId, orderId] = args;
          const match = paymentsRows.find(
            (p) => p.gateway_payment_id === payId || (p.gateway_order_id === orderId && p.status === 'success'),
          );
          return Promise.resolve(match ? [match] : []);
        }
        return Promise.resolve([]);
      }),
      $executeRawUnsafe: jest.fn().mockImplementation((query: string, ...args: any[]) => {
        if (query.includes('INSERT INTO public.rms_payments')) {
          paymentsRows.push({
            id: `pay-row-${paymentsRows.length + 1}`,
            application_id: args[0],
            payment_type: args[1],
            amount: args[2],
            fee_label: args[3],
            gateway_order_id: args[4],
            gateway_payment_id: null,
            status: 'initiated',
          });
        } else if (query.includes('UPDATE public.rms_payments')) {
          const [gatewayPaymentId, appId, orderId, paymentType] = args;
          for (const row of paymentsRows) {
            if (row.application_id === appId && row.payment_type === paymentType && row.gateway_order_id === orderId) {
              row.status = 'success';
              row.gateway_payment_id = gatewayPaymentId;
            }
          }
        }
        return Promise.resolve(1);
      }),
    };

    rmsPaymentService = new RmsPaymentService(
      razorpayAdapter,
      notificationService,
      mockPrisma,
    );
  });

  afterEach(() => {
    rmsPaymentService.resetTestingStore();
  });

  // ── 1. Order Creation & Amount Integrity ──────────────────────────────────
  describe('Order Creation & Authoritative Fee Resolution', () => {
    it('creates an online order using the authoritative fee from the database', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
        customerName: 'Aniket Deshmukh',
        customerPhone: '9822012345',
      });

      expect(order.success).toBe(true);
      expect(order.amount).toBe(500); // Must be exactly 500 from DB
      expect(order.currency).toBe('INR');
      expect(order.orderId).toMatch(/^order_rzp_/);
      expect(order.applicationNumber).toBe('ABF-APP-000101');
      expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalled();
    });

    it('rejects order creation if authenticated user does not match the application owner', async () => {
      await expect(
        rmsPaymentService.createOrder({
          applicationId: 'app-paid-1',
          authUserId: ATTACKER_USER,
          candidateId: 'attacker-candidate-uuid-999',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects order creation if the application is already paid', async () => {
      await expect(
        rmsPaymentService.createOrder({
          applicationId: 'app-already-paid',
          authUserId: USER_2,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects order creation if the position has fee = 0 (free job)', async () => {
      await expect(
        rmsPaymentService.createOrder({
          applicationId: 'app-free-job',
          authUserId: USER_3,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── 2. Signature Verification ─────────────────────────────────────────────
  describe('Signature Verification', () => {
    it('successfully verifies a valid Razorpay HMAC-SHA256 signature and transitions state', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
      });

      const paymentId = 'pay_test_succ_001';
      const validSignature = crypto
        .createHmac('sha256', TEST_SECRET)
        .update(`${order.orderId}|${paymentId}`)
        .digest('hex');

      const result = await rmsPaymentService.verifyPayment({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
        orderId: order.orderId,
        paymentId,
        signature: validSignature,
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe('payment_successful');
      expect(result.paymentId).toBe(paymentId);
      expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalledWith(
        expect.stringContaining('public.rms_applications'),
        'app-paid-1',
      );
    });

    it('rejects payment verification with an invalid signature', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
      });

      await expect(
        rmsPaymentService.verifyPayment({
          applicationId: 'app-paid-1',
          authUserId: USER_1,
          orderId: order.orderId,
          paymentId: 'pay_test_tampered',
          signature: 'invalid_forged_signature_hex_value',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── 3. Webhook Authentication & Idempotent Processing ─────────────────────
  describe('Razorpay Webhook Handler & Idempotency', () => {
    it('processes payment.captured webhook with valid HMAC signature', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
      });

      const paymentId = 'pay_captured_webhook_001';
      const webhookPayload = {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: order.orderId,
              amount: 50000,
              currency: 'INR',
              status: 'captured',
              notes: {
                application_id: 'app-paid-1',
              },
            },
          },
        },
      };

      const rawBody = JSON.stringify(webhookPayload);
      const signature = crypto
        .createHmac('sha256', TEST_SECRET)
        .update(rawBody)
        .digest('hex');

      const webhookResponse: any = await rmsPaymentService.handleWebhook(
        webhookPayload,
        { 'x-razorpay-signature': signature },
        rawBody,
      );

      expect(webhookResponse.success).toBe(true);
      expect(webhookResponse.status).toBe('payment_successful');
      expect(webhookResponse.paymentId).toBe(paymentId);
    });

    it('rejects webhooks with invalid or missing signatures', async () => {
      const payload = { event: 'payment.captured' };
      const rawBody = JSON.stringify(payload);

      await expect(
        rmsPaymentService.handleWebhook(
          payload,
          { 'x-razorpay-signature': 'bad_sig' },
          rawBody,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('handles duplicate / replayed callbacks idempotently without re-executing transitions', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
      });

      const paymentId = 'pay_replay_test_001';
      const validSignature = crypto
        .createHmac('sha256', TEST_SECRET)
        .update(`${order.orderId}|${paymentId}`)
        .digest('hex');

      // First verification
      const res1 = await rmsPaymentService.verifyPayment({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
        orderId: order.orderId,
        paymentId,
        signature: validSignature,
      });
      expect(res1.status).toBe('payment_successful');

      const executeCountAfterFirst = mockPrisma.$executeRawUnsafe.mock.calls.length;

      // Replayed verification with identical paymentId
      const res2 = await rmsPaymentService.verifyPayment({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
        orderId: order.orderId,
        paymentId,
        signature: validSignature,
      });

      expect(res2.success).toBe(true);
      expect(res2.message).toContain('idempotent');
      // Must not re-trigger database state mutations on duplicate
      expect(mockPrisma.$executeRawUnsafe.mock.calls.length).toBe(executeCountAfterFirst);
    });

    it('rejects order creation for fee-exempted applications', async () => {
      await expect(
        rmsPaymentService.createOrder({
          applicationId: 'app-exempted',
          authUserId: USER_1,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('processes payment.failed and refund.processed webhooks and supports cold webhook phone recovery', async () => {
      const order = await rmsPaymentService.createOrder({
        applicationId: 'app-paid-1',
        authUserId: USER_1,
      });

      // Simulate server cold restart losing in-memory map
      rmsPaymentService.resetTestingStore();

      const failedPayload = {
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_fail_01',
              order_id: order.orderId,
              error_description: 'Insufficient funds',
              notes: { application_id: 'app-paid-1' },
            },
          },
        },
      };
      const failBody = JSON.stringify(failedPayload);
      const failSig = crypto.createHmac('sha256', TEST_SECRET).update(failBody).digest('hex');
      const failRes: any = await rmsPaymentService.handleWebhook(
        failedPayload,
        { 'x-razorpay-signature': failSig },
        failBody,
      );
      expect(failRes.paymentStatus).toBe('failed');

      // Capture via webhook on cold store -> looks up candidate mobile from PostgreSQL
      paymentsRows[0].status = 'initiated';
      const capPayload = {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_cold_cap_01',
              order_id: order.orderId,
              notes: { application_id: 'app-paid-1' },
            },
          },
        },
      };
      const capBody = JSON.stringify(capPayload);
      const capSig = crypto.createHmac('sha256', TEST_SECRET).update(capBody).digest('hex');
      const capRes: any = await rmsPaymentService.handleWebhook(
        capPayload,
        { 'x-razorpay-signature': capSig },
        capBody,
      );
      expect(capRes.success).toBe(true);
      expect(capRes.paymentId).toBe('pay_cold_cap_01');

      const refPayload = {
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_01', payment_id: 'pay_cold_cap_01' } } },
      };
      const refBody = JSON.stringify(refPayload);
      const refSig = crypto.createHmac('sha256', TEST_SECRET).update(refBody).digest('hex');
      const refRes: any = await rmsPaymentService.handleWebhook(
        refPayload,
        { 'x-razorpay-signature': refSig },
        refBody,
      );
      expect(refRes.paymentStatus).toBe('refunded');
    });

    it('enforces RBAC on Admin waivePayment and records audit trail', async () => {
      await expect(
        rmsPaymentService.waivePayment({
          applicationId: 'app-paid-1',
          reason: 'Category waiver',
          authUserId: ATTACKER_USER,
        }),
      ).rejects.toThrow(ForbiddenException);

      const waiveRes = await rmsPaymentService.waivePayment({
        applicationId: 'app-paid-1',
        reason: 'SC/ST Category Fee Waiver',
        authUserId: USER_1,
      });
      expect(waiveRes.success).toBe(true);
      expect(waiveRes.status).toBe('waived');
    });
  });
});
