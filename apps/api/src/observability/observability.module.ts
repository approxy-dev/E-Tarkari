import { Controller, Get, Global, Logger, Module } from '@nestjs/common';
import { RATE_LIMITS } from '../cache/rate-limit.rules.js';
import { RateLimit } from '../common/decorators/rate-limit.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { AppConfig } from '../config/config.module.js';
import type { AdminOpsSummary } from '../openapi/schemas/ops.schema.js';
import { AlertDispatcher } from './alerts.js';
import { ALERT_DISPATCHER, AlertEvaluationService } from './alert-evaluation.service.js';
import {
  ERROR_REPORTER,
  NoopErrorReporter,
  SentryEnvelopeReporter,
  type ErrorReporter,
} from './error-reporter.js';
import { JobHealthRegistry } from './job-health.js';
import { OpsSummaryService } from './ops-summary.service.js';
import { parseSentryDsn } from './sentry-dsn.js';

/**
 * Observability (T11.07): error reporting, alert routing, job
 * health and the admin ops summary. Global like `DbModule` —
 * the exception filter, the jobs module and `main.ts` all consume
 * the reporter, and none of them should import a feature module
 * to do it.
 *
 * Both sinks are credential-gated and boot-logged by name (never
 * by value): no `SENTRY_DSN` → no-op reporter; no
 * `ALERT_WEBHOOK_URL` → alerts are `error` log lines. A configured
 * but malformed DSN never reaches here — the env schema refuses
 * the boot first.
 */

/** Builds the reporter for a config. Exported for tests/boot log. */
export function createErrorReporter(config: AppConfig): ErrorReporter {
  if (!config.SENTRY_DSN) return new NoopErrorReporter();
  const dsn = parseSentryDsn(config.SENTRY_DSN);
  // The schema validated it; this is belt-and-braces for a config
  // constructed outside validateEnv.
  if (!dsn) return new NoopErrorReporter();
  return new SentryEnvelopeReporter({
    dsn,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    release: config.SENTRY_RELEASE,
    service: config.RUN_JOBS ? 'api-jobs' : 'api',
    sampleRate: config.SENTRY_SAMPLE_RATE,
  });
}

/** Builds the alert dispatcher for a config. */
export function createAlertDispatcher(config: AppConfig): AlertDispatcher {
  return new AlertDispatcher({
    webhookUrl: config.ALERT_WEBHOOK_URL,
    webhookToken: config.ALERT_WEBHOOK_TOKEN,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    cooldownMs: config.ALERT_COOLDOWN_MINUTES * 60_000,
  });
}

/**
 * `/admin/ops/summary` (T11.07): the ops dashboard read.
 * Admin-only at the class level; a read, so no CSRF guard. Shares
 * the report-read rate bucket — same class of aggregate read.
 */
@Controller('admin/ops')
@Roles('admin')
export class AdminOpsController {
  constructor(private readonly ops: OpsSummaryService) {}

  @Get('summary')
  @RateLimit(RATE_LIMITS.adminReportReads)
  summary(): Promise<AdminOpsSummary> {
    return this.ops.summary();
  }
}

@Global()
@Module({
  controllers: [AdminOpsController],
  providers: [
    {
      provide: ERROR_REPORTER,
      inject: [AppConfig],
      useFactory: (config: AppConfig): ErrorReporter => {
        const reporter = createErrorReporter(config);
        new Logger('Observability').log(
          reporter.enabled
            ? 'Sentry error reporting enabled (SENTRY_DSN configured)'
            : 'Sentry error reporting disabled (SENTRY_DSN unset)',
        );
        return reporter;
      },
    },
    {
      provide: ALERT_DISPATCHER,
      inject: [AppConfig],
      useFactory: (config: AppConfig): AlertDispatcher => {
        const dispatcher = createAlertDispatcher(config);
        new Logger('Observability').log(
          dispatcher.webhookConfigured
            ? 'Operational alerts routed to ALERT_WEBHOOK_URL'
            : 'Operational alerts fall back to error log lines (ALERT_WEBHOOK_URL unset)',
        );
        return dispatcher;
      },
    },
    JobHealthRegistry,
    AlertEvaluationService,
    OpsSummaryService,
  ],
  exports: [ERROR_REPORTER, ALERT_DISPATCHER, JobHealthRegistry, AlertEvaluationService],
})
export class ObservabilityModule {}
