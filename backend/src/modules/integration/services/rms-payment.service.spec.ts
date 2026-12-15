// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// RmsPaymentService — Cashfree & Security Regression Test Suite
// Tests: Cashfree dynamic RMS fee orders, EDBP ₹2,068 isolation guard,
// authoritative PG verification, webhook HMAC & amount binding, failure 05 queue
// ============================================================================

import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { RmsPaymentService } from './rms-payment.service';
import { CashfreePaymentAdapter } from '../adapters/payment/cashfree-payment.adapter';

function makeMockRazorpayAdapter() {
  return {
    providerName: 'RAZORPAY',
    createOrder: jest.fn(),
    verifyPaymentSignature: jest.fn(),
    fetchOrderPayments: jest.fn(),
    initiateRefund: jest.fn(),
    fetchSettlementDetails: jest.fn(),
  } as any;
}

function makeMockCashfreeAdapter() {
  return {
    providerName: 'CASHFREE',
    createOrder: jest.fn(),
    verifyPaymentSignature: jest.fn(),
    fetchOrderPayments: jest.fn(),
    fetchOrderDetails: jest.fn(),
    initiateRefund: jest.fn(),
    fetchSettlementDetails: jest.fn(),
  } as any;
}

function makeMockNotificationService() {
  return {
    dispatchNotification: jest.fn().mockResolvedValue({ success: true }),
  } as any;
}

function makeMockPrisma() {
  const tx = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
  };
  return {
    isDbConnected: true,
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(async (cb: (t: any) => Promise<any>) => cb(tx)),
    _tx: tx,
  } as any;
}

