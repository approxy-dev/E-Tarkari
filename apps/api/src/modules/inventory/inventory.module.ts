import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryRepository } from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';

/**
 * Store inventory (T3.08): stock positions, movements, threshold,
 * history. `SessionModule` supplies `AuditService` (the threshold
 * audit row; movements audit themselves in the ledger); `DbModule`
 * is global. Store access is decided from the repository's store row
 * (owner + caller's staff role in one query), as in products, so no
 * `OwnershipModule` import is needed.
 */
@Module({
  imports: [SessionModule],
  controllers: [InventoryController],
  providers: [InventoryRepository, InventoryService, CsrfGuard],
  exports: [InventoryService],
})
export class InventoryModule {}
