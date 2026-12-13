import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { PublicUploadsController, UploadsController } from './uploads.controller.js';
import { UploadsRepository } from './uploads.repository.js';
import { UploadsService } from './uploads.service.js';

/**
 * Upload grants (T3.02). `SessionModule` supplies `AuditService` (the
 * same arrangement as UsersModule); `StorageModule` supplies the
 * adapter port; `DbModule` is global. `UploadsService` is exported
 * for the attach check (`assertOwnedConfirmedUpload`) that store,
 * catalog, rider and returns modules reuse from T3.03 on.
 */
@Module({
  imports: [SessionModule, StorageModule],
  controllers: [UploadsController, PublicUploadsController],
  providers: [UploadsRepository, UploadsService, CsrfGuard],
  exports: [UploadsService],
})
export class UploadsModule {}
