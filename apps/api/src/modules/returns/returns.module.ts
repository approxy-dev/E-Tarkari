import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { AdminReturnsController } from './admin-returns.controller.js';
import { ReturnsController } from './returns.controller.js';
import { ReturnsRepository } from './returns.repository.js';
import { ReturnsService } from './returns.service.js';
import { StoreReturnsController } from './store-returns.controller.js';

/**
 * Returns (T5.06): the customer claim/list/detail under `/me`,
 * the store review queue + decisions under `/stores/:id/returns`
 * (admin override on the same routes), and the global admin
 * queue read under `/admin/returns` (T7.04). `SessionModule` supplies
 * the audit service; `UploadsModule` the evidence-photo attach
 * check; `DbModule` is global. Completion writes the `refunds`
 * row the admin queue processes (T5.05) or the zero-total
 * replacement order (0010) — no provider port is driven here.
 */
@Module({
  imports: [SessionModule, UploadsModule],
  controllers: [ReturnsController, StoreReturnsController, AdminReturnsController],
  providers: [ReturnsRepository, ReturnsService, CsrfGuard],
})
export class ReturnsModule {}
