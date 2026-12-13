import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UsersModule } from '../users/users.module.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Admin user management (T2.15). Imports `UsersModule` for the shared
 * `UsersRepository` and `SessionModule` for revocation and audit.
 */
@Module({
  imports: [UsersModule, SessionModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService, CsrfGuard],
})
export class AdminModule {}
