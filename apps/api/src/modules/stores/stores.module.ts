import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { SettlementRepository } from '../settlements/settlement.repository.js';
import { SettlementService } from '../settlements/settlement.service.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { StoreConfigController } from './store-config.controller.js';
import { StoreConfigRepository } from './store-config.repository.js';
import { StoreConfigService } from './store-config.service.js';
import { StoreDiscoveryController } from './store-discovery.controller.js';
import { StoreDiscoveryRepository } from './store-discovery.repository.js';
import { StoreDiscoveryService } from './store-discovery.service.js';
import { StoreSettlementsController } from './store-settlements.controller.js';
import { StoresController } from './stores.controller.js';
import { StoresRepository } from './stores.repository.js';
import { StoresService } from './stores.service.js';

/**
 * Store lifecycle + staff provisioning (T3.03), operations config
 * (T3.04: hours, delivery tiers/zones, public quote), public
 * discovery (T4.01) and the store's own settlement read (T6.09;
 * the stateless `SettlementRepository`/`SettlementService`
 * shared with the admin surface in `AdminModule`).
 * `SessionModule` supplies `AuditService`;
 * `OwnershipModule` the store-access check; `UploadsModule` the
 * logo/banner attach check; `StorageModule` the port that derives
 * public image URLs; `DbModule` is global.
 *
 * Controller order is load-bearing: `StoreDiscoveryController`
 * first, because its `GET :slug` must match before the console's
 * `GET :id` and fall through for UUID/`mine` segments (see the
 * discovery controller). Reordering this array breaks either
 * discovery or the console reads, silently.
 */
@Module({
  imports: [SessionModule, OwnershipModule, UploadsModule, StorageModule],
  controllers: [
    StoreDiscoveryController,
    StoresController,
    StoreConfigController,
    StoreSettlementsController,
  ],
  providers: [
    StoresRepository,
    StoresService,
    StoreConfigRepository,
    StoreConfigService,
    StoreDiscoveryRepository,
    StoreDiscoveryService,
    SettlementRepository,
    SettlementService,
    CsrfGuard,
  ],
  exports: [StoresService, StoreConfigService],
})
export class StoresModule {}
