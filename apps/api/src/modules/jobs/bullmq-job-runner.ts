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
 * BullMQ adapter for the job-runner port (T2.17, D9): used only when
 * `REDIS_URL` is set, which production always is (the env schema refuses
 * production without it). Queue name `maintenance`, one repeatable scheduler
 * per job.
 *
 * Scheduling uses `upsertJobScheduler` with the job name as the scheduler
 * id — the fixed-id, idempotent-across-restarts registration the spec asks
 * for. Upserting on every boot updates the existing scheduler instead of
 * creating a second one, so a redeploy cannot double the cadence. (The older
 * `add(..., { repeat, jobId })` shape does not give that guarantee: the
 * repeatable key is derived from the repeat options, so changing an interval
 * strands the old schedule in Redis.)
 *
 * Why BullMQ is a dependency at all, given no Redis is reachable on the
 * development machine: it is the production scheduler, it is ESM-clean
 * (`dist/esm` types, named imports resolve under NodeNext), and its
 * `ioredis` peer is the client the cache already uses — one Redis library,
 * one connection discipline. The cost is five transitive packages
 * (`cron-parser`, `msgpackr`, `node-abort-controller`, `semver`, `tslib`;
 * the last two were already in the tree). It is only ever *constructed* when
 * Redis is configured; importing the module opens no socket, and the test
 * suite drives this adapter through a fake queue/worker factory, so no test
 * needs a Redis server.
 *
 * Failure posture mirrors the cache module: a Redis outage at boot must not
 * stop the API from serving. Scheduler upserts are raced against a timeout
 * and failures are logged at `error`, not thrown — the worker keeps
 * reconnecting, and queued upsert commands land when Redis returns. Jobs
 * simply do not run until then, which the error log says out loud.
 */

/** Queue name. Part of the operational contract; dashboards key on it. */
export const MAINTENANCE_QUEUE = 'maintenance';

/** How long boot waits for Redis before logging and serving anyway. */
const START_TIMEOUT_MS = 10_000;
/** How long shutdown waits for the worker/queue to close. */
const STOP_TIMEOUT_MS = 10_000;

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
  private queue: MaintenanceQueue | null = null;
  private worker: MaintenanceWorker | null = null;
  private definitions = new Map<string, JobDefinition>();

  constructor(factory: BullMqFactory, logger: JobLogger = new Logger('Jobs')) {
    this.factory = factory;
    this.logger = logger;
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
    queue.on('error', (error) => {
      this.logger.error(`maintenance queue error: ${error.message}`);
    });
    worker.on('error', ((error: Error) => {
      this.logger.error(`maintenance worker error: ${error.message}`);
    }) as (...args: never[]) => void);
    worker.on('failed', ((job: MaintenanceJob | undefined, error: Error) => {
      // executeJob already logged the failure with duration; this line ties
      // it to BullMQ's attempt bookkeeping.
      this.logger.error(
        `maintenance job ${job?.name ?? 'unknown'} failed in queue: ${error.message}`,
      );
    }) as (...args: never[]) => void);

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
      this.logger.log(
        `job runner started (bullmq, queue=${MAINTENANCE_QUEUE}): ` +
          definitions.map((d) => d.name).join(', '),
      );
    } catch (error) {
      // Not fatal: see the file header. The upserts stay queued in ioredis
      // and land when Redis returns; until then no maintenance job runs.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `job runner could not register maintenance schedulers: ${message}. ` +
          'The API will serve, but maintenance jobs will not run until Redis ' +
          'is reachable and the process restarts or the queued registration lands.',
      );
    }
  }

  async stop(): Promise<void> {
    const worker = this.worker;
    const queue = this.queue;
    this.worker = null;
    this.queue = null;
    this.definitions.clear();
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
