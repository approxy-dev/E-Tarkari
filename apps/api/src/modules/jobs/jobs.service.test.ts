import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/config.module.js';
import { BullMqJobRunner } from './bullmq-job-runner.js';
import { TimerJobRunner, type JobRunner } from './job-runner.js';
import { JobsService, selectJobRunner } from './jobs.service.js';
import type { MaintenanceJobs } from './maintenance-jobs.js';

/**
 * Lifecycle and selection: `RUN_JOBS=false` starts nothing (the spec
 * acceptance), `JOB_RUNNER` alone selects the scheduler (timer by
 * default, even with Redis configured — the 2026-12-26 quota fix),
 * manual runs work either way. Direct construction with fakes — the
 * module-graph and e2e suites prove the Nest wiring.
 */

function config(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    RUN_JOBS: true,
    JOB_RUNNER: 'timer',
    REDIS_URL: undefined,
    REDIS_KEY_PREFIX: 'etarkari:',
    ...overrides,
  } as AppConfig;
}

function maintenance(): MaintenanceJobs {
  return {
    definitions: () => [
      {
        name: 'otp-cleanup',
        intervalMs: 86_400_000,
        initialDelayMs: 300_000,
        run: async () => ({ rowsAffected: 4 }),
      },
    ],
  } as unknown as MaintenanceJobs;
}

function fakeRunner(overrides: Partial<JobRunner> = {}): JobRunner & {
  startedWith: string[];
  stopped: boolean;
} {
  const runner = {
    mode: 'timer' as const,
    startedWith: [] as string[],
    stopped: false,
    start: async (definitions: readonly { name: string }[]) => {
      runner.startedWith = definitions.map((d) => d.name);
    },
    stop: async () => {
      runner.stopped = true;
    },
    ...overrides,
  };
  return runner as JobRunner & { startedWith: string[]; stopped: boolean };
}

describe('JobsService lifecycle', () => {
  it('RUN_JOBS=false starts no processors and builds no runner', async () => {
    const factory = vi.fn(() => fakeRunner());
    const service = new JobsService(config({ RUN_JOBS: false }), maintenance(), factory);
    await service.onModuleInit();
    expect(factory).not.toHaveBeenCalled();
    expect(service.isRunning).toBe(false);
    expect(service.mode).toBeNull();
    await service.onApplicationShutdown();
  });

  it('RUN_JOBS=true starts the runner with every definition', async () => {
    const runner = fakeRunner();
    const service = new JobsService(config(), maintenance(), () => runner);
    await service.onModuleInit();
    expect(service.isRunning).toBe(true);
    expect(service.mode).toBe('timer');
    expect(runner.startedWith).toEqual(['otp-cleanup']);
    await service.onApplicationShutdown();
    expect(runner.stopped).toBe(true);
    expect(service.isRunning).toBe(false);
  });

  it('shutdown without start is a no-op', async () => {
    const service = new JobsService(config({ RUN_JOBS: false }), maintenance());
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
  });
});

describe('selectJobRunner', () => {
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

  it('selects timers without Redis, and warns about single-instance', () => {
    const runner = selectJobRunner(config(), logger);
    expect(runner).toBeInstanceOf(TimerJobRunner);
    expect(runner.mode).toBe('timer');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('exactly one instance'));
  });

  it('selects timers even with Redis configured (quota regression, 2026-12-26)', () => {
    // The burn: REDIS_URL being set used to enrol the metered pilot
    // Redis as the BullMQ scheduler, whose polling exhausted the
    // 500k/month free quota in about a day. Redis presence must never
    // select BullMQ by itself; only JOB_RUNNER=bullmq may.
    const runner = selectJobRunner(config({ REDIS_URL: 'redis://127.0.0.1:6399' }), logger);
    expect(runner).toBeInstanceOf(TimerJobRunner);
    expect(runner.mode).toBe('timer');
  });

  it('selects BullMQ only on explicit JOB_RUNNER=bullmq, without opening a connection', () => {
    // Construction must not dial Redis: the factory runs at start(), which
    // this test never calls. A runner that connected here would make every
    // module-graph boot depend on Redis being up.
    const runner = selectJobRunner(
      config({ JOB_RUNNER: 'bullmq', REDIS_URL: 'redis://127.0.0.1:6399' }),
      logger,
    );
    expect(runner).toBeInstanceOf(BullMqJobRunner);
    expect(runner.mode).toBe('bullmq');
  });

  it('refuses JOB_RUNNER=bullmq without Redis, naming the fix', () => {
    expect(() => selectJobRunner(config({ JOB_RUNNER: 'bullmq' }), logger)).toThrow(
      /JOB_RUNNER=bullmq requires REDIS_URL/,
    );
  });
});

describe('manual runs', () => {
  it('runJob executes now and returns the result, even with RUN_JOBS=false', async () => {
    const service = new JobsService(config({ RUN_JOBS: false }), maintenance());
    await service.onModuleInit();
    await expect(service.runJob('otp-cleanup')).resolves.toEqual({ rowsAffected: 4 });
  });

  it('runJob refuses an unknown name', async () => {
    const service = new JobsService(config(), maintenance());
    await expect(service.runJob('licence-expiry')).rejects.toThrow(/unknown job/);
  });

  it('runJob surfaces failures to the caller', async () => {
    const failing = {
      definitions: () => [
        {
          name: 'otp-cleanup',
          intervalMs: 1,
          initialDelayMs: 1,
          run: async () => {
            throw new Error('delete failed');
          },
        },
      ],
    } as unknown as MaintenanceJobs;
    const service = new JobsService(config(), failing);
    await expect(service.runJob('otp-cleanup')).rejects.toThrow('delete failed');
  });

  it('enqueueJob goes through the queue when the runner has one', async () => {
    const enqueue = vi.fn(async () => undefined);
    const runner = fakeRunner({ mode: 'bullmq', enqueue });
    const service = new JobsService(config(), maintenance(), () => runner);
    await service.onModuleInit();
    await expect(service.enqueueJob('otp-cleanup')).resolves.toBeNull();
    expect(enqueue).toHaveBeenCalledWith('otp-cleanup');
    await service.onApplicationShutdown();
  });

  it('enqueueJob runs in-process when there is no queue (timer mode)', async () => {
    const runner = fakeRunner();
    const service = new JobsService(config(), maintenance(), () => runner);
    await service.onModuleInit();
    await expect(service.enqueueJob('otp-cleanup')).resolves.toEqual({
      rowsAffected: 4,
    });
    await service.onApplicationShutdown();
  });
});
