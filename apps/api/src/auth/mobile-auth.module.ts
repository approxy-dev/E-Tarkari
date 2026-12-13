import { Module } from '@nestjs/common';
import { BearerAuthGuard } from '../common/guards/bearer-auth.guard.js';
import { MobileAuthController } from './mobile-auth.controller.js';
import { MobileAuthRepository } from './mobile-auth.repository.js';
import { MobileAuthService } from './mobile-auth.service.js';
import { OtpModule } from './otp.module.js';
import { SessionModule } from './session.module.js';

/**
 * Customer and rider OTP auth (T2.12).
 *
 * `OtpModule` supplies `OtpService`; `SessionModule` supplies
 * `SessionService`, `TokenService` (for `BearerAuthGuard`) and
 * `AuditService`. `DbModule`, `CacheModule` and `ConfigModule` are global.
 *
 * `BearerAuthGuard` is a provider here rather than a global guard: it is the
 * minimal authentication the two logout routes need before T2.14 builds the
 * full authorization layer, and registering it globally would silently
 * change the behaviour of every future route. Routes opt in explicitly.
 */
@Module({
  imports: [OtpModule, SessionModule],
  controllers: [MobileAuthController],
  providers: [MobileAuthRepository, MobileAuthService, BearerAuthGuard],
  exports: [MobileAuthService],
})
export class MobileAuthModule {}
