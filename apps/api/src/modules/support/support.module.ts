import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { OrderIssueController, PublicSupportController } from './support.controller.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';

/**
 * Support basics (T7.09): public `GET /app/support` and the
 * customer order-issue flag. `SessionModule` supplies
 * `AuditService` (the report's durable record);
 * `NotificationService` and `DbModule` are global.
 */
@Module({
  imports: [SessionModule],
  controllers: [PublicSupportController, OrderIssueController],
  providers: [SupportRepository, SupportService, CsrfGuard],
})
export class SupportModule {}
