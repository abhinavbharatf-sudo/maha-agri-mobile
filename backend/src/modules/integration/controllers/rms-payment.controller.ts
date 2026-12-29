// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 2: RMS Careers Online Payment Controller (/api/v1/integration/rms/payment)
// Supports Cashfree PG (primary) & Razorpay (legacy) with per-route JWT authorization
// ============================================================================

import { Controller, Post, Body, Headers, Req, HttpCode, HttpStatus, UseGuards } from '@nestjs/common';
import { IsString, IsNotEmpty, IsOptional, IsIn, IsUUID } from 'class-validator';
import { RmsPaymentService } from '../services/rms-payment.service';
import { SupabaseJwtAuthGuard, type AuthenticatedSupabaseUser } from '../guards/supabase-jwt-auth.guard';
import { CurrentUser } from '../decorators/current-user.decorator';
import { Public, Roles } from '../../../common/auth-decorators';

export class CreateRmsOrderDto {
  @IsUUID()
  @IsNotEmpty()
  applicationId!: string;

  // Accepted only for legacy payload compatibility; never trusted for ownership
  @IsString()
  @IsOptional()
  candidateId?: string;

  @IsString()
  @IsOptional()
  customerName?: string;

  @IsString()
  @IsOptional()
  customerPhone?: string;

  @IsString()
  @IsOptional()
  customerEmail?: string;

  @IsString()
  @IsOptional()
  @IsIn(['application_fee', 'onboarding_fee'])
  paymentType?: 'application_fee' | 'onboarding_fee';

  @IsString()
  @IsOptional()
  returnUrl?: string;
}

export class VerifyRmsPaymentDto {
  @IsUUID()
  @IsNotEmpty()
  applicationId!: string;

  // Accepted only for legacy payload compatibility; never trusted for ownership
  @IsString()
  @IsOptional()
  candidateId?: string;

  @IsString()
  @IsNotEmpty()
  orderId!: string;

  @IsString()
  @IsOptional()
  paymentId?: string;

  @IsString()
  @IsOptional()
  signature?: string;

  @IsString()
  @IsOptional()
  @IsIn(['application_fee', 'onboarding_fee'])
  paymentType?: 'application_fee' | 'onboarding_fee';
}

export class WaiveRmsPaymentDto {
  @IsUUID()
  @IsNotEmpty()
  applicationId!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;

  @IsString()
  @IsOptional()
  @IsIn(['application_fee', 'onboarding_fee'])
  paymentType?: 'application_fee' | 'onboarding_fee';
}

@Controller('api/v1/integration/rms/payment')
export class RmsPaymentController {
  constructor(private readonly rmsPaymentService: RmsPaymentService) {}

  @Post('waive')
  @Roles('admin', 'super_admin', 'hr', 'hr_manager')
  @UseGuards(SupabaseJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async waivePayment(
    @Body() body: WaiveRmsPaymentDto,
    @CurrentUser() user: AuthenticatedSupabaseUser,
  ) {
    return this.rmsPaymentService.waivePayment({
      applicationId: body.applicationId,
      reason: body.reason,
      paymentType: body.paymentType,
      authUserId: user?.sub || user?.id,
    });
  }

  @Post('orders')
  @UseGuards(SupabaseJwtAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async createOrder(
    @Body() body: CreateRmsOrderDto,
    @CurrentUser() user: AuthenticatedSupabaseUser,
  ) {
    return this.rmsPaymentService.createOrder({
      applicationId: body.applicationId,
      authUserId: user?.sub || user?.id,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      customerEmail: body.customerEmail,
      paymentType: body.paymentType,
      returnUrl: body.returnUrl,
    });
  }

  @Post('verify')
  @UseGuards(SupabaseJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async verifyPayment(
    @Body() body: VerifyRmsPaymentDto,
    @CurrentUser() user: AuthenticatedSupabaseUser,
  ) {
    return this.rmsPaymentService.verifyPayment({
      applicationId: body.applicationId,
      orderId: body.orderId,
      paymentId: body.paymentId,
      signature: body.signature,
      authUserId: user?.sub || user?.id,
      paymentType: body.paymentType,
    });
  }

  // Server-to-server Cashfree / Razorpay webhook authenticated strictly via HMAC signature
  @Post('webhooks')
  @Public()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Body() body: any,
    @Headers() headers: Record<string, string>,
    @Req() req: any,
  ) {
    const rawBody = req?.rawBody
      ? req.rawBody.toString('utf-8')
      : typeof body === 'string'
        ? body
        : JSON.stringify(body ?? {});
    return this.rmsPaymentService.handleWebhook(body, headers, rawBody);
  }
}
