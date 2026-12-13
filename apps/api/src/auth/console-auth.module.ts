import { Module } from '@nestjs/common';
import { CsrfGuard } from '../common/guards/csrf.guard.js';
import { ConsoleAuthController } from './console-auth.controller.js';
import { ConsoleAuthRepository } from './console-auth.repository.js';
import { ConsoleAuthService } from './console-auth.service.js';
import { OtpModule } from './otp.module.js';
import { SessionModule } from './session.module.js';

/**
 * Console auth for admin, store owner and store staff (T2.13).
 *
 * `OtpModule` supplies `OtpService` (signup and reset codes);
 * `SessionModule` supplies `SessionService`, `TokenService` and
 * `AuditService`. `DbModule`, `CacheModule`, `ConfigModule` and
 * `CryptoModule` (password hashing, TOTP-secret encryption) are global.
 *
 * Authentication and roles are the global guards in `AppModule` (T2.14).
 * `CsrfGuard` stays a provider here: it is a route guard, declared only
 * on the cookie-session routes that need it.
 */
@Module({
  imports: [OtpModule, SessionModule],
  controllers: [ConsoleAuthController],
  providers: [ConsoleAuthRepository, ConsoleAuthService, CsrfGuard],
  exports: [ConsoleAuthService],
})
export class ConsoleAuthModule {}
