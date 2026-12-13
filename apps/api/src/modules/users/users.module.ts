import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

/**
 * Profile and account deletion (T2.15). `SessionModule` supplies
 * `SessionService` (revoke-all inside the deletion transaction) and
 * `AuditService`; `DbModule` is global. `UsersRepository` is exported for
 * the admin module, which moves the same rows between statuses.
 */
@Module({
  imports: [SessionModule],
  controllers: [UsersController],
  providers: [UsersRepository, UsersService, CsrfGuard],
  exports: [UsersRepository, UsersService],
})
export class UsersModule {}
