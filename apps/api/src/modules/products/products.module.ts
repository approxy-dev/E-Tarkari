import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { CatalogController, PublicProductController } from './catalog.controller.js';
import { CatalogRepository } from './catalog.repository.js';
import { CatalogService } from './catalog.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';
import { VariantsController } from './variants.controller.js';
import { VariantsRepository } from './variants.repository.js';
import { VariantsService } from './variants.service.js';

/**
 * Products (T3.06) and their variants (T3.07): store catalog CRUD
 * with a public shelf, plus catalog discovery + search (T4.02) as
 * the shopper-facing read of the same rows. One module because
 * variants are a sub-resource of products and the product detail
 * embeds them. `SessionModule` supplies `AuditService`;
 * `UploadsModule` the image attach check; `StorageModule` the port
 * that derives public image URLs; `DbModule` is global. Store
 * access is decided from the repository's store row (owner +
 * caller's staff role in one query), as in store-config, so no
 * `OwnershipModule` import is needed.
 */
@Module({
  imports: [SessionModule, UploadsModule, StorageModule],
  controllers: [ProductsController, VariantsController, CatalogController, PublicProductController],
  providers: [
    ProductsRepository,
    ProductsService,
    VariantsRepository,
    VariantsService,
    CatalogRepository,
    CatalogService,
    CsrfGuard,
  ],
  exports: [ProductsService, VariantsService, CatalogService],
})
export class ProductsModule {}
