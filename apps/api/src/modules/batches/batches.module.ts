import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { BatchesController } from './batches.controller.js';
import { BatchesRepository } from './batches.repository.js';
import { BatchesService } from './batches.service.js';

/**
 * Stock batches (T3.09): per-product receiving/expiry visibility
 * and the store near-expiry list. `SessionModule` supplies
 * `AuditService` (no trigger on `stock_batches`); `DbModule` is
 * global. Store access is decided from the repository's store row
 * (owner + caller's staff role in one query), as in inventory, so
 * no `OwnershipModule` import is needed. The expiry job lives in
 * the maintenance registry (`modules/jobs`), not here.
 */
@Module({
  imports: [SessionModule],
  controllers: [BatchesController],
  providers: [BatchesRepository, BatchesService, CsrfGuard],
  exports: [BatchesService],
})
export class BatchesModule {}
