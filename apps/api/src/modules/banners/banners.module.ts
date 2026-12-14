import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { AdminBannersController, PublicBannersController } from './banners.controller.js';
import { BannersRepository } from './banners.repository.js';
import { BannersService } from './banners.service.js';

/**
 * Banners (T7.03): admin CRUD and the public carousel.
 * `SessionModule` supplies `AuditService`; `UploadsModule` the
 * image attach check; `StorageModule` the port that derives
 * public image URLs; `DbModule` is global.
 */
@Module({
  imports: [SessionModule, UploadsModule, StorageModule],
  controllers: [AdminBannersController, PublicBannersController],
  providers: [BannersRepository, BannersService, CsrfGuard],
})
export class BannersModule {}
