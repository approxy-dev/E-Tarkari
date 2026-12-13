import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit/audit.service.js';
import { SessionRepository } from './session.repository.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

/**
 * Access tokens and rotating refresh tokens.
 *
 * ## No controller, for the same reason `OtpModule` has none
 *
 * T2.11's acceptance list is entirely service-level, and every route it would
 * expose (`refresh`, `logout`, `logout-all`) takes or returns a refresh token —
 * which has no meaning until T2.12 decides how the client carries it. A
 * documented `POST /auth/refresh` before that decision would have to be rewritten
 * by the next task, and the document is compared against the served routes on
 * every boot.
 *
 * ## Why the module exists
 *
 * So both services are providers in the real graph. `SessionService` injects
 * `SessionRepository`, `TokenService`, `AuditService` and the cache — four
 * injected classes — so an `import type` mistake is a live risk here, and only a
 * real module graph catches it at boot.
 *
 * `DbModule`, `CacheModule` and `ConfigModule` are global and not imported.
 * `AuditService` is declared here rather than in a module of its own because
 * nothing else provides it yet; T2.18 owns the audit catalog and will move it.
 */
@Module({
  providers: [AuditService, SessionRepository, SessionService, TokenService],
  exports: [AuditService, SessionRepository, SessionService, TokenService],
})
export class SessionModule {}
