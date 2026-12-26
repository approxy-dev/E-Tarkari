import { Logger } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  executeJob,
  type JobDefinition,
  type JobLogger,
  type JobResult,
  type JobRunner,
} from './job-runner.js';

/**
 * BullMQ adapter for the job-runner port (T2.17, D9): used only on
 * explicit opt-in (`JOB_RUNNER=bullmq`, which requires `REDIS_URL`).
 * The default is in-process timers even in production — this adapter's
 * background polling burned the pilot's 500k-command/month metered
 * Redis quota in about a day (2026-12-26), so it belongs on a
 * dedicated, non command-metered Redis only. Queue name `maintenance`,
 * one repeatable scheduler per job.
 *
 * Scheduling uses `upsertJobScheduler` with the job name as the scheduler
 * id — the fixed-id, idempotent-across-restarts registration the spec asks
 * for. Upserting on every boot updates the existing scheduler instead of
 * creating a second one, so a redeploy cannot double the cadence. (The older
 * `add(..., { repeat, jobId })` shape does not give that guarantee: the
 * repeatable key is derived from the repeat options, so changing an interval
 * strands the old schedule in Redis.)
 *
 * Why BullMQ is a dependency at all, given timers are the default: it is
 * the opt-in scheduler for a future multi-instance deployment on a
 * dedicated Redis, it is ESM-clean (`dist/esm` types, named imports
 * resolve under NodeNext), and its `ioredis` peer is the client the
 * cache already uses — one Redis library, one connection discipline.
 * The cost is five transitive packages (`cron-parser`, `msgpackr`,
 * `node-abort-controller`, `semver`, `tslib`; the last two were already
 * in the tree). It is only ever *constructed* under `JOB_RUNNER=bullmq`;
 * importing the module opens no socket, and the test suite drives this
 * adapter through a fake queue/worker factory, so no test needs a Redis
 * server.
 *
 * Failure posture mirrors the cache module: a Redis outage at boot must not
 * stop the API from serving. Registration is therefore **not awaited** by
 * `start` (which `onModuleInit` awaits before `listen`): a down Redis used
 * to add the full registration timeout (~10 s) to every boot. Upserts are
 * issued immediately, raced against a timeout in the background, and
 * failures are logged at `error`, not thrown — the worker keeps
 * reconnecting, queued upsert commands land when Redis returns, and the
 * re-registration tick below is the retry. Jobs simply do not run until
 * then, which the error log says out loud. Liveness probes should target
 * the HTTP listener, which now binds without waiting on Redis.
 *
 * Registration is also re-asserted periodically (T11.02, measured live):
 * the schedulers themselves live in Redis, so a flush, a failover to an
 * empty replica, or a restore from before they existed deletes the
 * schedule while every process stays healthy — jobs then never fire
 * again until an API restart, with no error anywhere. Re-upserting is
 * cadence-neutral (verified live: an existing scheduler's `next` does not
 * move). The interval is fifteen minutes, not the original one: at one
 * upsert per job per minute the re-registration alone was ~19 commands a
 * minute (~800k/month, more than the pilot's whole metered quota) to
 * bound an outage that a Redis flush already announces through the
 * rate-limit/deny-list reset. Fifteen minutes bounds the same outage to
 * a quarter hour at 1/15th of the command cost; the queued upserts from
 * boot still land immediately when Redis merely blips.
 */

/** Queue name. Part of the operational contract; dashboards key on it. */
export const MAINTENANCE_QUEUE = 'maintenance';

/** How long boot waits for Redis before logging and serving anyway. */
const START_TIMEOUT_MS = 10_000;
/** How long shutdown waits for the worker/queue to close. */
const STOP_TIMEOUT_MS = 10_000;

/**
 * How often scheduler registration is re-asserted (see the file header).
 * Fifteen minutes: the original one-minute tick cost one upsert command
 * per job per minute and was, by itself, enough to exhaust a metered
 * free-tier Redis quota; fifteen minutes keeps the self-heal while
 * cutting that background cost by 15×.
 */
export const REREGISTER_INTERVAL_MS = 15 * 60_000;

/**
 * Worker long-poll when the queue is empty, seconds (BullMQ default 5).
 * Maintenance jobs are scheduled, not latency-sensitive queue work: a
 * manual enqueue arriving on an empty queue may wait up to this long to
 * be picked up, which is fine for cleanups and 12× fewer idle blocking
 * pops than the default. (While delayed scheduler iterations exist —
 * the steady state — BullMQ caps the block at its own 10 s ceiling
 * regardless; this governs the drained/empty case.)
 */
export const WORKER_DRAIN_DELAY_SECONDS = 60;

/**
 * How often the worker checks for stalled jobs (BullMQ default 30 s,
 * one script command per check ≈ 86k commands/month idle). Five minutes
 * bounds stall recovery for these idempotent jobs — a worker dying
 * mid-run pauses that job's scheduler chain for at most this long —
 * at 1/10th of the idle command cost.
 */
export const WORKER_STALLED_INTERVAL_MS = 5 * 60_000;

