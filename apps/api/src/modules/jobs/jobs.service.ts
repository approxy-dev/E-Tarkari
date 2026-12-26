import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
// Value imports, not `import type`: Nest reads the constructor parameter
// types from decorator metadata, and a type-only import erases the value
// (ADR 0002).
import { AppConfig } from '../../config/config.module.js';
import { BullMqJobRunner, createBullMqFactory } from './bullmq-job-runner.js';
import {
  executeJob,
  TimerJobRunner,
  type JobLogger,
  type JobResult,
  type JobRunner,
  type JobDefinition,
  type JobRunnerMode,
} from './job-runner.js';
import { MaintenanceJobs } from './maintenance-jobs.js';
import { ERROR_REPORTER, type ErrorReporter } from '../../observability/error-reporter.js';
import { JobHealthRegistry } from '../../observability/job-health.js';

/**
 * Owns the job runner's lifecycle (T2.17).
 *
 * Selection is made once, at boot, from validated config — the same rule the
 * cache module follows, so the schema's "production must have Redis" cannot
 * be bypassed by a second reading of the environment:
 *
 *   - `RUN_JOBS=false`: nothing starts. No timers, no queue, no worker.
 *     This is the setting for every instance but one.
 *   - `RUN_JOBS=true` + `JOB_RUNNER=timer` (the default): in-process
 *     timers (D9), even when `REDIS_URL` is set. Redis stays reserved for
 *     OTP cooldowns, rate limits, the token deny-list and cache.
 *   - `RUN_JOBS=true` + `JOB_RUNNER=bullmq`: BullMQ on the `maintenance`
 *     queue; requires `REDIS_URL` (the env schema refuses the boot
 *     without it).
 *
 * Why timer is the default even in production (2026-12-26): BullMQ's
 * background polling — blocking pop, stalled checks, a scheduler
 * re-registration upsert per job per minute, and bookkeeping for the
 * 15-second jobs — burned the pilot's entire 500k-command/month Upstash
 * free quota in about a day with almost no users, putting the
 * fail-closed OTP/credential rate limits (i.e. email login codes) at
 * risk. Timers cost zero Redis commands, and the single-instance Render
 * pilot gains nothing from queue coordination. BullMQ remains an opt-in
 * for a dedicated, non command-metered Redis.
 *
 * `RUN_JOBS=true` belongs on **exactly one** process. With BullMQ a second
 * runner is mostly harmless — the schedulers upsert to the same ids and the
 * jobs are idempotent, so work is shared rather than duplicated — but with
 * timers there is no coordination at all: two instances run every cleanup
 * twice and double-report drift. The jobs are idempotent, so a brief
 * rolling-deploy overlap is wasteful rather than corrupting, but steady
 * state must be one; boot logs the warning either way.
 *
 * Manual runs (`runJob`/`enqueueJob`) work regardless of `RUN_JOBS`: they
 * are an explicit operator/test action, not a processor starting itself.
 * They exist for the acceptance test ("enqueue each job manually and assert
 * the SQL effect") and for the day an operator needs a cleanup now.
 */

/** Builds the runner for a config. Injectable so tests can substitute fakes. */
export type JobRunnerFactory = (config: AppConfig, logger: JobLogger) => JobRunner;

/** Token that injects a {@link JobRunnerFactory} override, when present. */
export const JOB_RUNNER_FACTORY = Symbol('JOB_RUNNER_FACTORY');

/**
 * The production selection, from `JOB_RUNNER` alone — never inferred from
 * `REDIS_URL` being present. Inferring BullMQ from Redis is what put the
 * queue's polling on the metered pilot Redis in the first place; Redis
 * being configured for OTP/rate-limit/cache must not silently enrol it
 * as the job scheduler too.
 */
