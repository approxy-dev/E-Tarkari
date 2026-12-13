import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { ProductsController } from './products.controller.js';
import { ProductsRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';

/**
 * Products (T3.06): store catalog CRUD with a public shelf.
 * `SessionModule` supplies `AuditService`; `UploadsModule` the image
 * attach check; `StorageModule` the port that derives public image
 * URLs; `DbModule` is global. Store access is decided from the
 * repository's store row (owner + caller's staff role in one query),
 * as in store-config, so no `OwnershipModule` import is needed.
 */
@Module({
  imports: [SessionModule, UploadsModule, StorageModule],
  controllers: [ProductsController],
  providers: [ProductsRepository, ProductsService, CsrfGuard],
  exports: [ProductsService],
})
export class ProductsModule {}
