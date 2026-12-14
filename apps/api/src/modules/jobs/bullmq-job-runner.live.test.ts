import { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { BullMqJobRunner, createBullMqFactory } from './bullmq-job-runner.js';
import type { JobLogger } from './job-runner.js';

/**
 * T11.01: the BullMQ adapter against a real Redis — scheduler
 * registration, queue, worker and manual enqueue end to end. The
 * fake-factory suite (`bullmq-job-runner.test.ts`) proves the
 * registration contract; only a live server proves BullMQ accepts
 * it. Same skip discipline as the cache contract: skipped without a
 * reachable server, but when `TEST_REDIS_URL` is set explicitly
 * (CI) an unreachable server fails the run instead of skipping.
 * The probe runs at collection time because `describe.skipIf` is
 * evaluated when the suite is defined.
 */

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';
const REDIS_REQUIRED = process.env.TEST_REDIS_URL !== undefined;

async function probeRedis(): Promise<boolean> {
  const client = new Redis(REDIS_URL, {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    return (await client.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    client.disconnect();
  }
}

const redisAvailable = await probeRedis();

if (!redisAvailable) {
  if (REDIS_REQUIRED) {
    throw new Error(
      `TEST_REDIS_URL is set (${REDIS_URL}) but Redis is unreachable; ` +
        'refusing to skip the live BullMQ suite.',
    );
  }
  console.warn(`[jobs] Redis at ${REDIS_URL} unreachable; the live BullMQ suite is skipped.`);
}

const silentLogger: JobLogger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

describe.skipIf(!redisAvailable)('BullMqJobRunner (live Redis)', () => {
  it('registers a scheduler and runs an enqueued job exactly once', async () => {
    // Unique key prefix per run: a shared Redis must not see another
    // run's queue, schedulers or jobs.
    const run = Math.random().toString(36).slice(2, 10);
    const prefix = `test:${run}:`;
    let runs = 0;
    const runner = new BullMqJobRunner(createBullMqFactory(REDIS_URL, prefix), silentLogger);
    try {
      await runner.start([
        {
          name: 'live-probe',
          // One hour: the scheduler must register without firing
          // during the test; the manual enqueue is the run we count.
          intervalMs: 3_600_000,
          initialDelayMs: 3_600_000,
          run: () => {
            runs += 1;
            return Promise.resolve({ rowsAffected: 1 });
          },
        },
      ]);
      expect(runner.isStarted).toBe(true);

      const waitForRuns = async (target: number): Promise<void> => {
        const deadline = Date.now() + 15_000;
        while (runs < target && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      };

      // BullMQ runs a newly registered scheduler's first iteration
      // immediately (observed live, T11.01), whatever the interval.
      // That run is the scheduler proof; baseline it before counting
      // the manual enqueue.
      await waitForRuns(1);
      expect(runs).toBeGreaterThanOrEqual(1);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const baseline = runs;

      await runner.enqueue('live-probe');
      await waitForRuns(baseline + 1);
      expect(runs).toBe(baseline + 1);

      // Give a duplicate delivery a chance to appear, then assert
      // the enqueue produced one run, not two.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(runs).toBe(baseline + 1);
    } finally {
      await runner.stop();
      const cleanup = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
      cleanup.on('error', () => undefined);
      try {
        const keys = await cleanup.keys(`${prefix}*`);
        if (keys.length > 0) await cleanup.del(...keys);
      } finally {
        cleanup.disconnect();
      }
    }
  }, 30_000);

  it('re-registers its scheduler after the Redis keys are wiped (T11.02)', async () => {
    // Measured live against the real API: FLUSHALL deletes the
    // schedulers, every process stays healthy, and no job ever fires
    // again until an API restart. The runner re-asserts registration
    // periodically; deleting this run's keys simulates the flush
    // without touching a shared server's other data.
    const run = Math.random().toString(36).slice(2, 10);
    const prefix = `test:${run}:`;
    let runs = 0;
    const runner = new BullMqJobRunner(createBullMqFactory(REDIS_URL, prefix), silentLogger, {
      reregisterIntervalMs: 500,
    });
    const admin = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
    admin.on('error', () => undefined);
    try {
      await runner.start([
        {
          name: 'live-heal-probe',
          intervalMs: 3_600_000,
          initialDelayMs: 3_600_000,
          run: () => {
            runs += 1;
            return Promise.resolve({ rowsAffected: 1 });
          },
        },
      ]);
      const waitForRuns = async (target: number): Promise<void> => {
        const deadline = Date.now() + 15_000;
        while (runs < target && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      };
      await waitForRuns(1);
      expect(runs).toBeGreaterThanOrEqual(1);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const baseline = runs;

      const keys = await admin.keys(`${prefix}*`);
      expect(keys.length).toBeGreaterThan(0);
      await admin.del(...keys);

      // Within a few re-registration ticks the scheduler exists again
      // and its first iteration runs the job.
      await waitForRuns(baseline + 1);
      expect(runs).toBeGreaterThanOrEqual(baseline + 1);
      const healed = await admin.keys(`${prefix}bull:maintenance:repeat:*`);
      expect(healed.length).toBeGreaterThan(0);
    } finally {
      await runner.stop();
      try {
        const keys = await admin.keys(`${prefix}*`);
        if (keys.length > 0) await admin.del(...keys);
      } finally {
        admin.disconnect();
      }
    }
  }, 30_000);
});
