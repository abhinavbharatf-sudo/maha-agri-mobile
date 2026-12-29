// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// Integration 1: CDAC / Telecom SMS Gateway OTP Adapter (Fallback Provider)
// ============================================================================

import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { IOtpProviderAdapter, OtpSendResult, OtpVerifyResult } from './otp.adapter.interface';

@Injectable()
export class SmsOtpAdapter implements IOtpProviderAdapter {
  readonly providerName = 'CDAC_GOVT_SMS_GATEWAY';

  async sendOtp(_mobileNumber: string, _otp: string): Promise<OtpSendResult> {
    throw new ServiceUnavailableException(
      'SMS OTP channel is permanently disabled; WhatsApp is the exclusive OTP and notification channel.',
    );
  }

  async verifyOtp(_mobileNumber: string, _userProvidedOtp: string): Promise<OtpVerifyResult> {
    throw new ServiceUnavailableException(
      'SMS OTP channel is permanently disabled; WhatsApp is the exclusive OTP and notification channel.',
    );
  }
}
