import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { StoresController } from './stores.controller.js';
import { StoresRepository } from './stores.repository.js';
import { StoresService } from './stores.service.js';

/**
 * Store lifecycle + staff provisioning (T3.03). `SessionModule`
 * supplies `AuditService`; `OwnershipModule` the store-access check;
 * `UploadsModule` the logo/banner attach check; `StorageModule` the
 * port that derives public image URLs; `DbModule` is global.
 */
@Module({
  imports: [SessionModule, OwnershipModule, UploadsModule, StorageModule],
  controllers: [StoresController],
  providers: [StoresRepository, StoresService, CsrfGuard],
  exports: [StoresService],
})
export class StoresModule {}
