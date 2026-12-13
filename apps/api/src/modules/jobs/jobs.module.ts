import { Module } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service.js';
import { StorageModule } from '../../storage/storage.module.js';
import { JobsService } from './jobs.service.js';
import { DRIFT_ALERT_HOOK, LoggingDriftAlertHook, MaintenanceJobs } from './maintenance-jobs.js';

/**
 * Background maintenance jobs (T2.17). No controllers: nothing here is an
 * HTTP surface, so the OpenAPI document does not change. `DbModule` and
 * `ConfigModule` are global.
 *
 * The drift hook is bound through a token so the Sentry/metrics
 * implementation can replace {@link LoggingDriftAlertHook} without touching
 * the job definitions.
 */
@Module({
  // StorageModule supplies the adapter the upload-cleanup job deletes
  // expired bytes through (T3.02).
  imports: [StorageModule],
  providers: [
    { provide: DRIFT_ALERT_HOOK, useClass: LoggingDriftAlertHook },
    // Stateless; provided here directly rather than importing
    // SessionModule (which would drag the auth graph into jobs).
    // The batch-expiry job audits each flip (T3.09).
    AuditService,
    MaintenanceJobs,
    JobsService,
  ],
  exports: [JobsService, MaintenanceJobs],
})
export class JobsModule {}
