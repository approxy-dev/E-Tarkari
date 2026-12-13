import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { AdminCategoriesController, PublicCategoriesController } from './categories.controller.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';

/**
 * Categories (T3.05): admin CRUD and the public tree. `SessionModule`
 * supplies `AuditService`; `UploadsModule` the image attach check;
 * `StorageModule` the port that derives public image URLs;
 * `DbModule` is global.
 */
@Module({
  imports: [SessionModule, UploadsModule, StorageModule],
  controllers: [AdminCategoriesController, PublicCategoriesController],
  providers: [CategoriesRepository, CategoriesService, CsrfGuard],
  exports: [CategoriesService],
})
export class CategoriesModule {}