export function selectJobRunner(config: AppConfig, logger: JobLogger): JobRunner {
  if (config.JOB_RUNNER === 'bullmq') {
    if (!config.REDIS_URL) {
      // The env schema already refuses this boot; this guards direct
      // construction (tests, scripts) with the same named fix.
      throw new Error(
        'JOB_RUNNER=bullmq requires REDIS_URL; set REDIS_URL or use JOB_RUNNER=timer',
      );
    }
    return new BullMqJobRunner(
      createBullMqFactory(config.REDIS_URL, config.REDIS_KEY_PREFIX),
      logger,
    );
  }
  logger.warn(
    'JOB_RUNNER=timer: maintenance jobs run on in-process timers; Redis is ' +
      'reserved for OTP/rate-limit/cache. RUN_JOBS=true must be set on ' +
      'exactly one instance; timer mode has no cross-instance coordination.',
  );
  return new TimerJobRunner(logger);
}

@Injectable()
export class JobsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Jobs');
  private readonly runnerFactory: JobRunnerFactory;
  private runner: JobRunner | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly maintenance: MaintenanceJobs,
    @Optional() @Inject(JOB_RUNNER_FACTORY) runnerFactory?: JobRunnerFactory,
    // T11.07: job health for the alert evaluation + ops summary,
    // and failure capture to Sentry. Optional so unit tests can
    // construct the service bare; the global observability module
    // provides both in the real graph.
    @Optional() jobHealth?: JobHealthRegistry,
    @Optional() @Inject(ERROR_REPORTER) reporter?: ErrorReporter,
  ) {
    this.runnerFactory = runnerFactory ?? selectJobRunner;
    this.jobHealth = jobHealth;
    this.reporter = reporter;
  }

  private readonly jobHealth?: JobHealthRegistry;
  private readonly reporter?: ErrorReporter;

  /**
   * Wraps a definition with health recording + failure capture.
   * The wrapper rethrows: BullMQ must still mark the job failed,
   * and the timer runner's swallow-and-log contract is unchanged
   * (executeJob owns that decision).
   */
  private instrument(definition: JobDefinition): JobDefinition {
    return {
      ...definition,
      run: async () => {
        try {
          const result = await definition.run();
          this.jobHealth?.recordSuccess(definition.name);
          return result;
        } catch (error) {
          this.jobHealth?.recordFailure(definition.name, error);
          this.reporter?.captureException(error, { tags: { job: definition.name } });
          throw error;
        }
      },
    };
  }

  /** Which scheduler is live, or null when processors are not started. */
  get mode(): JobRunnerMode | null {
    return this.runner?.mode ?? null;
  }

  /** True when this process is running scheduled jobs. */
  get isRunning(): boolean {
    return this.runner !== null;
  }

  async onModuleInit(): Promise<void> {
    if (!this.config.RUN_JOBS) {
      this.logger.log('RUN_JOBS=false: maintenance job processors not started');
      return;
    }
    this.logger.warn(
      'RUN_JOBS=true: this process runs scheduled maintenance jobs. ' +
        'Exactly one instance may set this.',
    );
    this.runner = this.runnerFactory(this.config, this.logger);
    await this.runner.start(this.maintenance.definitions().map((d) => this.instrument(d)));
  }

  async onApplicationShutdown(): Promise<void> {
    const runner = this.runner;
    this.runner = null;
    await runner?.stop();
  }

  /**
   * Runs one job now, in-process, through the same log contract as a
   * scheduled run. Failures throw to the caller: a manual run that silently
   * failed would be worse than no manual run. `clock` pins the cleanup
   * cutoff for tests.
   */
  async runJob(name: string, clock: () => number = Date.now): Promise<JobResult> {
    const definition = this.maintenance.definitions(clock).find((d) => d.name === name);
    if (!definition) throw new Error(`unknown job: ${name}`);
    const result = await executeJob(this.instrument(definition), this.logger, { rethrow: true });
    // executeJob with rethrow either returns the result or throws.
    return result as JobResult;
  }

  /**
   * Enqueues one immediate run. With BullMQ the job goes on the
   * `maintenance` queue and this resolves once queued (returns null — the
   * result belongs to the worker's log line). With timers, or when
   * processors are not started, there is no queue, so the job runs now and
   * its result is returned.
   */
  async enqueueJob(name: string): Promise<JobResult | null> {
    if (this.runner?.enqueue) {
      await this.runner.enqueue(name);
      return null;
    }
    return this.runJob(name);
  }
}
