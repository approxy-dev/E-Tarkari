import { Module } from '@nestjs/common';
import { MobileAuthController } from './mobile-auth.controller.js';
import { MobileAuthRepository } from './mobile-auth.repository.js';
import { MobileAuthService } from './mobile-auth.service.js';
import { OtpModule } from './otp.module.js';
import { SessionModule } from './session.module.js';

/**
 * Customer and rider OTP auth (T2.12); also supplies the shared OTP
 * service/repository to the customer web surface (T8.02).
 *
 * `OtpModule` supplies `OtpService`; `SessionModule` supplies
 * `SessionService`, `TokenService` and `AuditService`. `DbModule`,
 * `CacheModule` and `ConfigModule` are global. Authentication and roles
 * are the global guards in `AppModule` (T2.14); this module provides no
 * guard of its own.
 */
@Module({
  imports: [OtpModule, SessionModule],
  controllers: [MobileAuthController],
  providers: [MobileAuthRepository, MobileAuthService],
  exports: [MobileAuthService, MobileAuthRepository],
})
export class MobileAuthModule {}