describe('RmsPaymentService (Cashfree Primary + Security)', () => {
  const ORIG_ENV = { ...process.env };
  let service: RmsPaymentService;
  let mockRazorpay: ReturnType<typeof makeMockRazorpayAdapter>;
  let mockCashfree: ReturnType<typeof makeMockCashfreeAdapter>;
  let mockNotif: ReturnType<typeof makeMockNotificationService>;
  let mockPrisma: ReturnType<typeof makeMockPrisma>;

  beforeEach(() => {
    process.env.PAYMENT_GATEWAY_PROVIDER = 'CASHFREE';
    process.env.CASHFREE_ENVIRONMENT = 'SANDBOX';
    process.env.CASHFREE_APP_ID = 'TEST_APP_ID_12345';
    process.env.CASHFREE_SECRET_KEY = 'cfsk_ma_test_secret_key_for_hmac';
    mockRazorpay = makeMockRazorpayAdapter();
    mockCashfree = makeMockCashfreeAdapter();
    mockNotif = makeMockNotificationService();
    mockPrisma = makeMockPrisma();
    service = new RmsPaymentService(mockRazorpay, mockNotif, mockPrisma, mockCashfree);
  });

  afterEach(() => {
    process.env = { ...ORIG_ENV };
    jest.restoreAllMocks();
  });

  it('EDBP isolation guard: CashfreePaymentAdapter without allowVariableAmount enforces ₹2,068 even when requested ₹500', async () => {
    const adapter = new CashfreePaymentAdapter();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        order_id: 'CF_EDP_1',
        order_amount: 2068,
        order_currency: 'INR',
        order_status: 'ACTIVE',
        payment_session_id: 'sess_edp_1',
      }),
    } as any);

    const res = await adapter.createOrder({
      amount: 500,
      currency: 'INR',
      receipt: 'EDP-001',
    });

    expect(res.amount).toBe(2068);
    const sentBody = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(sentBody.order_amount).toBe(2068);
  });

  it('creates dynamic Cashfree RMS order strictly from PostgreSQL fee and persists gateway=cashfree', async () => {
    mockPrisma.$queryRawUnsafe
      .mockResolvedValueOnce([
        {
          id: 'app-uuid-1',
          application_number: 'ABF-APP-000500',
          status: 'payment_pending',
          candidate_id: 'cand-uuid-1',
          fee_exempted: false,
          fee_amount: 500,
          candidate_user_id: 'user-uuid-1',
          full_name: 'Test Applicant',
          mobile: '9876543210',
          email: 'test@example.com',
          onboarding_payment_status: null,
        },
      ])
      .mockResolvedValueOnce([]); // no existing settled payment

    mockCashfree.createOrder.mockResolvedValueOnce({
      success: true,
      providerName: 'CASHFREE',
      orderId: 'CF_ABFAPP000500_123',
      amount: 500,
      currency: 'INR',
      receipt: 'ABF-APP-000500',
      status: 'ACTIVE',
      paymentSessionId: 'session_cf_rms_500',
      paymentLink: 'https://payments-test.cashfree.com/order/#session_cf_rms_500',
      environment: 'SANDBOX',
    });

    const out = await service.createOrder({
      applicationId: 'app-uuid-1',
      authUserId: 'user-uuid-1',
      paymentType: 'application_fee',
      returnUrl: 'https://careers.mahaagri.in/candidate/payments?cf_order_id={order_id}',
    });

    expect(out.provider).toBe('CASHFREE');
    expect(out.amount).toBe(500);
    expect(out.paymentSessionId).toBe('session_cf_rms_500');
    expect(mockCashfree.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 500,
        allowVariableAmount: true,
        returnUrl: 'https://careers.mahaagri.in/candidate/payments?cf_order_id={order_id}',
      }),
    );
    expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO public.rms_payments'),
      'app-uuid-1',
      'application_fee',
      500,
      'Application Processing Fee',
      'CF_ABFAPP000500_123',
      'cashfree',
    );
  });

  it('rejects unauthenticated or cross-user createOrder attempts', async () => {
    await expect(
      service.createOrder({ applicationId: 'app-uuid-1' }),
    ).rejects.toThrow(UnauthorizedException);

    mockPrisma.$queryRawUnsafe.mockResolvedValueOnce([
      {
        id: 'app-uuid-1',
        application_number: 'ABF-APP-1',
        status: 'payment_pending',
        candidate_id: 'cand-1',
        fee_amount: 500,
        candidate_user_id: 'owner-user-id',
      },
    ]);

    await expect(
      service.createOrder({ applicationId: 'app-uuid-1', authUserId: 'attacker-user-id' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('verifies Cashfree payment against authoritative PG API with exact DB amount & settles Mode B', async () => {
    mockPrisma.$queryRawUnsafe
      .mockResolvedValueOnce([
        {
          id: 'app-uuid-1',
          candidate_user_id: 'user-uuid-1',
          payment_row_id: 'pay-row-1',
          db_payment_type: 'application_fee',
          payment_row_status: 'initiated',
          db_gateway: 'cashfree',
          db_amount: 750,
          db_payment_id: null,
        },
      ])
      .mockResolvedValueOnce([]) // persistent idempotency lookup
      .mockResolvedValueOnce([
        {
          application_number: 'ABF-APP-000750',
          effective_workflow_mode: 'hr_screening',
          full_name: 'Test Candidate',
          mobile: '9876543210',
          amount: 750,
          job_title: 'Field Officer',
        },
      ]);

    mockCashfree.verifyPaymentSignature.mockResolvedValueOnce(true);
    mockCashfree.fetchOrderDetails.mockResolvedValueOnce({
      orderStatus: 'PAID',
      orderAmount: 750,
      orderCurrency: 'INR',
      paymentId: '5192038471',
      paymentStatus: 'SUCCESS',
      failureReason: null,
    });

    const res = await service.verifyPayment({
      applicationId: 'app-uuid-1',
      orderId: 'CF_ABF_750',
      authUserId: 'user-uuid-1',
    });

    expect(res.success).toBe(true);
    expect(res.paymentId).toBe('5192038471');
    expect(mockCashfree.verifyPaymentSignature).toHaveBeenCalledWith({
      orderId: 'CF_ABF_750',
      applicationId: 'app-uuid-1',
      expectedAmount: 750,
    });
    // Cancels 03 reminder, inserts 04 payment success + 02 Mode B under review
    expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('04_mode_ab_payment_successful_confirmation'),
      'app-uuid-1',
      'application_fee_paid',
      '9876543210',
      expect.any(String),
      'pay_confirm_5192038471',
    );
    expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('02_mode_b_application_under_review'),
      'app-uuid-1',
      '9876543210',
      expect.any(String),
      'app_under_review_app-uuid-1',
    );
  });

  it('rejects Cashfree webhook on amount mismatch even if HMAC signature is valid', async () => {
    mockCashfree.verifyPaymentSignature.mockResolvedValueOnce(true);
    mockPrisma.$queryRawUnsafe.mockResolvedValueOnce([
      {
        application_id: 'app-uuid-1',
        payment_type: 'application_fee',
        amount: 1000,
        status: 'initiated',
      },
    ]);

    const body = {
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: 'CF_ORDER_999', order_amount: 100, order_currency: 'INR' },
        payment: { cf_payment_id: '88881111', payment_status: 'SUCCESS' },
      },
    };
    const ts = String(Date.now());
    const raw = JSON.stringify(body);
    const sig = crypto.createHmac('sha256', process.env.CASHFREE_SECRET_KEY!).update(`${ts}${raw}`).digest('base64');

    await expect(
      service.handleWebhook(body, { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts }, raw),
    ).rejects.toThrow(BadRequestException);
  });

  it('handles Cashfree PAYMENT_FAILED_WEBHOOK cleanly and queues 05_mode_ab_payment_failed_notification', async () => {
    mockCashfree.verifyPaymentSignature.mockResolvedValueOnce(true);
    mockPrisma.$queryRawUnsafe
      .mockResolvedValueOnce([
        { application_id: 'app-uuid-1', payment_type: 'application_fee', amount: 500, status: 'initiated' },
      ])
      .mockResolvedValueOnce([
        { application_id: 'app-uuid-1', payment_type: 'application_fee', amount: 500, status: 'initiated' },
      ])
      .mockResolvedValueOnce([
        {
          application_number: 'ABF-APP-000500',
          full_name: 'Test Candidate',
          mobile: '9876543210',
          job_title: 'Field Officer',
        },
      ]);

    const body = {
      type: 'PAYMENT_FAILED_WEBHOOK',
      data: {
        order: { order_id: 'CF_ORDER_FAIL', order_amount: 500, order_currency: 'INR' },
        payment: {
          cf_payment_id: 'CFPAY_FAIL_1',
          payment_status: 'FAILED',
          error_details: { error_description: 'Insufficient funds' },
        },
      },
    };
    const ts = String(Date.now());
    const raw = JSON.stringify(body);
    const sig = crypto.createHmac('sha256', process.env.CASHFREE_SECRET_KEY!).update(`${ts}${raw}`).digest('base64');

    const res = await service.handleWebhook(
      body,
      { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts },
      raw,
    );

    expect(res).toEqual({
      status: 'ok',
      event: 'PAYMENT_FAILED_WEBHOOK',
      processed: true,
      paymentStatus: 'failed',
    });
    expect(mockPrisma.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('05_mode_ab_payment_failed_notification'),
      'app-uuid-1',
      '9876543210',
      expect.stringContaining('CFPAY_FAIL_1'),
      'pay_failed_CFPAY_FAIL_1',
    );
  });
});