/**
 * Retry policy for one job execution. Maintenance work is idempotent, so
 * retrying is safe; three attempts over a few minutes rides out a database
 * restart, and after that the next scheduled run is the retry. Completed and
 * failed jobs are kept in bounded numbers for inspection, not forever —
 * Redis is not an audit log.
 */
const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 60_000 },
  removeOnComplete: { count: 50 },
  removeOnFail: { count: 100 },
};

/** The slice of BullMQ's `Queue` this adapter uses. Faked in tests. */
export interface MaintenanceQueue {
  upsertJobScheduler(
    id: string,
    repeat: { every: number },
    template: { name: string; data: Record<string, never>; opts: typeof JOB_OPTIONS },
  ): Promise<unknown>;
  add(name: string, data: Record<string, never>, opts: typeof JOB_OPTIONS): Promise<unknown>;
  close(): Promise<void>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

/** The slice of BullMQ's `Worker` this adapter uses. Faked in tests. */
export interface MaintenanceWorker {
  close(): Promise<void>;
  on(event: 'error' | 'failed', listener: (...args: never[]) => void): unknown;
}

/** What the processor receives: just the job name. Data is always empty. */
export interface MaintenanceJob {
  name: string;
}

export type MaintenanceProcessor = (job: MaintenanceJob) => Promise<JobResult | null>;

/**
 * Builds the queue and worker. Injected so tests can substitute fakes and
 * assert the registration contract without a Redis server; the default
 * factory below is the only place BullMQ and ioredis are constructed.
 */
export type BullMqFactory = (processor: MaintenanceProcessor) => {
  queue: MaintenanceQueue;
  worker: MaintenanceWorker;
};

export class BullMqJobRunner implements JobRunner {
  readonly mode = 'bullmq' as const;
  private readonly logger: JobLogger;
  private readonly factory: BullMqFactory;
  private readonly reregisterIntervalMs: number;
  private queue: MaintenanceQueue | null = null;
  private worker: MaintenanceWorker | null = null;
  private definitions = new Map<string, JobDefinition>();
  private reregisterTimer: NodeJS.Timeout | null = null;
  /** Last error-log time per BullMQ object, for the one-a-minute throttle. */
  private lastErrorLogAt = new Map<string, number>();
  /** Last registration outcome, so recovery is logged once, not every tick. */
  private registrationOk: boolean | null = null;

  constructor(
    factory: BullMqFactory,
    logger: JobLogger = new Logger('Jobs'),
    options: { reregisterIntervalMs?: number } = {},
  ) {
    this.factory = factory;
    this.logger = logger;
    this.reregisterIntervalMs = options.reregisterIntervalMs ?? REREGISTER_INTERVAL_MS;
  }

  /** True between `start` and `stop`. */
  get isStarted(): boolean {
    return this.queue !== null;
  }

  async start(definitions: readonly JobDefinition[]): Promise<void> {
    if (this.queue) return;
    this.definitions = new Map(definitions.map((d) => [d.name, d]));

    const { queue, worker } = this.factory((job) => this.process(job));
    this.queue = queue;
    this.worker = worker;

    // An unhandled 'error' event on either object terminates the process.
    // Redis being down is an operational state to log, not a crash.
    // Throttled to one line a minute per object (T11.02, measured live:
    // an unthrottled outage wrote ~100 error lines a minute per instance
    // from BullMQ's reconnect loop — the cache store already throttles
    // for exactly this reason, and an outage must not fill the disk).
    queue.on('error', (error) => {
      this.logThrottled('queue', `maintenance queue error: ${error.message}`);
    });
    worker.on('error', ((error: Error) => {
      this.logThrottled('worker', `maintenance worker error: ${error.message}`);
    }) as (...args: never[]) => void);
    worker.on('failed', ((job: MaintenanceJob | undefined, error: Error) => {
      // executeJob already logged the failure with duration; this line ties
      // it to BullMQ's attempt bookkeeping.
      this.logger.error(
        `maintenance job ${job?.name ?? 'unknown'} failed in queue: ${error.message}`,
      );
    }) as (...args: never[]) => void);

    this.logger.log(
      `job runner started (bullmq, queue=${MAINTENANCE_QUEUE}): ` +
        definitions.map((d) => d.name).join(', '),
    );
    // Fire-and-forget: see the file header. registerSchedulers never
    // throws; its outcome is logged there.
    void this.registerSchedulers(definitions);
    // Re-assert registration for the life of the process (file header):
    // a Redis flush/failover deletes the schedulers, and without this
    // the jobs silently never fire again. `unref` so the timer alone
    // never keeps a shutting-down process alive.
    if (this.reregisterIntervalMs > 0) {
      this.reregisterTimer = setInterval(() => {
        void this.registerSchedulers(definitions);
      }, this.reregisterIntervalMs);
      this.reregisterTimer.unref();
    }
  }

