// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 1: OTP Controller (/api/v1/integration/otp)
// ============================================================================

import { Controller, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { OtpVerificationService } from '../services/otp-verification.service';
import { Public, RequireTurnstile } from '../../../common/auth-decorators';

export class SendOtpDto {
  mobileNumber!: string;
}

export class VerifyOtpDto {
  mobileNumber!: string;
  userOtp!: string;
}

@Controller('api/v1/integration/otp')
export class OtpIntegrationController {
  constructor(private readonly otpService: OtpVerificationService) {}

  @Post('send')
  @Public()
  @RequireTurnstile('otp_login')
  @HttpCode(HttpStatus.OK)
  async sendOtp(@Body() body: SendOtpDto) {
    return this.otpService.requestOtp(body.mobileNumber);
  }

  @Post('verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  async verifyOtp(@Body() body: VerifyOtpDto) {
    return this.otpService.verifyOtp(body.mobileNumber, body.userOtp);
  }
}
