import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

/** Email OTP delivery: Brevo HTTPS primary, SMTP fallback. ConfigModule is global. */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
