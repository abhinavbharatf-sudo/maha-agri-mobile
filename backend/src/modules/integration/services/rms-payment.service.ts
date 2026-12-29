// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 2: RMS Careers Online Payment Service (Cashfree Primary / Razorpay Legacy)
// Authoritative pricing from public.rms_job_postings, JWT ownership checks,
// strict timingSafeEqual signatures, and persistent idempotent webhooks
// ============================================================================

import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { RazorpayPaymentAdapter } from '../adapters/payment/razorpay-payment.adapter';
import { CashfreePaymentAdapter } from '../adapters/payment/cashfree-payment.adapter';
import { PlatformNotificationService, NotificationChannel } from '../../platform/services/platform-notification.service';
import { PrismaService } from '../../platform/services/prisma.service';

export type RmsPaymentType = 'application_fee' | 'onboarding_fee';
export type RmsGatewayName = 'cashfree' | 'razorpay';

export interface RmsOrderRecord {
  orderId: string;
  applicationId: string;
  applicationNumber: string;
  candidateId?: string;
  amount: number;
  currency: string;
  gateway: string;
  paymentType: RmsPaymentType;
  status: 'initiated' | 'success' | 'failed';
  candidatePhone?: string;
  candidateName?: string;
  createdAt: string;
}

@Injectable()
export class RmsPaymentService {
  private static readonly MAX_MEMORY_CACHE_ENTRIES = 5000;
  private static readonly EDGE_DISPATCH_TIMEOUT_MS = 8000;
  private readonly logger = new Logger(RmsPaymentService.name);
  private readonly memoryOrders = new Map<string, RmsOrderRecord>();
  private readonly processedPaymentIds = new Set<string>();
  private readonly inFlightSettlements = new Map<string, Promise<any>>();
  private fallbackCashfreeAdapter?: CashfreePaymentAdapter;

  constructor(
    private readonly razorpayAdapter: RazorpayPaymentAdapter,
    private readonly notificationService: PlatformNotificationService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly cashfreeAdapter?: CashfreePaymentAdapter,
  ) {}

  private get cfAdapter(): CashfreePaymentAdapter {
    if (!this.cashfreeAdapter) {
      this.fallbackCashfreeAdapter ??= new CashfreePaymentAdapter();
      return this.fallbackCashfreeAdapter;
    }
    return this.cashfreeAdapter;
  }

  private get activeGateway(): RmsGatewayName {
    const provider = (process.env.PAYMENT_GATEWAY_PROVIDER || '').trim().toUpperCase();
    if (provider === 'RAZORPAY') return 'razorpay';
    if (provider === 'CASHFREE') return 'cashfree';
    if (!process.env.CASHFREE_APP_ID?.trim() && process.env.RAZORPAY_KEY_ID?.trim()) {
      return 'razorpay';
    }
    return 'cashfree';
  }

  private requireCashfreeCredentials(): { appId: string; secretKey: string } {
    const appId = process.env.CASHFREE_APP_ID?.trim();
    const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();
    if (!appId || !secretKey) {
      throw new ServiceUnavailableException('CASHFREE_APP_ID / CASHFREE_SECRET_KEY are not configured on this server.');
    }
    return { appId, secretKey };
  }

  private sanitizeReturnUrl(raw?: string): string | undefined {
    const candidate = raw?.trim();
    if (!candidate) return undefined;
    try {
      const normalizedForParse = candidate.replace(/\{order_id\}/g, 'ORDER_ID_PLACEHOLDER');
      const parsed = new URL(normalizedForParse);
      const isHttps = parsed.protocol === 'https:';
      const isLocalHttp =
        parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (!isHttps && !isLocalHttp) {
        this.logger.warn(`[RmsPaymentService] Rejected unsafe returnUrl protocol/host: ${parsed.origin}`);
        return undefined;
      }
      return candidate;
    } catch {
      this.logger.warn('[RmsPaymentService] Rejected malformed returnUrl');
      return undefined;
    }
  }

  private requireKeyId(): string {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    if (!keyId) {
      throw new ServiceUnavailableException('RAZORPAY_KEY_ID is not configured on this server.');
    }
    return keyId;
  }

