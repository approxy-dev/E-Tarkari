import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

/** SMTP email delivery (email OTP). ConfigModule is global. */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
