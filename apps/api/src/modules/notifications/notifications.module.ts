import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Notification inbox (T7.07). Enqueue and dispatch live in the
 * global `common/notifications` module; this module is only the
 * HTTP read/mark surface. `DbModule` is global.
 */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsRepository, NotificationsService, CsrfGuard],
  exports: [NotificationsService],
})
export class NotificationsInboxModule {}
