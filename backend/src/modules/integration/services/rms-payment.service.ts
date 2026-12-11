// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 2: RMS Careers Razorpay Online Payment Service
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
import { PlatformNotificationService, NotificationChannel } from '../../platform/services/platform-notification.service';
import { PrismaService } from '../../platform/services/prisma.service';

export type RmsPaymentType = 'application_fee' | 'onboarding_fee';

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
  private readonly logger = new Logger(RmsPaymentService.name);
  private readonly memoryOrders = new Map<string, RmsOrderRecord>();
  private readonly processedPaymentIds = new Set<string>();

  constructor(
    private readonly razorpayAdapter: RazorpayPaymentAdapter,
    private readonly notificationService: PlatformNotificationService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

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
  }) {
    if (!params.applicationId) {
      throw new BadRequestException('applicationId is required');
    }
    if (!params.authUserId) {
      throw new UnauthorizedException('Authenticated user identity is required to create a payment order.');
    }

    const prisma = this.requireDatabase();
    const keyId = this.requireKeyId();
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

    const order = await this.razorpayAdapter.createOrder({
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

    const feeLabel = paymentType === 'onboarding_fee' ? 'Onboarding Verification Fee' : 'Application Processing Fee';

    // Fail-closed persistence of initiated order
    try {
      await prisma.$executeRawUnsafe(
        `
          INSERT INTO public.rms_payments (
            id, application_id, payment_type, amount, currency, fee_label, gateway, gateway_order_id, status, created_at
          ) VALUES (
            gen_random_uuid(), $1::uuid, $2, $3, 'INR', $4, 'razorpay', $5, 'initiated', now()
          )
        `,
        params.applicationId,
        paymentType,
        authoritativeFee,
        feeLabel,
        order.orderId,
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
      gateway: 'razorpay',
      paymentType,
      status: 'initiated',
      candidatePhone: candidateMobile,
      candidateName,
      createdAt: new Date().toISOString(),
    };
    this.memoryOrders.set(order.orderId, orderRecord);

    this.logger.log(`[RmsPaymentService] Order ${order.orderId} created for ${applicationNumber} (${paymentType}) ₹${authoritativeFee}`);

    return {
      success: true,
      orderId: order.orderId,
      amount: authoritativeFee,
      currency: 'INR',
      keyId,
      applicationId: params.applicationId,
      applicationNumber,
      paymentType,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * 2. Authoritative Server-side Verification of Payment Signature
   * Enforces authenticated candidate ownership, order-to-application binding,
   * and strict timing-safe HMAC-SHA256 verification (zero bypasses).
   */
  async verifyPayment(params: {
    applicationId: string;
    orderId: string;
    paymentId: string;
    signature: string;
    authUserId?: string;
    paymentType?: RmsPaymentType;
  }) {
    if (!params.applicationId || !params.orderId || !params.paymentId || !params.signature) {
      throw new BadRequestException('applicationId, orderId, paymentId and signature are mandatory for verification');
    }
    if (!params.authUserId) {
      throw new UnauthorizedException('Authenticated user identity is required to verify payment.');
    }

    const prisma = this.requireDatabase();
    const keySecret = this.requireKeySecret();

    let ownershipRows: any[];
    try {
      ownershipRows = await prisma.$queryRawUnsafe(
        `
          SELECT a.id, c.user_id AS candidate_user_id,
                 p.id AS payment_row_id, p.payment_type AS db_payment_type, p.status AS payment_row_status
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
    });
  }

  /**
   * 3. Authenticated Razorpay Webhook Handler
   * Strictly validates x-razorpay-signature via timingSafeEqual against RAZORPAY_WEBHOOK_SECRET.
   */
  async handleWebhook(body: any, headers: Record<string, string>, rawBody: string) {
    const webhookSecret = this.requireWebhookSecret();
    const signature = headers?.['x-razorpay-signature'] || headers?.['X-Razorpay-Signature'];

    if (!signature || typeof signature !== 'string') {
      throw new BadRequestException('Missing x-razorpay-signature header');
    }

    const payloadRaw = typeof rawBody === 'string' && rawBody.length > 0 ? rawBody : JSON.stringify(body ?? {});
    const expected = crypto.createHmac('sha256', webhookSecret).update(payloadRaw).digest('hex');

    if (!this.timingSafeHexEqual(signature, expected)) {
      this.logger.warn('[RmsPaymentService] Webhook signature mismatch');
      throw new BadRequestException('Invalid webhook signature');
    }

    const event = body?.event;
    this.logger.log(`[RmsPaymentService] Webhook event received: ${event}`);

    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = body?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id || body?.payload?.order?.entity?.id;
      const paymentId = paymentEntity?.id;
      let applicationId: string | undefined = paymentEntity?.notes?.application_id || this.memoryOrders.get(orderId)?.applicationId;
      let paymentType: RmsPaymentType = paymentEntity?.notes?.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';

      if (!orderId || !paymentId) {
        return { status: 'ignored', message: 'Webhook missing order_id or payment_id reference' };
      }

      // Bind webhook orderId to persisted rms_payments row when DB connected
      if (this.prisma?.isDbConnected) {
        try {
          const orderRows: any[] = await this.prisma.$queryRawUnsafe(
            `
              SELECT application_id, payment_type FROM public.rms_payments
              WHERE gateway_order_id = $1
              LIMIT 1
            `,
            orderId,
          );
          if (orderRows && orderRows.length > 0) {
            if (applicationId && orderRows[0].application_id !== applicationId) {
              throw new BadRequestException('Webhook application reference does not match persisted order.');
            }
            applicationId = orderRows[0].application_id;
            paymentType = orderRows[0].payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
          }
        } catch (err: any) {
          if (err instanceof BadRequestException) throw err;
          this.logger.error(`Webhook order lookup failed: ${err.message}`);
          throw new ServiceUnavailableException('Unable to validate webhook payment order.');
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
      });
    }

    if (event === 'payment.failed') {
      const paymentEntity = body?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id || null;
      let applicationId: string | undefined = paymentEntity?.notes?.application_id || this.memoryOrders.get(orderId)?.applicationId;
      let paymentType: RmsPaymentType = paymentEntity?.notes?.payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';

      if (this.prisma?.isDbConnected && orderId) {
        const orderRows = (await this.prisma.$queryRawUnsafe(
          `SELECT application_id, payment_type, status FROM public.rms_payments WHERE gateway_order_id = $1 LIMIT 1`,
          orderId,
        ).catch(() => [])) as any[];
        if (orderRows?.[0]) {
          if (orderRows[0].status === 'success' || orderRows[0].status === 'waived') {
            return { status: 'ignored', message: 'Payment already settled successfully; failed webhook ignored.' };
          }
          applicationId = orderRows[0].application_id;
          paymentType = orderRows[0].payment_type === 'onboarding_fee' ? 'onboarding_fee' : 'application_fee';
        }
        await this.prisma.$executeRawUnsafe(
          `UPDATE public.rms_payments SET status = 'failed', gateway_payment_id = COALESCE($2, gateway_payment_id) WHERE gateway_order_id = $1 AND status IN ('pending', 'initiated')`,
          orderId,
          paymentId,
        ).catch(() => {});
        if (applicationId && paymentType === 'application_fee') {
          await this.prisma.$executeRawUnsafe(
            `UPDATE public.rms_applications SET status = 'payment_failed', updated_at = now() WHERE id = $1::uuid AND status = 'payment_pending'`,
            applicationId,
          ).catch(() => {});
          await this.prisma.$executeRawUnsafe(
            `INSERT INTO public.rms_application_status_log (application_id, from_status, to_status, notes, changed_at) VALUES ($1::uuid, 'payment_pending', 'payment_failed', $2, now())`,
            applicationId,
            `Payment failed via webhook (${paymentEntity?.error_description || 'Gateway declined'})`,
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
            applicationId,
          ).catch(() => [])) as any[];
          const fc = failCand?.[0];
          if (fc?.mobile) {
            const failRef = paymentId || orderId || `FAIL-${applicationId.slice(0, 8)}`;
            await this.prisma.$executeRawUnsafe(
              `
                INSERT INTO public.rms_notification_queue (
                  entity_type, entity_id, event_key, recipient_mobile, template_key, payload, scheduled_for, idempotency_key
                ) VALUES (
                  'rms_applications', $1, 'payment_failed', $2, '05_mode_ab_payment_failed_notification',
                  $3::jsonb, now(), $4
                ) ON CONFLICT (idempotency_key) DO NOTHING
              `,
              applicationId,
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
            this.triggerEdgeNotificationDispatch(applicationId).catch(() => {});
          }
        }
      }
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

  /**
   * Internal authoritative settlement transition with persistent idempotency and atomic TX.
   */
  private async settlePaymentSuccess(params: {
    applicationId: string;
    orderId: string;
    paymentId: string;
    source: 'DIRECT_VERIFY' | 'WEBHOOK';
    paymentType: RmsPaymentType;
  }) {
    if (this.processedPaymentIds.has(params.paymentId)) {
      this.logger.log(`[RmsPaymentService] Duplicate/replay callback detected for paymentId ${params.paymentId}.`);
      return {
        success: true,
        message: 'Payment already processed and settled (idempotent)',
        paymentId: params.paymentId,
        status: params.paymentType === 'onboarding_fee' ? 'onboarding_pending' : 'payment_successful',
      };
    }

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
        this.processedPaymentIds.add(params.paymentId);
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
    const statusLogNote = `Fee payment verified via Razorpay (${paymentType.replace('_', ' ')}) (${params.source})`;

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
              SET onboarding_payment_status = 'completed', updated_at = now()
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

    this.processedPaymentIds.add(params.paymentId);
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
          messageText: `Dear ${candName}, your ${feeLabel} of ₹${settledAmt} for Application ${appNum} has been received successfully via Razorpay (Ref: ${params.paymentId}). ${nextStep}`,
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
  }
}
