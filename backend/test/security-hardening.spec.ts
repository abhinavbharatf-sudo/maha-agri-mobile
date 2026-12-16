import { BadRequestException } from '@nestjs/common';
import { LocalStorageProvider } from '../src/modules/integration/adapters/storage/local-storage.adapter';
import { OtpVerificationService } from '../src/modules/integration/services/otp-verification.service';
import { WhatsAppOtpAdapter } from '../src/modules/integration/adapters/otp/whatsapp-otp.adapter';
import { SmsOtpAdapter } from '../src/modules/integration/adapters/otp/sms-otp.adapter';

describe('Security Hardening Verification', () => {
  describe('LocalStorageProvider path traversal & signed URL checks', () => {
    it('rejects directory traversal attempts in uploadFile, deleteFile, and generateExpiringUrl', async () => {
      const provider = new LocalStorageProvider();

      await expect(
        provider.uploadFile({
          folder: '../../etc',
          filename: 'passwd',
          buffer: Buffer.from('bad'),
          mimeType: 'text/plain',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(provider.deleteFile('../../outside.txt')).rejects.toThrow(BadRequestException);
      await expect(provider.generateExpiringUrl('../secret.key', 60)).rejects.toThrow(BadRequestException);
    });

    it('issues HMAC-signed expiring URLs with expires & sig parameters for valid vault paths', async () => {
      const provider = new LocalStorageProvider();
      const url = await provider.generateExpiringUrl('documents/test-file.pdf', 120);
      expect(url).toContain('http://localhost:4000/vault/documents/test-file.pdf?');
      expect(url).toMatch(/expires=\d+&sig=[a-f0-9]{64}$/);
    });
  });

  describe('OtpVerificationService hardened OTP handling', () => {
    it('suppresses demoOtp outside NODE_ENV=test', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'staging';
        const service = new OtpVerificationService(new WhatsAppOtpAdapter(), new SmsOtpAdapter());
        const res = await service.requestOtp('9876543210');
        expect(res.data.demoOtp).toBeUndefined();
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
    });
  });
});
