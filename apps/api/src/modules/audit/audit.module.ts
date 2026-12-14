import { Module } from '@nestjs/common';
import { OwnershipModule } from '../ownership/ownership.module.js';
import { AdminAuditController } from './admin-audit.controller.js';
import { AuditBrowsingRepository } from './audit-browsing.repository.js';
import { AuditBrowsingService } from './audit-browsing.service.js';
import { StoreAuditController } from './store-audit.controller.js';

/**
 * Audit browsing (T7.05): the admin trail and the
 * owner/manager store trail over `audit_logs`, read-only.
 * Imports `OwnershipModule` for the store-access decision;
 * `DbModule` is global.
 */
@Module({
  imports: [OwnershipModule],
  controllers: [AdminAuditController, StoreAuditController],
  providers: [AuditBrowsingRepository, AuditBrowsingService],
})
export class AuditModule {}
