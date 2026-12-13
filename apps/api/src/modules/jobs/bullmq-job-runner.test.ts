import { describe, expect, it, vi } from 'vitest';
import {
  BullMqJobRunner,
  type BullMqFactory,
  type MaintenanceProcessor,
  type MaintenanceQueue,
  type MaintenanceWorker,
} from './bullmq-job-runner.js';
import type { JobDefinition, JobLogger } from './job-runner.js';

/**
 * The BullMQ adapter against a fake queue/worker: the registration contract
 * (fixed scheduler ids, intervals, retry options), processor dispatch,
 * failure rethrow, and shutdown order. No Redis server is involved — the
 * factory seam exists for exactly this, because a test suite that needs
 * Redis is a suite that does not run on this machine (R6).
 */

function fakeLogger(): JobLogger & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    log: (m) => lines.push(m),
    warn: (m) => lines.push(m),
    error: (m) => errors.push(m),
  };
}

interface Fakes {
  runner: BullMqJobRunner;
  logger: ReturnType<typeof fakeLogger>;
  upserts: Array<{ id: string; repeat: unknown; template: unknown }>;
  adds: Array<{ name: string; data: unknown; opts: unknown }>;
  closeOrder: string[];
  processor: () => MaintenanceProcessor;
}

function build(options: { upsertFails?: boolean; workerCloseFails?: boolean } = {}): Fakes {
  const logger = fakeLogger();
  const upserts: Fakes['upserts'] = [];
  const adds: Fakes['adds'] = [];
  const closeOrder: string[] = [];
  let processor: MaintenanceProcessor | undefined;

  const queue: MaintenanceQueue = {
    upsertJobScheduler: async (id, repeat, template) => {
      upserts.push({ id, repeat, template });
      if (options.upsertFails) throw new Error('redis unreachable');
      return {};
    },
    add: async (name, data, opts) => {
      adds.push({ name, data, opts });
      return {};
    },
    close: async () => {
      closeOrder.push('queue');
    },
    on: () => undefined,
  };
  const worker: MaintenanceWorker = {
    close: async () => {
      closeOrder.push('worker');
      if (options.workerCloseFails) throw new Error('close failed');
    },
    on: () => undefined,
  };
  const factory: BullMqFactory = (p) => {
    processor = p;
    return { queue, worker };
  };

  return {
    runner: new BullMqJobRunner(factory, logger),
    logger,
    upserts,
    adds,
    closeOrder,
    processor: () => {
      if (!processor) throw new Error('factory was not called');
      return processor;
    },
  };
}

function definitions(run = vi.fn(async () => ({ rowsAffected: 1 }))): JobDefinition[] {
  return [
    { name: 'otp-cleanup', intervalMs: 86_400_000, initialDelayMs: 300_000, run },
    { name: 'drift-check', intervalMs: 900_000, initialDelayMs: 60_000, run },
  ];
}

describe('BullMqJobRunner', () => {
  it('registers one repeatable scheduler per job, keyed by the fixed job name', async () => {
    const fakes = build();
    await fakes.runner.start(definitions());
    expect(fakes.runner.isStarted).toBe(true);
    expect(fakes.upserts).toEqual([
      {
        id: 'otp-cleanup',
        repeat: { every: 86_400_000 },
        template: {
          name: 'otp-cleanup',
          data: {},
          opts: expect.objectContaining({ attempts: 3 }),
        },
      },
      {
        id: 'drift-check',
        repeat: { every: 900_000 },
        template: {
          name: 'drift-check',
          data: {},
          opts: expect.objectContaining({ attempts: 3 }),
        },
      },
    ]);
    expect(fakes.logger.lines.some((l) => l.includes('bullmq'))).toBe(true);
    await fakes.runner.stop();
  });

  it('start is idempotent (a restart upserts, it does not stack)', async () => {
    const fakes = build();
    await fakes.runner.start(definitions());
    await fakes.runner.start(definitions());
    expect(fakes.upserts).toHaveLength(2);
    await fakes.runner.stop();
  });

  it('dispatches by job name through the shared log contract', async () => {
    const run = vi.fn(async () => ({ rowsAffected: 9 }));
    const fakes = build();
    await fakes.runner.start(definitions(run));
    const result = await fakes.processor()({ name: 'otp-cleanup' });
    expect(result).toEqual({ rowsAffected: 9 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fakes.logger.lines).toContain('job otp-cleanup started');
    expect(fakes.logger.lines.some((l) => l.startsWith('job otp-cleanup finished rows=9'))).toBe(
      true,
    );
    await fakes.runner.stop();
  });

  it('rethrows job failures so BullMQ applies attempts/backoff', async () => {
    const run = vi.fn(async () => {
      throw new Error('delete failed');
    });
    const fakes = build();
    await fakes.runner.start(definitions(run));
    await expect(fakes.processor()({ name: 'drift-check' })).rejects.toThrow('delete failed');
    expect(fakes.logger.errors.some((l) => l.includes('job drift-check failed'))).toBe(true);
    await fakes.runner.stop();
  });

  it('fails an unknown job name loudly instead of dropping it', async () => {
    const fakes = build();
    await fakes.runner.start(definitions());
    await expect(fakes.processor()({ name: 'licence-expiry' })).rejects.toThrow(
      /unknown maintenance job/,
    );
    await fakes.runner.stop();
  });

  it('enqueue adds a one-off job with the retry policy', async () => {
    const fakes = build();
    await fakes.runner.start(definitions());
    await fakes.runner.enqueue('drift-check');
    expect(fakes.adds).toEqual([
      { name: 'drift-check', data: {}, opts: expect.objectContaining({ attempts: 3 }) },
    ]);
    await expect(fakes.runner.enqueue('nope')).rejects.toThrow(/unknown job/);
    await fakes.runner.stop();
    await expect(fakes.runner.enqueue('drift-check')).rejects.toThrow(/not started/);
  });

  it('a Redis failure at registration is logged, not thrown (boot must serve)', async () => {
    const fakes = build({ upsertFails: true });
    await expect(fakes.runner.start(definitions())).resolves.toBeUndefined();
    expect(fakes.logger.errors.some((l) => l.includes('could not register'))).toBe(true);
    await fakes.runner.stop();
  });

  it('stop closes the worker before the queue, and is idempotent', async () => {
    const fakes = build();
    await fakes.runner.start(definitions());
    await fakes.runner.stop();
    expect(fakes.closeOrder).toEqual(['worker', 'queue']);
    expect(fakes.runner.isStarted).toBe(false);
    await fakes.runner.stop();
    expect(fakes.closeOrder).toEqual(['worker', 'queue']);
  });

  it('a close failure is logged and the other close still happens', async () => {
    const fakes = build({ workerCloseFails: true });
    await fakes.runner.start(definitions());
    await expect(fakes.runner.stop()).resolves.toBeUndefined();
    expect(fakes.closeOrder).toEqual(['worker', 'queue']);
    expect(fakes.logger.errors.some((l) => l.includes('closing maintenance worker'))).toBe(true);
  });
});
