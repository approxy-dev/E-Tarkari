import { Module } from '@nestjs/common';
import { BearerAuthGuard, OptionalBearerAuthGuard } from '../common/guards/bearer-auth.guard.js';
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
 * The guards are providers here rather than global: T2.14 builds the global
 * authorization layer, and registering these globally now would silently
 * change every future route's behaviour. Routes opt in explicitly.
 */
@Module({
  imports: [OtpModule, SessionModule],
  controllers: [ConsoleAuthController],
  providers: [
    ConsoleAuthRepository,
    ConsoleAuthService,
    BearerAuthGuard,
    OptionalBearerAuthGuard,
    CsrfGuard,
  ],
  exports: [ConsoleAuthService],
})
export class ConsoleAuthModule {}
