import { Module } from '@nestjs/common';
import { CsrfGuard } from '../common/guards/csrf.guard.js';
import { MobileAuthModule } from './mobile-auth.module.js';
import { SessionModule } from './session.module.js';
import { WebAuthController } from './web-auth.controller.js';
import { WebAuthService } from './web-auth.service.js';

/**
 * Customer web auth (T8.02): OTP verify/refresh/logout issuing the cookie
 * session (`refresh_tokens.client='web'`).
 *
 * `MobileAuthModule` supplies the shared OTP service and user repository —
 * the web surface is a narrowing of the mobile flow, not a second copy of
 * it. `SessionModule` supplies `SessionService`/`TokenService`.
 * `DbModule`, `CacheModule` and `ConfigModule` are global. Authentication
 * and roles are the global guards in `AppModule`; `CsrfGuard` is a route
 * guard on logout, as on the console surface.
 */
@Module({
  imports: [MobileAuthModule, SessionModule],
  controllers: [WebAuthController],
  providers: [WebAuthService, CsrfGuard],
  exports: [WebAuthService],
})
export class WebAuthModule {}
