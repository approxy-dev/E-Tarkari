import { Global, Module } from '@nestjs/common';
import { PushModule } from '../../push/push.module.js';
import { SmsModule } from '../../sms/sms.module.js';
import { NotificationDispatchService } from './notification-dispatch.service.js';
import { NotificationService } from './notification.service.js';

/**
 * Exposes the notification writer to every feature module (T7.06)
 * and, since T7.07, the dispatcher the maintenance job drives.
 * Global for the DbModule reason: nearly every module enqueues
 * (orders, dispatch, delivery, refunds, returns, admin decisions,
 * settlements, offers, inventory, jobs), the writer is stateless,
 * and per-module provider lists would only invite a missing
 * registration on the next event wired. It holds no state and
 * opens no transaction for enqueue — callers pass their
 * `TxClient`; the dispatcher opens its own short claim/mark
 * transactions as the null-actor job it is.
 */
@Global()
@Module({
  imports: [PushModule, SmsModule],
  providers: [NotificationService, NotificationDispatchService],
  // PushModule re-exported so the jobs module can inject
  // PushReceiptsService (T11.05) the way it injects the dispatcher.
  exports: [NotificationService, NotificationDispatchService, PushModule],
})
export class NotificationsModule {}
