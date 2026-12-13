import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { StoreConfigController } from './store-config.controller.js';
import { StoreConfigRepository } from './store-config.repository.js';
import { StoreConfigService } from './store-config.service.js';
import { StoresController } from './stores.controller.js';
import { StoresRepository } from './stores.repository.js';
import { StoresService } from './stores.service.js';

/**
 * Store lifecycle + staff provisioning (T3.03) and operations config
 * (T3.04: hours, delivery tiers/zones, public quote). `SessionModule`
 * supplies `AuditService`; `OwnershipModule` the store-access check;
 * `UploadsModule` the logo/banner attach check; `StorageModule` the
 * port that derives public image URLs; `DbModule` is global.
 */
@Module({
  imports: [SessionModule, OwnershipModule, UploadsModule, StorageModule],
  controllers: [StoresController, StoreConfigController],
  providers: [
    StoresRepository,
    StoresService,
    StoreConfigRepository,
    StoreConfigService,
    CsrfGuard,
  ],
  exports: [StoresService, StoreConfigService],
})
export class StoresModule {}
