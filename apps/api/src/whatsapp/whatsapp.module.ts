import { Module } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service.js';

/**
 * WhatsApp Business Cloud API delivery (phone OTP). ConfigModule is
 * global; the service is inert until the WHATSAPP_* variables are
 * set (docs/whatsapp-otp.md).
 */
@Module({
  providers: [WhatsAppService],
  exports: [WhatsAppService],
})
export class WhatsAppModule {}