  private requireKeySecret(): string {
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keySecret) {
      throw new ServiceUnavailableException('RAZORPAY_KEY_SECRET is not configured on this server.');
    }
    return keySecret;
  }

  private requireWebhookSecret(): string {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!secret) {
      throw new ServiceUnavailableException('RAZORPAY_WEBHOOK_SECRET is not configured on this server.');
    }
    return secret;
  }

  private requireDatabase(): PrismaService {
    if (!this.prisma || !this.prisma.isDbConnected) {
      throw new ServiceUnavailableException('Database connection is required for authoritative payment processing.');
    }
    return this.prisma;
  }

  private timingSafeHexEqual(provided: string, expected: string): boolean {
    const cleanProvided = provided.trim();
    const cleanExpected = expected.trim();
    if (!cleanProvided || cleanProvided.length !== cleanExpected.length) {
      return false;
    }
    try {
      return crypto.timingSafeEqual(
        Buffer.from(cleanProvided, 'utf8'),
        Buffer.from(cleanExpected, 'utf8'),
      );
    } catch {
      return false;
    }
  }

  private async triggerEdgeNotificationDispatch(applicationId: string): Promise<void> {
    const supaUrl = process.env.SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!supaUrl || !serviceKey || !applicationId) return;
    try {
      await fetch(`${supaUrl.replace(/\/$/, '')}/functions/v1/whatsapp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
        },
        body: JSON.stringify({
          action: 'dispatchEntityNotification',
          application_id: applicationId,
        }),
        signal: AbortSignal.timeout(RmsPaymentService.EDGE_DISPATCH_TIMEOUT_MS),
      });
    } catch (err: any) {
      this.logger.warn(`Edge notification dispatch skipped/failed for ${applicationId}: ${err?.message || err}`);
    }
  }

  /**
   * 1. Create secure payment order for a Careers application or onboarding fee.
   * Authoritative fee amount is resolved strictly from PostgreSQL, never from client input.
   * Enforces authenticated candidate ownership via rms_candidate_profiles.user_id.
   */
  async createOrder(params: {
    applicationId: string;
    authUserId?: string;
    candidateId?: string;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    idempotencyKey?: string;
    paymentType?: RmsPaymentType;
    returnUrl?: string;
  }) {
    if (!params.applicationId) {
      throw new BadRequestException('applicationId is required');
    }
    if (!params.authUserId) {
      throw new UnauthorizedException('Authenticated user identity is required to create a payment order.');
    }

    const prisma = this.requireDatabase();
    const gateway = this.activeGateway;
    let rzpKeyId: string | undefined;
    if (gateway === 'cashfree') {
      this.requireCashfreeCredentials();
    } else {
      rzpKeyId = this.requireKeyId();
    }
    const paymentType: RmsPaymentType = params.paymentType === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
    const feeColumn = paymentType === 'onboarding_fee' ? 'j.onboarding_fee_amount' : 'j.application_fee_amount';

    let row: any;
    try {
      const rows: any[] = await prisma.$queryRawUnsafe(
        `
          SELECT a.id, a.application_number, a.status, a.candidate_id,
                 a.fee_exempted,
                 ${feeColumn} AS fee_amount,
                 c.user_id AS candidate_user_id, c.full_name, c.mobile, c.email,
                 l.onboarding_payment_status
          FROM public.rms_applications a
          JOIN public.rms_job_postings j ON j.id = a.job_posting_id
          JOIN public.rms_candidate_profiles c ON c.id = a.candidate_id
          LEFT JOIN public.rms_appointment_letters l
            ON l.application_id = a.id AND l.letter_type = 'provisional'
          WHERE a.id = $1::uuid
          LIMIT 1
        `,
        params.applicationId,
      );
      row = rows?.[0];
    } catch (err: any) {
      this.logger.error(`Database error during createOrder application lookup: ${err.message}`);
      throw new ServiceUnavailableException('Unable to load application payment metadata.');
    }

    if (!row) {
      throw new NotFoundException('Application record not found.');
    }

    if (!row.candidate_user_id || row.candidate_user_id !== params.authUserId) {
      throw new ForbiddenException('Ownership verification failed: Authenticated user does not own this application.');
    }

    const applicationNumber = row.application_number || `APP-${params.applicationId.slice(0, 8)}`;
    const applicationStatus = row.status;
    const candidateMobile = row.mobile || params.customerPhone || '';
    const candidateName = row.full_name || params.customerName || 'Candidate';
    const dbCandidateId = row.candidate_id as string;

    if (paymentType === 'application_fee' && (applicationStatus === 'payment_successful' || applicationStatus === 'completed' || row.fee_exempted === true)) {
      throw new BadRequestException(
        row.fee_exempted === true
          ? `Application ${applicationNumber} has an authorized fee exemption. Payment is not required.`
          : `Application ${applicationNumber} is already paid. Duplicate payment rejected.`,
      );
    }

    if (
      paymentType === 'onboarding_fee' &&
      (row.onboarding_payment_status === 'completed' ||
        row.onboarding_payment_status === 'waived' ||
        row.onboarding_payment_status === 'not_applicable')
    ) {
      throw new BadRequestException(`Onboarding fee for application ${applicationNumber} is already ${row.onboarding_payment_status}.`);
    }

    // Check rms_payments directly for existing paid/waived row of same payment_type
    try {
      const existingPaid: any[] = await prisma.$queryRawUnsafe(
        `
          SELECT id, status FROM public.rms_payments
          WHERE application_id = $1::uuid
            AND payment_type = $2
            AND status IN ('success', 'waived')
          LIMIT 1
        `,
        params.applicationId,
        paymentType,
      );
      if (existingPaid && existingPaid.length > 0) {
        throw new BadRequestException(`${paymentType} for application ${applicationNumber} has already been settled.`);
      }
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      this.logger.error(`Failed checking existing payments: ${err.message}`);
      throw new ServiceUnavailableException('Unable to verify existing payment records.');
    }

    const authoritativeFee = Number(row.fee_amount);
    if (!Number.isFinite(authoritativeFee)) {
      throw new BadRequestException(`Unable to resolve authoritative fee for ${paymentType}.`);
    }
    if (authoritativeFee <= 0) {
      throw new BadRequestException(`Position associated with application ${applicationNumber} requires no ${paymentType.replace('_', ' ')}.`);
    }

    const feeLabel = paymentType === 'onboarding_fee' ? 'Onboarding Verification Fee' : 'Application Processing Fee';
    const order =
      gateway === 'cashfree'
        ? await this.cfAdapter.createOrder({
            amount: authoritativeFee,
            currency: 'INR',
            receipt: applicationNumber,
            allowVariableAmount: true,
            returnUrl: this.sanitizeReturnUrl(params.returnUrl),
            notes: {
              orderNote: `MAHA-AGRI ${feeLabel} — ${applicationNumber}`,
            },
            customerDetails: {
              customerId: params.applicationId,
              customerName: candidateName,
              customerPhone: candidateMobile,
              customerEmail: row.email || params.customerEmail,
            },
          })
        : await this.razorpayAdapter.createOrder({
            amount: authoritativeFee,
            currency: 'INR',
            receipt: applicationNumber,
            customerDetails: {
              customerId: params.applicationId,
              customerName: candidateName,
              customerPhone: candidateMobile,
              customerEmail: row.email || params.customerEmail,
            },
          });

    // Fail-closed persistence of initiated order
    try {
      await prisma.$executeRawUnsafe(
        `
          INSERT INTO public.rms_payments (
            id, application_id, payment_type, amount, currency, fee_label, gateway_order_id, gateway, status, created_at
          ) VALUES (
            gen_random_uuid(), $1::uuid, $2, $3, 'INR', $4, $5, $6, 'initiated', now()
          )
        `,
        params.applicationId,
        paymentType,
        authoritativeFee,
        feeLabel,
        order.orderId,
        gateway,
      );
    } catch (dbErr: any) {
      this.logger.error(`CRITICAL: Failed to persist payment order to database: ${dbErr.message}`);
      throw new ServiceUnavailableException('Payment order creation failed: database persistence error');
    }

    const orderRecord: RmsOrderRecord = {
      orderId: order.orderId,
      applicationId: params.applicationId,
      applicationNumber,
      candidateId: dbCandidateId,
      amount: authoritativeFee,
      currency: 'INR',
      gateway,
      paymentType,
      status: 'initiated',
      candidatePhone: candidateMobile,
      candidateName,
      createdAt: new Date().toISOString(),
    };
    this.cacheOrderRecord(order.orderId, orderRecord);

    this.logger.log(`[RmsPaymentService] Order ${order.orderId} (${gateway.toUpperCase()}) created for ${applicationNumber} (${paymentType}) ₹${authoritativeFee}`);

    return {
      success: true,
      provider: gateway.toUpperCase(),
      orderId: order.orderId,
      amount: authoritativeFee,
      currency: 'INR',
      ...(rzpKeyId ? { keyId: rzpKeyId } : {}),
      ...(order.paymentSessionId ? { paymentSessionId: order.paymentSessionId } : {}),
      ...(order.paymentLink ? { paymentLink: order.paymentLink } : {}),
      ...(order.environment ? { environment: order.environment } : {}),
      applicationId: params.applicationId,
      applicationNumber,
      paymentType,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * 2. Authoritative Server-side Verification of Payment
   * Enforces authenticated candidate ownership & order-to-application binding.
   * - Cashfree: Verifies directly against Cashfree PG API with expected amount & currency
   * - Razorpay: Verifies timing-safe HMAC-SHA256 signature against RAZORPAY_KEY_SECRET
   */
  async verifyPayment(params: {
    applicationId: string;
    orderId: string;
    paymentId?: string;
    signature?: string;
    authUserId?: string;
    paymentType?: RmsPaymentType;
  }) {
    if (!params.applicationId || !params.orderId) {
      throw new BadRequestException('applicationId and orderId are mandatory for verification');
    }
    if (!params.authUserId) {
      throw new UnauthorizedException('Authenticated user identity is required to verify payment.');
    }

    const prisma = this.requireDatabase();

    let ownershipRows: any[];
    try {
      ownershipRows = await prisma.$queryRawUnsafe(
        `
          SELECT a.id, c.user_id AS candidate_user_id,
                 p.id AS payment_row_id, p.payment_type AS db_payment_type,
                 p.status AS payment_row_status, p.gateway AS db_gateway,
                 p.amount AS db_amount, p.gateway_payment_id AS db_payment_id
          FROM public.rms_applications a
          JOIN public.rms_candidate_profiles c ON c.id = a.candidate_id
          LEFT JOIN public.rms_payments p
            ON p.application_id = a.id AND p.gateway_order_id = $2
          WHERE a.id = $1::uuid
          LIMIT 1
        `,
        params.applicationId,
        params.orderId,
      );
    } catch (err: any) {
      this.logger.error(`Database error verifying payment ownership: ${err.message}`);
      throw new ServiceUnavailableException('Unable to validate payment ownership.');
    }

    const row = ownershipRows?.[0];
    if (!row) {
      throw new NotFoundException('Application record not found.');
    }
    if (!row.candidate_user_id || row.candidate_user_id !== params.authUserId) {
      throw new ForbiddenException('Ownership verification failed: Authenticated user does not own this application.');
    }
    if (!row.payment_row_id) {
      throw new BadRequestException('Payment order reference does not belong to the specified application.');
    }

    const resolvedPaymentType: RmsPaymentType =
      row.db_payment_type === 'onboarding_fee' || params.paymentType === 'onboarding_fee'
        ? 'onboarding_fee'
        : 'application_fee';

    if (row.payment_row_status === 'success') {
      return {
        success: true,
        message: 'Payment already verified and settled (idempotent)',
        orderId: params.orderId,
        paymentId: row.db_payment_id || params.paymentId || `CFPAY_${params.orderId}`,
        applicationId: params.applicationId,
        status: resolvedPaymentType === 'onboarding_fee' ? 'onboarding_pending' : 'payment_successful',
      };
    }

    const orderGateway: RmsGatewayName =
      row.db_gateway === 'razorpay'
        ? 'razorpay'
        : row.db_gateway === 'cashfree'
          ? 'cashfree'
          : this.activeGateway;
    if (orderGateway === 'cashfree') {
      this.requireCashfreeCredentials();
      const expectedAmount = Number(row.db_amount);
      const isPaid = await this.cfAdapter.verifyPaymentSignature({
        orderId: params.orderId,
        applicationId: params.applicationId,
        expectedAmount: Number.isFinite(expectedAmount) && expectedAmount > 0 ? expectedAmount : undefined,
      });

      if (!isPaid) {
        const details = await this.cfAdapter.fetchOrderDetails(params.orderId);
        const rawStatus = String(details?.paymentStatus || details?.orderStatus || 'PENDING').toUpperCase();
        if (['FAILED', 'CANCELLED', 'USER_DROPPED', 'TERMINATED', 'EXPIRED'].includes(rawStatus)) {
          await this.recordPaymentFailure({
            applicationId: params.applicationId,
            orderId: params.orderId,
            paymentId: details?.paymentId || params.paymentId || null,
            paymentType: resolvedPaymentType,
            errorDescription: details?.failureReason || `Cashfree payment ${rawStatus.toLowerCase()}`,
          });
          throw new BadRequestException(
            details?.failureReason || `Cashfree payment could not be completed (${rawStatus}).`,
          );
        }
        throw new BadRequestException('Payment is still pending confirmation from Cashfree. Please retry shortly.');
      }

      const details = await this.cfAdapter.fetchOrderDetails(params.orderId);
      const resolvedPaymentId = details?.paymentId || params.paymentId || `CFPAY_${params.orderId}`;

      return this.settlePaymentSuccess({
        applicationId: params.applicationId,
        orderId: params.orderId,
        paymentId: resolvedPaymentId,
        source: 'DIRECT_VERIFY',
        paymentType: resolvedPaymentType,
        gateway: 'cashfree',
      });
    }

    // Legacy Razorpay HMAC-SHA256 verification
    if (!params.paymentId || !params.signature) {
      throw new BadRequestException('paymentId and signature are mandatory for Razorpay verification');
    }
    const keySecret = this.requireKeySecret();
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${params.orderId}|${params.paymentId}`)
      .digest('hex');

    if (!this.timingSafeHexEqual(params.signature, expectedSignature)) {
      this.logger.warn(`[RmsPaymentService] Signature verification FAILED for order ${params.orderId}`);
      throw new BadRequestException('Authoritative Razorpay signature verification failed');
    }

    return this.settlePaymentSuccess({
      applicationId: params.applicationId,
      orderId: params.orderId,
      paymentId: params.paymentId,
      source: 'DIRECT_VERIFY',
      paymentType: resolvedPaymentType,
      gateway: 'razorpay',
    });
  }

  /**
   * 3. Authenticated Webhook Handler (Cashfree Primary / Razorpay Legacy)
   */
  async handleWebhook(body: any, headers: Record<string, string>, rawBody: string) {
    const normalizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers || {})) {
      normalizedHeaders[k.toLowerCase()] = String(v);
    }

    if (normalizedHeaders['x-webhook-signature'] || normalizedHeaders['x-cf-signature']) {
      return this.handleCashfreeWebhook(body, normalizedHeaders, rawBody);
    }

    const rzpSignature = normalizedHeaders['x-razorpay-signature'];
    if (!rzpSignature) {
      throw new BadRequestException('Missing webhook signature header');
    }

    const webhookSecret = this.requireWebhookSecret();
    const payloadRaw = typeof rawBody === 'string' && rawBody.length > 0 ? rawBody : JSON.stringify(body ?? {});
    const expected = crypto.createHmac('sha256', webhookSecret).update(payloadRaw).digest('hex');

    if (!this.timingSafeHexEqual(rzpSignature, expected)) {
      this.logger.warn('[RmsPaymentService] Razorpay webhook signature mismatch');
      throw new BadRequestException('Invalid webhook signature');
    }

    const event = body?.event;
    this.logger.log(`[RmsPaymentService] Razorpay webhook event received: ${event}`);

    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = body?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id || body?.payload?.order?.entity?.id;
      const paymentId = paymentEntity?.id;
      let applicationId: string | undefined = paymentEntity?.notes?.application_id || this.memoryOrders.get(orderId)?.applicationId;
      let paymentType: RmsPaymentType = paymentEntity?.notes?.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';

      if (!orderId || !paymentId) {
        return { status: 'ignored', message: 'Webhook missing order_id or payment_id reference' };
      }

      if (this.prisma?.isDbConnected) {
        const orderRow = await this.lookupPersistedOrder(orderId);
        if (orderRow) {
          if (applicationId && orderRow.application_id !== applicationId) {
            throw new BadRequestException('Webhook application reference does not match persisted order.');
          }
          applicationId = orderRow.application_id;
          paymentType = orderRow.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
        }
      }

      if (!applicationId) {
        return { status: 'ignored', message: 'No matching application reference found for webhook order' };
      }

      return this.settlePaymentSuccess({
        applicationId,
        orderId,
        paymentId,
        source: 'WEBHOOK',
        paymentType,
        gateway: 'razorpay',
      });
    }

    if (event === 'payment.failed') {
      const paymentEntity = body?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id || null;
      const applicationId: string | undefined = paymentEntity?.notes?.application_id || this.memoryOrders.get(orderId)?.applicationId;
      const paymentType: RmsPaymentType = paymentEntity?.notes?.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';

      await this.recordPaymentFailure({
        applicationId,
        orderId,
        paymentId,
        paymentType,
        errorDescription: paymentEntity?.error_description || 'Gateway declined',
      });
      return { status: 'ok', event, processed: true, paymentStatus: 'failed' };
    }

    if (event === 'refund.processed' || event === 'refund.created') {
      const refundEntity = body?.payload?.refund?.entity;
      const paymentId = refundEntity?.payment_id;
      const refundId = refundEntity?.id || null;
      if (this.prisma?.isDbConnected && paymentId) {
        await this.prisma.$executeRawUnsafe(
          `UPDATE public.rms_payments SET status = 'refunded', refunded_at = now(), refund_reference = $2 WHERE gateway_payment_id = $1`,
          paymentId,
          refundId,
        ).catch(() => {});
      }
      return { status: 'ok', event, processed: true, paymentStatus: 'refunded', refundId };
    }

    return { status: 'ok', event, processed: false };
  }

  private async lookupPersistedOrder(orderId: string): Promise<{
    application_id: string;
    payment_type: string;
    amount: number;
    status: string;
  } | null> {
    if (!this.prisma?.isDbConnected || !orderId) return null;
    try {
      const rows: any[] = await this.prisma.$queryRawUnsafe(
        `SELECT application_id, payment_type, amount, status FROM public.rms_payments WHERE gateway_order_id = $1 LIMIT 1`,
        orderId,
      );
      return rows?.[0] || null;
    } catch (err: any) {
      this.logger.error(`Webhook order lookup failed: ${err.message}`);
      throw new ServiceUnavailableException('Unable to validate webhook payment order.');
    }
  }

  private async handleCashfreeWebhook(body: any, normalizedHeaders: Record<string, string>, rawBody: string) {
    this.requireCashfreeCredentials();
    const isValid = await this.cfAdapter.verifyPaymentSignature({
      headers: normalizedHeaders,
      rawBody,
    });
    if (!isValid) {
      this.logger.warn('[RmsPaymentService] Cashfree webhook signature/timestamp verification FAILED');
      throw new BadRequestException('Invalid Cashfree webhook signature');
    }

    const eventType = String(body?.type || body?.event || '').toUpperCase();
    const orderEntity = body?.data?.order || {};
    const paymentEntity = body?.data?.payment || {};
    const orderId = String(orderEntity.order_id || '').trim();
    const cfPaymentId = paymentEntity.cf_payment_id ? String(paymentEntity.cf_payment_id) : '';
    const webhookAmount = Number(orderEntity.order_amount);
    const webhookCurrency = String(orderEntity.order_currency || 'INR').toUpperCase();

    this.logger.log(`[RmsPaymentService] Cashfree webhook received: ${eventType} (order=${orderId || 'none'})`);

    if (!orderId) {
      return { status: 'ignored', message: 'Cashfree webhook missing order_id' };
    }

    const orderRow = await this.lookupPersistedOrder(orderId);
    let applicationId = orderRow?.application_id || this.memoryOrders.get(orderId)?.applicationId;
    const paymentType: RmsPaymentType =
      orderRow?.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';

    if (!applicationId) {
      return { status: 'ignored', message: 'No matching RMS payment order found for webhook' };
    }

    if (eventType === 'PAYMENT_SUCCESS_WEBHOOK') {
      if (orderRow) {
        const expectedAmount = Number(orderRow.amount);
        if (!Number.isFinite(webhookAmount) || Math.abs(webhookAmount - expectedAmount) > 0.001 || webhookCurrency !== 'INR') {
          this.logger.error(
            `[RmsPaymentService] Cashfree webhook amount/currency mismatch for ${orderId}: expected ₹${expectedAmount} INR, got ₹${webhookAmount} ${webhookCurrency}`,
          );
          throw new BadRequestException('Webhook order amount or currency mismatch.');
        }
      }
      return this.settlePaymentSuccess({
        applicationId,
        orderId,
        paymentId: cfPaymentId || `CFPAY_${orderId}`,
        source: 'WEBHOOK',
        paymentType,
        gateway: 'cashfree',
      });
    }

    if (eventType === 'PAYMENT_FAILED_WEBHOOK' || eventType === 'PAYMENT_USER_DROPPED_WEBHOOK') {
      const errorDesc =
        paymentEntity?.error_details?.error_description ||
        paymentEntity?.payment_message ||
        'Cashfree payment failed or dropped';
      await this.recordPaymentFailure({
        applicationId,
        orderId,
        paymentId: cfPaymentId || null,
        paymentType,
        errorDescription: errorDesc,
      });
      return { status: 'ok', event: eventType, processed: true, paymentStatus: 'failed' };
    }

    if (eventType === 'REFUND_STATUS_WEBHOOK') {
      const refundEntity = body?.data?.refund || {};
      const refundStatus = String(refundEntity.refund_status || '').toUpperCase();
      if (this.prisma?.isDbConnected && cfPaymentId && refundStatus === 'SUCCESS') {
        await this.prisma.$executeRawUnsafe(
          `UPDATE public.rms_payments SET status = 'refunded', refunded_at = now(), refund_reference = $2 WHERE gateway_payment_id = $1`,
          cfPaymentId,
          refundEntity.cf_refund_id ? String(refundEntity.cf_refund_id) : null,
        ).catch(() => {});
      }
      return { status: 'ok', event: eventType, processed: true };
    }

    return { status: 'ok', event: eventType, processed: false };
  }

  private async recordPaymentFailure(params: {
    applicationId?: string;
    orderId?: string;
    paymentId: string | null;
    paymentType: RmsPaymentType;
    errorDescription: string;
  }) {
    if (!this.prisma?.isDbConnected || !params.orderId) return;

    const orderRow = await this.lookupPersistedOrder(params.orderId).catch(() => null);
    if (orderRow) {
      if (orderRow.status === 'success' || orderRow.status === 'waived') {
        return;
      }
      params.applicationId = orderRow.application_id;
      params.paymentType = orderRow.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
    }

    await this.prisma.$executeRawUnsafe(
      `UPDATE public.rms_payments SET status = 'failed', gateway_payment_id = COALESCE($2, gateway_payment_id) WHERE gateway_order_id = $1 AND status IN ('pending', 'initiated')`,
      params.orderId,
      params.paymentId,
    ).catch(() => {});

    if (params.applicationId && params.paymentType === 'application_fee') {
      await this.prisma.$executeRawUnsafe(
        `UPDATE public.rms_applications SET status = 'payment_failed', updated_at = now() WHERE id = $1::uuid AND status = 'payment_pending'`,
        params.applicationId,
      ).catch(() => {});

      await this.prisma.$executeRawUnsafe(
        `INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, notes, changed_at) VALUES ($1::uuid, 'payment_pending', 'payment_failed', $2, now())`,
        params.applicationId,
        `Payment failed (${params.errorDescription})`,
      ).catch(() => {});

      const failCand = (await this.prisma.$queryRawUnsafe(
        `
          SELECT a.application_number, cp.full_name, cp.mobile, j.title AS job_title
          FROM public.rms_applications a
          JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
          LEFT JOIN public.rms_job_postings j ON j.id = a.job_posting_id
          WHERE a.id = $1::uuid
          LIMIT 1
        `,
        params.applicationId,
      ).catch(() => [])) as any[];
      const fc = failCand?.[0];
      if (fc?.mobile) {
        const failRef = params.paymentId || params.orderId || `FAIL-${params.applicationId.slice(0, 8)}`;
        await this.prisma.$executeRawUnsafe(
          `
            INSERT INTO public.rms_notification_queue (
              entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
            ) VALUES (
              'rms_applications', $1, 'payment_failed', $2, '05_mode_ab_payment_failed_notification',
              $3::jsonb, now(), $4
            ) ON CONFLICT (idempotency_key) DO NOTHING
          `,
          params.applicationId,
          fc.mobile,
          JSON.stringify({
            candidate_name: fc.full_name || 'Candidate',
            job_title: fc.job_title || 'Recruitment Position',
            application_number: fc.application_number || 'N/A',
            transaction_ref: failRef,
            transaction_date: new Date().toISOString(),
          }),
          `pay_failed_${failRef}`,
        ).catch(() => {});
        this.triggerEdgeNotificationDispatch(params.applicationId).catch(() => {});
      }
    }
  }

  /**
   * 4. Authorized Admin Fee Waiver (delegates strictly to RBAC-verified server PostgreSQL state)
   */
  async waivePayment(params: {
    applicationId: string;
    paymentType?: RmsPaymentType;
    reason: string;
    authUserId?: string;
  }) {
    if (!params.authUserId) {
      throw new UnauthorizedException('Authenticated Admin session is required.');
    }
    if (!params.reason || !params.reason.trim()) {
      throw new BadRequestException('A non-empty waiver reason is required.');
    }

    const prisma = this.requireDatabase();
    const roleRows: any[] = await prisma.$queryRawUnsafe(
      `
        SELECT r.key FROM public.profiles p
        JOIN public.rbac_roles r ON r.id = p.role_id
        WHERE p.id = $1::uuid AND p.is_active = true AND r.key IN ('admin', 'super_admin', 'hr', 'hr_manager')
        LIMIT 1
      `,
      params.authUserId,
    );
    if (!roleRows || roleRows.length === 0) {
      throw new ForbiddenException('Activated HR or Admin role is required to grant fee exemptions.');
    }

    const pType: RmsPaymentType = params.paymentType === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
    const appRows: any[] = await prisma.$queryRawUnsafe(
      `
        SELECT a.id, a.candidate_id, a.job_posting_id, a.status,
               COALESCE(j.application_fee_amount, 0) AS app_fee,
               COALESCE(j.onboarding_fee_amount, 0) AS onb_fee
        FROM public.rms_applications a
        JOIN public.rms_job_postings j ON j.id = a.job_posting_id
        WHERE a.id = $1::uuid LIMIT 1
      `,
      params.applicationId,
    );
    if (!appRows?.[0]) {
      throw new NotFoundException('Application not found.');
    }
    const feeAmt = Number(pType === 'application_fee' ? appRows[0].app_fee : appRows[0].onb_fee);
    if (feeAmt <= 0) {
      throw new BadRequestException('No fee applies to this position.');
    }

    const existingPaid: any[] = await prisma.$queryRawUnsafe(
      `SELECT id, status FROM public.rms_payments WHERE application_id = $1::uuid AND payment_type = $2 AND status IN ('success', 'waived') LIMIT 1`,
      params.applicationId,
      pType,
    );
    if (existingPaid?.[0]?.status === 'success') {
      throw new BadRequestException('Fee is already settled as paid.');
    }

    const executeWaiver = async (tx: any) => {
      await tx.$executeRawUnsafe(
        `
          INSERT INTO public.rms_payments (
            application_id, payment_type, amount, currency, fee_label, gateway,
            status, waived_by, waived_reason, waived_at, completed_at
          ) VALUES (
            $1::uuid, $2, $3, 'INR', $4, 'manual', 'waived', $5::uuid, $6, now(), now()
          )
        `,
        params.applicationId,
        pType,
        feeAmt,
        pType === 'application_fee' ? 'Application Fee (Waived)' : 'Onboarding Fee (Waived)',
        params.authUserId,
        params.reason.trim(),
      );

      if (pType === 'application_fee') {
        await tx.$executeRawUnsafe(
          `
            UPDATE public.rms_applications
            SET fee_exempted = true, fee_exemption_reason = $2, fee_exempted_by = $3::uuid, fee_exempted_at = now(),
                status = CASE WHEN status IN ('payment_pending', 'payment_failed') THEN 'submitted' ELSE status END,
                updated_at = now()
            WHERE id = $1::uuid
          `,
          params.applicationId,
          params.reason.trim(),
          params.authUserId,
        );
        await tx.$executeRawUnsafe(
          `
            UPDATE public.rms_notification_queue
            SET status = 'cancelled', last_error = 'Fee waived by Admin', processed_at = now()
            WHERE entity_id = $1 AND status = 'pending'
              AND (event_key = 'payment_pending_reminder' OR template_key = '03_mode_ab_payment_pending_reminder')
          `,
          params.applicationId,
        );
      } else {
        await tx.$executeRawUnsafe(
          `UPDATE public.rms_appointment_letters SET onboarding_payment_status = 'waived' WHERE application_id = $1::uuid`,
          params.applicationId,
        );
      }

      await tx.$executeRawUnsafe(
        `
          INSERT INTO public.rms_fee_waiver_audit (
            application_id, candidate_id, job_posting_id, payment_type, original_amount,
            old_status, new_status, waived_by, waived_at, reason
          ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, 'waived', $7::uuid, now(), $8)
        `,
        params.applicationId,
        appRows[0].candidate_id,
        appRows[0].job_posting_id,
        pType,
        feeAmt,
        appRows[0].status,
        params.authUserId,
        params.reason.trim(),
      );
    };

    if (typeof prisma.$transaction === 'function') {
      await prisma.$transaction(executeWaiver);
    } else {
      await executeWaiver(prisma);
    }

    if (pType === 'application_fee') {
      const waivedCand = (await prisma.$queryRawUnsafe(
        `
          SELECT a.application_number,
                 COALESCE(a.effective_workflow_mode, j.interview_workflow_mode, 'hr_screening') AS effective_workflow_mode,
                 cp.full_name, cp.mobile, j.title AS job_title
          FROM public.rms_applications a
          JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
          LEFT JOIN public.rms_job_postings j ON j.id = a.job_posting_id
          WHERE a.id = $1::uuid
          LIMIT 1
        `,
        params.applicationId,
      ).catch(() => [])) as any[];
      const wc = waivedCand?.[0];
      if (wc?.mobile && wc?.effective_workflow_mode === 'hr_screening') {
        await prisma.$executeRawUnsafe(
          `
            INSERT INTO public.rms_notification_queue (
              entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
            ) VALUES (
              'rms_applications', $1, 'application_under_review', $2, '02_mode_b_application_under_review',
              $3::jsonb, now(), $4
            ) ON CONFLICT (idempotency_key) DO NOTHING
          `,
          params.applicationId,
          wc.mobile,
          JSON.stringify({
            candidate_name: wc.full_name || 'Candidate',
            job_title: wc.job_title || 'Recruitment Position',
            application_number: wc.application_number || 'N/A',
          }),
          `app_under_review_${params.applicationId}`,
        ).catch(() => {});
        this.triggerEdgeNotificationDispatch(params.applicationId).catch(() => {});
      }
    }

    return {
      success: true,
      applicationId: params.applicationId,
      paymentType: pType,
      status: 'waived',
      message: 'Fee waiver recorded and audited successfully.',
    };
  }

  private cacheOrderRecord(orderId: string, record: RmsOrderRecord): void {
    if (!this.memoryOrders.has(orderId) && this.memoryOrders.size >= RmsPaymentService.MAX_MEMORY_CACHE_ENTRIES) {
      const oldestKey = this.memoryOrders.keys().next().value;
      if (oldestKey !== undefined) {
        this.memoryOrders.delete(oldestKey);
      }
    }
    this.memoryOrders.set(orderId, record);
  }

  private markPaymentProcessed(paymentId: string): void {
    if (!this.processedPaymentIds.has(paymentId) && this.processedPaymentIds.size >= RmsPaymentService.MAX_MEMORY_CACHE_ENTRIES) {
      const oldestId = this.processedPaymentIds.values().next().value;
      if (oldestId !== undefined) {
        this.processedPaymentIds.delete(oldestId);
      }
    }
    this.processedPaymentIds.add(paymentId);
  }

  /**
   * Internal authoritative settlement transition with persistent idempotency and atomic TX.
   */
  private async settlePaymentSuccess(params: {
    applicationId: string;
    orderId: string;
    paymentId: string;
    source: 'DIRECT_VERIFY' | 'WEBHOOK';
    paymentType: RmsPaymentType;
    gateway?: RmsGatewayName;
  }) {
    const gatewayLabel = params.gateway === 'razorpay' ? 'Razorpay' : 'Cashfree';
    if (this.processedPaymentIds.has(params.paymentId)) {
      this.logger.log(`[RmsPaymentService] Duplicate/replay callback detected for paymentId ${params.paymentId}.`);
      return {
        success: true,
        message: 'Payment already processed and settled (idempotent)',
        paymentId: params.paymentId,
        status: params.paymentType === 'onboarding_fee' ? 'onboarding_pending' : 'payment_successful',
      };
    }

    const existingFlight = this.inFlightSettlements.get(params.paymentId);
    if (existingFlight) {
      return existingFlight;
    }

    const settlementPromise = this.executeSettlePaymentSuccess(params, gatewayLabel).finally(() => {
      this.inFlightSettlements.delete(params.paymentId);
    });
    this.inFlightSettlements.set(params.paymentId, settlementPromise);
    return settlementPromise;
  }

  private async executeSettlePaymentSuccess(
    params: {
      applicationId: string;
      orderId: string;
      paymentId: string;
      source: 'DIRECT_VERIFY' | 'WEBHOOK';
      paymentType: RmsPaymentType;
      gateway?: RmsGatewayName;
    },
    gatewayLabel: string,
  ) {
    const prisma = this.requireDatabase();

    try {
      const existingTxn: any[] = await prisma.$queryRawUnsafe(
        `
          SELECT id, status, application_id, payment_type FROM public.rms_payments
          WHERE gateway_payment_id = $1 OR (gateway_order_id = $2 AND status = 'success')
          LIMIT 1
        `,
        params.paymentId,
        params.orderId,
      );

      if (existingTxn && existingTxn.length > 0 && existingTxn[0].status === 'success') {
        this.markPaymentProcessed(params.paymentId);
        return {
          success: true,
          message: 'Payment already processed and settled in database (persistent idempotent)',
          paymentId: params.paymentId,
          status: existingTxn[0].payment_type === 'onboarding_fee' ? 'onboarding_pending' : 'payment_successful',
        };
      }
    } catch (err: any) {
      this.logger.error(`Failed checking persistent idempotency: ${err.message}`);
      throw new ServiceUnavailableException('Unable to verify payment idempotency state.');
    }

    const memoryOrder = this.memoryOrders.get(params.orderId);
    const paymentType = params.paymentType;
    const targetAppStatus = paymentType === 'onboarding_fee' ? 'onboarding_pending' : 'payment_successful';
    const statusLogNote = `Fee payment verified via ${gatewayLabel} (${paymentType.replace('_', ' ')}) (${params.source})`;

    try {
      const executeTransaction = async (tx: any) => {
        await tx.$executeRawUnsafe(
          `
            UPDATE public.rms_payments
            SET status = 'success', gateway_payment_id = $1, completed_at = now()
            WHERE application_id = $2::uuid
              AND payment_type = $4
              AND (gateway_order_id = $3 OR (gateway_order_id IS NULL AND status IN ('pending', 'initiated')))
          `,
          params.paymentId,
          params.applicationId,
          params.orderId,
          paymentType,
        );

        if (paymentType === 'onboarding_fee') {
          await tx.$executeRawUnsafe(
            `
              UPDATE public.rms_appointment_letters
              SET onboarding_payment_status = 'completed'
              WHERE application_id = $1::uuid AND letter_type = 'provisional'
            `,
            params.applicationId,
          );
        } else {
          await tx.$executeRawUnsafe(
            `
              UPDATE public.rms_applications
              SET status = 'payment_successful', last_status_change_at = now(), updated_at = now()
              WHERE id = $1::uuid
            `,
            params.applicationId,
          );
        }

        await tx.$executeRawUnsafe(
          `
            INSERT INTO public.rms_application_status_log (application_id, to_status, notes, changed_at)
            VALUES ($1::uuid, $2, $3, now())
          `,
          params.applicationId,
          targetAppStatus,
          statusLogNote,
        );
      };

      if (typeof prisma.$transaction === 'function') {
        await prisma.$transaction(executeTransaction);
      } else {
        await executeTransaction(prisma);
      }
    } catch (dbErr: any) {
      this.logger.error(`CRITICAL: Database transaction failed during payment settlement: ${dbErr.message}`);
      throw new ServiceUnavailableException('Payment settlement failed: database transaction error');
    }

    this.markPaymentProcessed(params.paymentId);
    if (memoryOrder) {
      memoryOrder.status = 'success';
    }

    let phone = memoryOrder?.candidatePhone;
    let candName = memoryOrder?.candidateName || 'Candidate';
    let appNum = memoryOrder?.applicationNumber || '';
    let settledAmt = memoryOrder?.amount ?? '';
    let jobTitle = 'Recruitment Position';
    let workflowMode = '';

    const dbCand = (await prisma.$queryRawUnsafe(
      `
        SELECT a.application_number,
               COALESCE(a.effective_workflow_mode, j.interview_workflow_mode, 'hr_screening') AS effective_workflow_mode,
               cp.full_name, cp.mobile,
               p.amount,
               j.title AS job_title
        FROM public.rms_applications a
        JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
        LEFT JOIN public.rms_job_postings j ON j.id = a.job_posting_id
        LEFT JOIN public.rms_payments p ON p.application_id = a.id AND p.gateway_order_id = $2
        WHERE a.id = $1::uuid
        LIMIT 1
      `,
      params.applicationId,
      params.orderId,
    ).catch(() => [])) as any[];
    if (dbCand?.[0]) {
      phone = phone || dbCand[0].mobile || undefined;
      candName = dbCand[0].full_name || candName;
      appNum = dbCand[0].application_number || appNum;
      settledAmt = dbCand[0].amount ?? settledAmt;
      jobTitle = dbCand[0].job_title || jobTitle;
      workflowMode = dbCand[0].effective_workflow_mode || '';
    }

    const feeLabel = paymentType === 'onboarding_fee' ? 'Onboarding Verification Fee' : 'Application Fee';
    const nextStep =
      paymentType === 'onboarding_fee'
        ? 'Training allocation can now proceed.'
        : 'Check your Candidate Dashboard for screening progress and interview scheduling updates.';

    if (phone) {
      await prisma.$executeRawUnsafe(
        `
          UPDATE public.rms_notification_queue
          SET status = 'cancelled', last_error = 'Payment completed', processed_at = now()
          WHERE entity_id = $1 AND status = 'pending'
            AND (event_key = 'payment_pending_reminder' OR template_key = '03_mode_ab_payment_pending_reminder')
        `,
        params.applicationId,
      ).catch(() => {});

      await prisma.$executeRawUnsafe(
        `
          INSERT INTO public.rms_notification_queue (
            entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
          ) VALUES (
            'rms_applications', $1, $2, $3, '04_mode_ab_payment_successful_confirmation',
            $4::jsonb, now(), $5
          ) ON CONFLICT (idempotency_key) DO NOTHING
        `,
        params.applicationId,
        paymentType === 'onboarding_fee' ? 'onboarding_fee_paid' : 'application_fee_paid',
        phone,
        JSON.stringify({
          candidate_name: candName,
          job_title: jobTitle,
          application_number: appNum,
          amount: settledAmt,
          payment_id: params.paymentId,
          payment_date: new Date().toISOString(),
        }),
        `pay_confirm_${params.paymentId}`,
      ).catch(() => {});

      if (paymentType === 'application_fee' && workflowMode === 'hr_screening') {
        await prisma.$executeRawUnsafe(
          `
            INSERT INTO public.rms_notification_queue (
              entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
            ) VALUES (
              'rms_applications', $1, 'application_under_review', $2, '02_mode_b_application_under_review',
              $3::jsonb, now() + interval '2 seconds', $4
            ) ON CONFLICT (idempotency_key) DO NOTHING
          `,
          params.applicationId,
          phone,
          JSON.stringify({
            candidate_name: candName,
            job_title: jobTitle,
            application_number: appNum,
          }),
          `app_under_review_${params.applicationId}`,
        ).catch(() => {});
      }

      this.triggerEdgeNotificationDispatch(params.applicationId).catch(() => {});

      try {
        await this.notificationService.dispatchNotification({
          channel: NotificationChannel.WHATSAPP,
          recipient: phone,
          messageText: `Dear ${candName}, your ${feeLabel} of ₹${settledAmt} for Application ${appNum} has been received successfully via ${gatewayLabel} (Ref: ${params.paymentId}). ${nextStep}`,
          templateId: '04_mode_ab_payment_successful_confirmation',
        });
      } catch (notifErr: any) {
        this.logger.warn(`Failed to dispatch WhatsApp ${feeLabel} confirmation: ${notifErr.message}`);
      }
    }

    return {
      success: true,
      message: `${feeLabel} successfully verified and settled`,
      orderId: params.orderId,
      paymentId: params.paymentId,
      applicationId: params.applicationId,
      status: targetAppStatus,
      timestamp: new Date().toISOString(),
    };
  }

  getOrder(orderId: string): RmsOrderRecord | undefined {
    return this.memoryOrders.get(orderId);
  }

  resetTestingStore() {
    this.memoryOrders.clear();
    this.processedPaymentIds.clear();
    this.inFlightSettlements.clear();
  }
}
