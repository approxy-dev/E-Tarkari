import { Module } from '@nestjs/common';
import { SmsModule } from '../sms/sms.module.js';
import { MailModule } from '../mail/mail.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { OtpRepository } from './otp.repository.js';
import { OtpService } from './otp.service.js';

/**
 * The OTP lifecycle.
 *
 * ## Why there is no controller here
 *
 * T2.10's acceptance list is entirely about `OtpService` against a real
 * database: the cooldown, the caps, the attempt spend, the parallel verify. The
 * HTTP surface belongs to T2.12, and it cannot be written yet honestly — `verify`
 * returns `{ ok: true }`, and the endpoint the spec describes returns a session.
 * Publishing a public route that verifies a code and then hands back nothing
 * would be a broken contract in the API document, and the documented set is
 * compared against the served set on every boot.
 *
 * ## Why the module exists at all
 *
 * So the service is a provider in the real graph rather than something only the
 * tests construct. `module-graph` boots this module, which is what catches the
 * `import type` DI failure — and both `OtpService` and `OtpRepository` inject
 * classes, so that failure is plausible here.
 *
 * `DbModule` and `CacheModule` are global, so they are not imported; `SmsModule`
 * is not, and it is where `SmsService` comes from.
 */
@Module({
  imports: [SmsModule, MailModule, WhatsAppModule],
  providers: [OtpRepository, OtpService],
  exports: [OtpRepository, OtpService],
})
export class OtpModule {}
