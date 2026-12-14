import { Module } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service.js';
import { StorageModule } from '../../storage/storage.module.js';
import { DispatchRepository } from '../riders/dispatch.repository.js';
import { DispatchService } from '../riders/dispatch.service.js';
import { JobsService } from './jobs.service.js';
import {
  DRIFT_ALERT_HOOK,
  LoggingDriftAlertHook,
  LoggingMoneyReconciliationAlertHook,
  LoggingStaleReadyOrderAlertHook,
  MONEY_RECONCILIATION_ALERT_HOOK,
  MaintenanceJobs,
  STALE_READY_ORDER_ALERT_HOOK,
} from './maintenance-jobs.js';

/**
 * Background maintenance jobs (T2.17). No controllers: nothing here is an
 * HTTP surface, so the OpenAPI document does not change. `DbModule` and
 * `ConfigModule` are global.
 *
 * The drift, money-reconciliation and stale-ready-order hooks are
 * bound through tokens so the Sentry/metrics implementation can
 * replace the logging hooks without touching the job definitions.
 */
@Module({
  // StorageModule supplies the adapter the upload-cleanup job deletes
  // expired bytes through (T3.02).
  imports: [StorageModule],
  providers: [
    { provide: DRIFT_ALERT_HOOK, useClass: LoggingDriftAlertHook },
    {
      provide: MONEY_RECONCILIATION_ALERT_HOOK,
      useClass: LoggingMoneyReconciliationAlertHook,
    },
    {
      provide: STALE_READY_ORDER_ALERT_HOOK,
      useClass: LoggingStaleReadyOrderAlertHook,
    },
    // Stateless; provided here directly rather than importing
    // SessionModule (which would drag the auth graph into jobs).
    // The batch-expiry job audits each flip (T3.09).
    AuditService,
    // Likewise stateless: the assignment-expiry job's dispatch
    // work (T6.04) without importing the riders module graph.
    DispatchRepository,
    DispatchService,
    MaintenanceJobs,
    JobsService,
  ],
  exports: [JobsService, MaintenanceJobs],
})
export class JobsModule {}
