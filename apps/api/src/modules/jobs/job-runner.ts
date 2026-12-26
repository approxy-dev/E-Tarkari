import { Logger } from '@nestjs/common';

/**
 * The job-runner port (T2.17, decision D9).
 *
 * One set of job definitions, two schedulers:
 *
 *   - `TimerJobRunner` by default (`JOB_RUNNER=timer`) — in-process
 *     `setInterval` timers calling the exact same job functions, in
 *     production too: `RUN_JOBS` belongs on exactly one instance, so no
 *     coordination is needed, and Redis stays reserved for
 *     OTP/rate-limit/cache instead of burning a metered command quota on
 *     queue polling (2026-12-26: 500k commands in about a day).
 *   - `BullMqJobRunner` on explicit opt-in (`JOB_RUNNER=bullmq`) — a
 *     BullMQ queue named `maintenance` with one repeatable scheduler per
 *     job, so restarts and redeploys upsert the same schedule instead of
 *     stacking duplicates. For a dedicated, non command-metered Redis.
 *
 * The port is deliberately tiny — start, stop, enqueue-one-now — because
 * everything interesting (what a job does, how it logs, what counts as a
 * failure) lives in the definitions and in {@link executeJob}, shared by both
 * adapters. A scheduler that grew its own logging or retry semantics would
 * make the two modes behave differently in exactly the situations an
 * operator is trying to debug.
 *
 * Extension point (Phase 5): a new recurring job is a new
 * {@link JobDefinition} in `maintenance-jobs.ts` (licence expiry, stale
 * offer expiry). Nothing here changes. Jobs that need DDL or the owner role
 * do not belong in this module at all — see `docs/ops-jobs.md` for the
 * partition-maintenance cron that stays outside the API.
 */

/** What one run of a job reports back, for the finish log line. */
export interface JobResult {
  /**
   * Rows the job affected: rows deleted by a cleanup, or — for the drift
   * check — drifted products found. One field so the log shape is identical
   * for every job and a dashboard can graph it without per-job parsing.
   */
  rowsAffected: number;
  /** Optional extra context appended to the finish line, e.g. `drift=0`. */
  detail?: string;
}

/** One recurring job: a name, a cadence, and the work itself. */
export interface JobDefinition {
  /**
   * Stable identifier. It is the BullMQ scheduler id and job name, the timer
   * key, and the name in every log line, so renaming one is a deliberate
   * operational act (the old scheduler must be removed from Redis), not a
   * refactor.
   */
  name: string;
  /** How often the job repeats, in milliseconds. */
  intervalMs: number;
  /**
   * Delay before the first run after boot (timer mode; BullMQ schedules its
   * first iteration itself). Short and staggered per job rather than a full
   * interval: cleanups are idempotent, and a deployment that restarts more
   * often than daily would otherwise postpone a daily cleanup forever. The
   * stagger keeps three jobs from hitting the database in the same second
   * of every boot, and keeps them out of the way of boot-time traffic.
   */
  initialDelayMs: number;
  /** The work. Must be idempotent: any scheduler may run it twice. */
  run: () => Promise<JobResult>;
}

/** The slice of Nest's `Logger` the runner uses, so tests can pass a fake. */
export interface JobLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export type JobRunnerMode = 'timer' | 'bullmq';

/** A scheduler for {@link JobDefinition}s. One instance per process. */
export interface JobRunner {
  readonly mode: JobRunnerMode;
  /** Starts scheduling. Must not throw for a downed dependency. */
  start(definitions: readonly JobDefinition[]): Promise<void>;
  /** Stops scheduling and waits for in-flight work where it can. */
  stop(): Promise<void>;
  /**
   * Queues one immediate run, if the adapter has a queue. The timer adapter
   * has none and does not implement this; `JobsService.enqueueJob` falls
   * back to running the job in-process.
   */
  enqueue?(name: string): Promise<void>;
}

/**
 * Runs one job with the shared log contract: start, then rows affected and
 * duration, or the failure at `error`.
 *
 * Failure handling differs by adapter, which is what `rethrow` is for. The
 * timer adapter swallows: there is nothing to retry into, and the next tick
 * is the retry. BullMQ rethrows so the job is marked failed and its
 * attempts/backoff policy applies — swallowing there would report success
 * for work that never happened.
 */
