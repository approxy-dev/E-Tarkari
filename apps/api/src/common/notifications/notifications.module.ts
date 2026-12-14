import { Global, Module } from '@nestjs/common';
import { NotificationService } from './notification.service.js';

/**
 * Exposes the notification writer to every feature module (T7.06).
 * Global for the DbModule reason: nearly every module enqueues
 * (orders, dispatch, delivery, refunds, returns, admin decisions,
 * settlements, offers, inventory, jobs), the service is stateless,
 * and per-module provider lists would only invite a missing
 * registration on the next event wired. It holds no state and
 * opens no transaction — callers pass their `TxClient`.
 */
@Global()
@Module({
  providers: [NotificationService],
  exports: [NotificationService],
})
export class NotificationsModule {}
