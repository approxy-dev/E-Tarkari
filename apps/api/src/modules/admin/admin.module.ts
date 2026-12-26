import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { DispatchRepository } from '../riders/dispatch.repository.js';
import { DispatchService } from '../riders/dispatch.service.js';
import { MoneyRepository } from '../riders/money.repository.js';
import { SettlementRepository } from '../settlements/settlement.repository.js';
import { SettlementService } from '../settlements/settlement.service.js';
import { UsersModule } from '../users/users.module.js';
import { AdminDispatchController } from './admin-dispatch.controller.js';
import { AdminPayoutsController } from './admin-payouts.controller.js';
import { AdminQueuesController } from './admin-queues.controller.js';
import { AdminQueuesService } from './admin-queues.service.js';
import { AdminPayoutsService } from './admin-payouts.service.js';
import { AdminSettingsController } from './admin-settings.controller.js';
import { AdminSettingsService } from './admin-settings.service.js';
import { AdminSettlementsController } from './admin-settlements.controller.js';
import { AdminRidersController } from './admin-riders.controller.js';
import { AdminRidersRepository } from './admin-riders.repository.js';
import { AdminRidersService } from './admin-riders.service.js';
import { AdminStoresController } from './admin-stores.controller.js';
import { AdminStoresRepository } from './admin-stores.repository.js';
import { AdminStoresService } from './admin-stores.service.js';
import { AdminRiderDeletionController } from './admin-rider-deletion.controller.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersRepository } from './admin-users.repository.js';
import { AdminUsersService } from './admin-users.service.js';
import { RiderAdminController } from './rider-admin.controller.js';
import { RiderAdminService } from './rider-admin.service.js';

/**
 * Admin surfaces: user management (T2.15, T7.01), store approval
 * (T3.10), rider KYC review (T6.02), manual dispatch assign
 * (T6.04; the stateless `DispatchService` is provided here
 * directly, the jobs module's AuditService pattern) and rider
 * payouts + COD remittance (T6.08; the stateless
 * `MoneyRepository` likewise), store settlement (T6.09; the
 * stateless `SettlementRepository`/`SettlementService`
 * likewise, shared with the store read in `StoresModule`) and
 * platform settings (T7.02) and the approval-queue
 * summary (T7.04). Imports `UsersModule`
 * for the shared `UsersRepository`, `SessionModule` for
 * revocation and audit, and `StorageModule` for the port that
 * derives store image URLs and mints signed KYC document URLs
 * in admin responses. `DbModule` and `CryptoModule` (masked
 * identity numbers) are global.
 */
@Module({
  imports: [UsersModule, SessionModule, StorageModule, OwnershipModule],
  controllers: [
    AdminUsersController,
    AdminRiderDeletionController,
    AdminStoresController,
    AdminRidersController,
    AdminDispatchController,
    AdminPayoutsController,
    AdminSettlementsController,
    AdminSettingsController,
    AdminQueuesController,
    RiderAdminController,
  ],
  providers: [
    AdminUsersRepository,
    AdminUsersService,
    AdminStoresRepository,
    AdminStoresService,
    AdminRidersRepository,
    AdminRidersService,
    DispatchRepository,
    DispatchService,
    MoneyRepository,
    AdminPayoutsService,
    SettlementRepository,
    SettlementService,
    AdminSettingsService,
    AdminQueuesService,
    RiderAdminService,
    CsrfGuard,
  ],
})
export class AdminModule {}