export async function executeJob(
  definition: JobDefinition,
  logger: JobLogger,
  options: { rethrow?: boolean; now?: () => number } = {},
): Promise<JobResult | null> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  logger.log(`job ${definition.name} started`);
  try {
    const result = await definition.run();
    const detail = result.detail ? ` ${result.detail}` : '';
    logger.log(
      `job ${definition.name} finished rows=${result.rowsAffected} ` +
        `durationMs=${Math.max(0, now() - startedAt)}${detail}`,
    );
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      `job ${definition.name} failed durationMs=${Math.max(0, now() - startedAt)}: ${message}`,
    );
    if (options.rethrow) throw error;
    return null;
  }
}

interface TimerEntry {
  definition: JobDefinition;
  initialTimer: NodeJS.Timeout | null;
  intervalTimer: NodeJS.Timeout | null;
  /** The in-flight run, or null. Its presence is the overlap guard. */
  running: Promise<void> | null;
}

/**
 * In-process scheduler; the default in every environment (D9, and the
 * 2026-12-26 quota fix — see the file header).
 *
 * Three properties matter:
 *
 *   1. **Timers are `unref`ed.** A pending daily cleanup must never be the
 *      reason a process refuses to exit; shutdown hooks clear them anyway,
 *      but a test worker or CLI that boots the module graph should not hang
 *      for 24 hours on a timer nobody asked it to wait for.
 *   2. **No overlap.** If a run outlasts its interval (a slow DELETE during
 *      a database incident), the next tick is skipped and logged, not queued
 *      behind it. These jobs are idempotent cleanups; a skipped tick loses
 *      nothing and a stacked one makes the incident worse.
 *   3. **No jitter.** `RUN_JOBS=true` belongs on exactly one instance, so
 *      there is no fleet to thundering-herd against, and deterministic
 *      timing is what makes the schedule testable. The per-job initial
 *      delays provide the only stagger needed.
 */
export class TimerJobRunner implements JobRunner {
  readonly mode = 'timer' as const;
  private readonly logger: JobLogger;
  private readonly entries = new Map<string, TimerEntry>();
  private started = false;

  constructor(logger: JobLogger = new Logger('Jobs')) {
    this.logger = logger;
  }

  /** True between `start` and `stop`. */
  get isStarted(): boolean {
    return this.started;
  }

  /** Names currently scheduled, in registration order. */
  scheduledJobs(): string[] {
    return [...this.entries.keys()];
  }

  async start(definitions: readonly JobDefinition[]): Promise<void> {
    if (this.started) return;
    this.started = true;
    for (const definition of definitions) {
      const entry: TimerEntry = {
        definition,
        initialTimer: null,
        intervalTimer: null,
        running: null,
      };
      this.entries.set(definition.name, entry);
      entry.initialTimer = setTimeout(() => {
        entry.initialTimer = null;
        this.tick(entry);
        entry.intervalTimer = setInterval(() => this.tick(entry), definition.intervalMs);
        entry.intervalTimer.unref();
      }, definition.initialDelayMs);
      entry.initialTimer.unref();
    }
    this.logger.log(`job runner started (timer): ${definitions.map((d) => d.name).join(', ')}`);
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    const inFlight: Promise<void>[] = [];
    for (const entry of this.entries.values()) {
      if (entry.initialTimer) clearTimeout(entry.initialTimer);
      if (entry.intervalTimer) clearInterval(entry.intervalTimer);
      entry.initialTimer = null;
      entry.intervalTimer = null;
      if (entry.running) inFlight.push(entry.running);
    }
    this.entries.clear();
    // Graceful, but bounded by the database statement timeout: a cleanup
    // DELETE cannot outlive `DB_STATEMENT_TIMEOUT_MS`, so waiting for it
    // cannot hang shutdown indefinitely.
    await Promise.allSettled(inFlight);
    this.logger.log('job runner stopped (timer)');
  }

  private tick(entry: TimerEntry): void {
    if (entry.running) {
      this.logger.warn(`job ${entry.definition.name} skipped: previous run still in progress`);
      return;
    }
    entry.running = executeJob(entry.definition, this.logger)
      .then(() => undefined)
      .finally(() => {
        entry.running = null;
      });
  }
}
