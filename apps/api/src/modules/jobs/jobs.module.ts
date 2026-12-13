import { Module } from '@nestjs/common';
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
  providers: [
    { provide: DRIFT_ALERT_HOOK, useClass: LoggingDriftAlertHook },
    MaintenanceJobs,
    JobsService,
  ],
  exports: [JobsService, MaintenanceJobs],
})
export class JobsModule {}
