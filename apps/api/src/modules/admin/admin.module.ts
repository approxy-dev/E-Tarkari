import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { UsersModule } from '../users/users.module.js';
import { AdminStoresController } from './admin-stores.controller.js';
import { AdminStoresRepository } from './admin-stores.repository.js';
import { AdminStoresService } from './admin-stores.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Admin surfaces: user management (T2.15) and store approval
 * (T3.10). Imports `UsersModule` for the shared `UsersRepository`,
 * `SessionModule` for revocation and audit, and `StorageModule` for
 * the port that derives store image URLs in admin responses.
 * `DbModule` is global.
 */
@Module({
  imports: [UsersModule, SessionModule, StorageModule],
  controllers: [AdminUsersController, AdminStoresController],
  providers: [AdminUsersService, AdminStoresRepository, AdminStoresService, CsrfGuard],
})
export class AdminModule {}