  /**
   * Upserts every scheduler once. Returns whether Redis accepted them.
   * Never throws: a down Redis is an operational state to log, and the
   * next re-registration tick (or the queued upserts landing) is the
   * retry. Recovery after a failure is logged; steady-state success is
   * silent so the tick does not spam a line a minute.
   */
  private async registerSchedulers(definitions: readonly JobDefinition[]): Promise<boolean> {
    const queue = this.queue;
    if (!queue) return false;
    try {
      await withTimeout(
        Promise.all(
          definitions.map((definition) =>
            queue.upsertJobScheduler(
              definition.name,
              { every: definition.intervalMs },
              { name: definition.name, data: {}, opts: JOB_OPTIONS },
            ),
          ),
        ),
        START_TIMEOUT_MS,
      );
      if (this.registrationOk === false) {
        this.logger.log('maintenance schedulers re-registered after Redis failure');
      }
      this.registrationOk = true;
      return true;
    } catch (error) {
      // Not fatal: see the file header. The upserts stay queued in ioredis
      // and land when Redis returns; until then no maintenance job runs.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `job runner could not register maintenance schedulers: ${message}. ` +
          'The API will serve, but maintenance jobs will not run until Redis ' +
          'is reachable and registration lands (retried every ' +
          `${Math.round(this.reregisterIntervalMs / 1000)}s).`,
      );
      this.registrationOk = false;
      return false;
    }
  }

  async stop(): Promise<void> {
    if (this.reregisterTimer) {
      clearInterval(this.reregisterTimer);
      this.reregisterTimer = null;
    }
    const worker = this.worker;
    const queue = this.queue;
    this.worker = null;
    this.queue = null;
    this.definitions.clear();
    this.registrationOk = null;
    if (!worker && !queue) return;
    // Worker first: it stops taking new jobs and waits for the active one,
    // so a cleanup is not cut in half by the queue closing under it.
    for (const [label, close] of [
      ['worker', () => worker?.close()],
      ['queue', () => queue?.close()],
    ] as const) {
      try {
        await withTimeout(Promise.resolve(close()), STOP_TIMEOUT_MS);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`closing maintenance ${label} failed: ${message}`);
      }
    }
    this.logger.log('job runner stopped (bullmq)');
  }

  /** Queues one immediate run of a named job (manual/ops trigger). */
  async enqueue(name: string): Promise<void> {
    if (!this.queue) throw new Error('job runner is not started');
    if (!this.definitions.has(name)) throw new Error(`unknown job: ${name}`);
    await this.queue.add(name, {}, JOB_OPTIONS);
  }

  /** One error line a minute per source; the outage stays visible, bounded. */
  private logThrottled(source: string, message: string): void {
    const now = Date.now();
    if (now - (this.lastErrorLogAt.get(source) ?? 0) < 60_000) return;
    this.lastErrorLogAt.set(source, now);
    this.logger.error(message);
  }

  private async process(job: MaintenanceJob): Promise<JobResult | null> {
    const definition = this.definitions.get(job.name);
    if (!definition) {
      // A job in Redis that this build does not know: a rename, or a newer
      // deployment wrote it. Fail it loudly rather than silently dropping
      // scheduled work.
      throw new Error(`unknown maintenance job: ${job.name}`);
    }
    // Rethrow so BullMQ marks the job failed and applies attempts/backoff.
    return executeJob(definition, this.logger, { rethrow: true });
  }
}

/**
 * The production factory: real BullMQ queue and worker over ioredis.
 *
 * Two connections, because the worker's blocking commands must not share a
 * socket with the queue's. `maxRetriesPerRequest: null` is BullMQ's
 * requirement for blocking connections — the cache store's fail-fast setting
 * would abort the worker's blocking pop. The offline queue stays enabled
 * (the ioredis default) so scheduler upserts issued during a Redis outage
 * are delivered when it returns instead of being dropped.
 *
 * Keys are namespaced under the same `REDIS_KEY_PREFIX` as the cache
 * (`etarkari:bull:maintenance:...`), so two environments sharing one Redis
 * cannot run each other's jobs.
 */
export function createBullMqFactory(redisUrl: string, keyPrefix: string): BullMqFactory {
  return (processor) => {
    const prefix = keyPrefix ? `${keyPrefix}bull` : 'bull';
    const queueConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const workerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const queue = new Queue(MAINTENANCE_QUEUE, {
      connection: queueConnection,
      prefix,
      defaultJobOptions: JOB_OPTIONS,
    });
    const worker = new Worker(MAINTENANCE_QUEUE, processor, {
      connection: workerConnection,
      prefix,
      // Serial on purpose: maintenance jobs are light, and running them one
      // at a time makes overlap between a manual enqueue and a scheduled
      // run impossible rather than merely idempotent.
      concurrency: 1,
      // Idle-polling cost control (see the constants): BullMQ's defaults
      // (5 s drain, 30 s stalled check) are tuned for latency-sensitive
      // queues and are pure quota burn for scheduled maintenance.
      drainDelay: WORKER_DRAIN_DELAY_SECONDS,
      stalledInterval: WORKER_STALLED_INTERVAL_MS,
    });
    return {
      queue: queue as unknown as MaintenanceQueue,
      worker: worker as unknown as MaintenanceWorker,
    };
  };
}

/** Races a promise against a timeout; the loser keeps running, unobserved. */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
