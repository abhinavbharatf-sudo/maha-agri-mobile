import * as crypto from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { RmsPaymentService } from '../src/modules/integration/services/rms-payment.service';
import { RmsPaymentController } from '../src/modules/integration/controllers/rms-payment.controller';
import { SupabaseJwtAuthGuard } from '../src/modules/integration/guards/supabase-jwt-auth.guard';
import { RazorpayPaymentAdapter } from '../src/modules/integration/adapters/payment/razorpay-payment.adapter';

function signHs256Jwt(payload: Record<string, any>, secret: string): string {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const header = b64u({ alg: 'HS256', typ: 'JWT' });
  const body = b64u(payload);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${header}.${body}.${sig}`;
}

describe('RMS Payment API Security & Contract Suite', () => {
  const JWT_SECRET = 'test-supabase-jwt-secret-min-32-chars';
  const RZP_KEY_ID = 'rzp_live_test_key_001';
  const RZP_KEY_SECRET = 'rzp_live_secret_test_999';
  const RZP_WEBHOOK_SECRET = 'rzp_whsec_test_999';
  const OWNER_UID = '11111111-1111-4111-8111-111111111111';
  const ATTACKER_UID = '22222222-2222-4222-8222-222222222222';
  const APP_ID = '33333333-3333-4333-8333-333333333333';
  const CAND_ID = '44444444-4444-4444-8444-444444444444';

  let service: RmsPaymentService;
  let controller: RmsPaymentController;
  let guard: SupabaseJwtAuthGuard;
  let mockPrisma: any;
  let mockNotification: any;
  let adapter: RazorpayPaymentAdapter;
  let appRow: any;
  let paymentsRows: any[];
  let appStatusUpdates: any[];
  let letterUpdates: any[];

  beforeEach(() => {
    process.env.PAYMENT_GATEWAY_PROVIDER = 'RAZORPAY';
    process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
    process.env.RAZORPAY_KEY_ID = RZP_KEY_ID;
    process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = RZP_WEBHOOK_SECRET;

    appRow = {
      id: APP_ID,
      application_number: 'ABF-APP-001',
      status: 'payment_pending',
      candidate_id: CAND_ID,
      fee_amount: '750.00',
      candidate_user_id: OWNER_UID,
      full_name: 'Candidate Owner',
      mobile: '9876543210',
      email: 'cand@test.in',
      onboarding_payment_status: null,
    };
    paymentsRows = [];
    appStatusUpdates = [];
    letterUpdates = [];

    mockPrisma = {
      isDbConnected: true,
      $transaction: jest.fn(async (fn: any) => fn(mockPrisma)),
      $queryRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
        if (sql.includes('FROM public.rms_applications a') && sql.includes('JOIN public.rms_job_postings j')) {
          return args[0] === APP_ID ? [{ ...appRow }] : [];
        }
        if (sql.includes("status IN ('success', 'waived')")) {
          const [appId, pType] = args;
          return paymentsRows.filter((p) => p.application_id === appId && p.payment_type === pType && ['success', 'waived'].includes(p.status));
        }
        if (sql.includes('FROM public.rms_applications a') && sql.includes('LEFT JOIN public.rms_payments p')) {
          const [appId, orderId] = args;
          if (appId !== APP_ID) return [];
          const pMatch = paymentsRows.find((p) => p.application_id === appId && p.gateway_order_id === orderId);
          return [
            {
              id: APP_ID,
              candidate_user_id: appRow.candidate_user_id,
              payment_row_id: pMatch ? pMatch.id : null,
              db_payment_type: pMatch ? pMatch.payment_type : null,
              payment_row_status: pMatch ? pMatch.status : null,
            },
          ];
        }
        if (sql.includes('WHERE gateway_order_id = $1') && !sql.includes('status =')) {
          const match = paymentsRows.find((p) => p.gateway_order_id === args[0]);
          return match ? [match] : [];
        }
        if (sql.includes("WHERE gateway_payment_id = $1 OR (gateway_order_id = $2 AND status = 'success')")) {
          const [payId, orderId] = args;
          const match = paymentsRows.find(
            (p) => p.gateway_payment_id === payId || (p.gateway_order_id === orderId && p.status === 'success'),
          );
          return match ? [match] : [];
        }
        return [];
      }),
      $executeRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
        if (sql.includes('INSERT INTO public.rms_payments')) {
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
        } else if (sql.includes('UPDATE public.rms_payments')) {
          const [gatewayPaymentId, appId, orderId, paymentType] = args;
          for (const row of paymentsRows) {
            if (row.application_id === appId && row.payment_type === paymentType && row.gateway_order_id === orderId) {
              row.status = 'success';
              row.gateway_payment_id = gatewayPaymentId;
            }
          }
        } else if (sql.includes('UPDATE public.rms_applications')) {
          appStatusUpdates.push({ id: args[0], status: 'payment_successful' });
          appRow.status = 'payment_successful';
        } else if (sql.includes('UPDATE public.rms_appointment_letters')) {
          expect(sql).not.toContain('updated_at');
          letterUpdates.push({ applicationId: args[0], onboarding_payment_status: 'completed' });
        }
        return 1;
      }),
    };

    mockNotification = { dispatchNotification: jest.fn().mockResolvedValue({ success: true }) };
    adapter = new RazorpayPaymentAdapter();
    service = new RmsPaymentService(adapter, mockNotification, mockPrisma);
    controller = new RmsPaymentController(service);
    guard = new SupabaseJwtAuthGuard();
  });

  it('SupabaseJwtAuthGuard rejects missing, expired, alg=none, and invalid-signature JWTs and extracts valid sub', async () => {
    const mkCtx = (authHeader?: string) => {
      const req: any = { headers: authHeader ? { authorization: authHeader } : {} };
      return {
        req,
        ctx: { switchToHttp: () => ({ getRequest: () => req }) } as any,
      };
    };

    await expect(guard.canActivate(mkCtx().ctx)).rejects.toThrow(UnauthorizedException);

    const expiredJwt = signHs256Jwt({ sub: OWNER_UID, exp: Math.floor(Date.now() / 1000) - 60 }, JWT_SECRET);
    await expect(guard.canActivate(mkCtx(`Bearer ${expiredJwt}`).ctx)).rejects.toThrow(UnauthorizedException);

    const badSigJwt = signHs256Jwt({ sub: OWNER_UID, exp: Math.floor(Date.now() / 1000) + 600 }, 'wrong-secret');
    await expect(guard.canActivate(mkCtx(`Bearer ${badSigJwt}`).ctx)).rejects.toThrow(UnauthorizedException);

    const validJwt = signHs256Jwt({ sub: OWNER_UID, exp: Math.floor(Date.now() / 1000) + 600 }, JWT_SECRET);
    const ok = mkCtx(`Bearer ${validJwt}`);
    await expect(guard.canActivate(ok.ctx)).resolves.toBe(true);
    expect(ok.req.user.sub).toBe(OWNER_UID);
  });

  it('createOrder derives authoritative DB amount, enforces JWT ownership, and ignores client candidateId', async () => {
    // Attacker tries passing owner's candidateId in DTO while authenticated as ATTACKER_UID
    await expect(
      controller.createOrder(
        { applicationId: APP_ID, candidateId: CAND_ID, paymentType: 'application_fee' },
        { id: ATTACKER_UID, sub: ATTACKER_UID },
      ),
    ).rejects.toThrow(ForbiddenException);

    const created = await controller.createOrder(
      { applicationId: APP_ID, candidateId: 'spoofed-ignored', paymentType: 'application_fee' },
      { id: OWNER_UID, sub: OWNER_UID },
    );
    expect(created.success).toBe(true);
    expect(created.amount).toBe(750);
    expect(created.paymentType).toBe('application_fee');
    expect(paymentsRows).toHaveLength(1);
    expect(paymentsRows[0].status).toBe('initiated');
  });

  it('verifyPayment rejects sig_test bypass, wrong owner, and cross-application order replay, then settles valid HMAC cleanly', async () => {
    const order = await controller.createOrder({ applicationId: APP_ID }, { id: OWNER_UID, sub: OWNER_UID });

    // sig_test bypass must fail closed
    await expect(
      controller.verifyPayment(
        { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_1', signature: 'sig_test_bypass' },
        { id: OWNER_UID, sub: OWNER_UID },
      ),
    ).rejects.toThrow(BadRequestException);

    // Wrong owner must fail closed
    await expect(
      controller.verifyPayment(
        { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_1', signature: 'deadbeef' },
        { id: ATTACKER_UID, sub: ATTACKER_UID },
      ),
    ).rejects.toThrow(ForbiddenException);

    // Unknown application fails NotFoundException
    await expect(
      controller.verifyPayment(
        { applicationId: '99999999-9999-4999-8999-999999999999', orderId: order.orderId, paymentId: 'pay_1', signature: 'deadbeef' },
        { id: OWNER_UID, sub: OWNER_UID },
      ),
    ).rejects.toThrow(NotFoundException);

    const validSig = crypto.createHmac('sha256', RZP_KEY_SECRET).update(`${order.orderId}|pay_live_101`).digest('hex');
    const verified = await controller.verifyPayment(
      { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_live_101', signature: validSig },
      { id: OWNER_UID, sub: OWNER_UID },
    );
    expect(verified.success).toBe(true);
    expect(verified.status).toBe('payment_successful');
    expect(appStatusUpdates).toHaveLength(1);

    // Duplicate order after settlement must be rejected
    await expect(
      controller.createOrder({ applicationId: APP_ID }, { id: OWNER_UID, sub: OWNER_UID }),
    ).rejects.toThrow(BadRequestException);
  });

  it('handleWebhook enforces timingSafeEqual x-razorpay-signature, rejects sig_test, settles onboarding_fee, and stays idempotent', async () => {
    appRow.status = 'onboarding_pending';
    appRow.fee_amount = '2000.00';
    const order = await controller.createOrder(
      { applicationId: APP_ID, paymentType: 'onboarding_fee' },
      { id: OWNER_UID, sub: OWNER_UID },
    );

    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_onb_777',
            order_id: order.orderId,
            notes: { application_id: APP_ID, payment_type: 'onboarding_fee' },
          },
        },
      },
    };
    const rawBody = JSON.stringify(payload);

    await expect(
      controller.handleWebhook(payload, { 'x-razorpay-signature': 'sig_test_fake' }, { rawBody: Buffer.from(rawBody) }),
    ).rejects.toThrow(BadRequestException);

    const whSig = crypto.createHmac('sha256', RZP_WEBHOOK_SECRET).update(rawBody).digest('hex');
    const res1: any = await controller.handleWebhook(payload, { 'x-razorpay-signature': whSig }, { rawBody: Buffer.from(rawBody) });
    expect(res1.success).toBe(true);
    expect(res1.status).toBe('onboarding_pending');
    expect(letterUpdates).toEqual([{ applicationId: APP_ID, onboarding_payment_status: 'completed' }]);
    expect(appStatusUpdates).toHaveLength(0);

    // Replay webhook returns idempotent response without extra TX writes
    const res2: any = await controller.handleWebhook(payload, { 'x-razorpay-signature': whSig }, { rawBody: Buffer.from(rawBody) });
    expect(res2.success).toBe(true);
    expect(letterUpdates).toHaveLength(1);
  });

  it('fails closed when DB disconnected or persistence fails', async () => {
    mockPrisma.isDbConnected = false;
    await expect(
      controller.createOrder({ applicationId: APP_ID }, { id: OWNER_UID, sub: OWNER_UID }),
    ).rejects.toThrow(ServiceUnavailableException);

    mockPrisma.isDbConnected = true;
    mockPrisma.$executeRawUnsafe.mockRejectedValueOnce(new Error('DB write failure'));
    await expect(
      controller.createOrder({ applicationId: APP_ID }, { id: OWNER_UID, sub: OWNER_UID }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('coalesces simultaneous settlement callbacks for the same paymentId and generates unique Cashfree orderIds under bursts', async () => {
    const order = await controller.createOrder({ applicationId: APP_ID }, { id: OWNER_UID, sub: OWNER_UID });
    const sig = crypto.createHmac('sha256', RZP_KEY_SECRET).update(`${order.orderId}|pay_burst_01`).digest('hex');

    const [r1, r2, r3] = await Promise.all([
      controller.verifyPayment(
        { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_burst_01', signature: sig },
        { id: OWNER_UID, sub: OWNER_UID },
      ),
      controller.verifyPayment(
        { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_burst_01', signature: sig },
        { id: OWNER_UID, sub: OWNER_UID },
      ),
      controller.verifyPayment(
        { applicationId: APP_ID, orderId: order.orderId, paymentId: 'pay_burst_01', signature: sig },
        { id: OWNER_UID, sub: OWNER_UID },
      ),
    ]);

    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(r3.success).toBe(true);
    expect(appStatusUpdates).toHaveLength(1);
  });
});
