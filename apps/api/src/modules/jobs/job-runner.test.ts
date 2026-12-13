import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeJob, TimerJobRunner, type JobDefinition, type JobLogger } from './job-runner.js';

/**
 * Timer scheduling against fake timers: first run after the initial delay,
 * then on the interval; overlap skipped, not stacked; failure logged and
 * the schedule survives it; shutdown clears timers and waits for the
 * in-flight run.
 */

function fakeLogger(): JobLogger & { lines: string[]; errors: string[]; warns: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  const warns: string[] = [];
  return {
    lines,
    errors,
    warns,
    log: (m) => lines.push(m),
    warn: (m) => warns.push(m),
    error: (m) => errors.push(m),
  };
}

function definition(overrides: Partial<JobDefinition> = {}): JobDefinition {
  return {
    name: 'test-job',
    intervalMs: 1000,
    initialDelayMs: 100,
    run: async () => ({ rowsAffected: 2 }),
    ...overrides,
  };
}

describe('executeJob', () => {
  it('logs start, rows and duration', async () => {
    const logger = fakeLogger();
    let now = 1000;
    const result = await executeJob(
      definition({
        run: async () => {
          now = 1250;
          return { rowsAffected: 5, detail: 'drift=5' };
        },
      }),
      logger,
      { now: () => now },
    );
    expect(result).toEqual({ rowsAffected: 5, detail: 'drift=5' });
    expect(logger.lines).toEqual([
      'job test-job started',
      'job test-job finished rows=5 durationMs=250 drift=5',
    ]);
    expect(logger.errors).toEqual([]);
  });

  it('logs failure at error and swallows it by default', async () => {
    const logger = fakeLogger();
    const result = await executeJob(
      definition({
        run: async () => {
          throw new Error('database is down');
        },
      }),
      logger,
    );
    expect(result).toBeNull();
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]).toContain('job test-job failed');
    expect(logger.errors[0]).toContain('database is down');
  });

  it('rethrows when asked, after logging (the BullMQ contract)', async () => {
    const logger = fakeLogger();
    await expect(
      executeJob(
        definition({
          run: async () => {
            throw new Error('boom');
          },
        }),
        logger,
        { rethrow: true },
      ),
    ).rejects.toThrow('boom');
    expect(logger.errors).toHaveLength(1);
  });
});

describe('TimerJobRunner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs first after the initial delay, then on the interval', async () => {
    const run = vi.fn(async () => ({ rowsAffected: 0 }));
    const runner = new TimerJobRunner(fakeLogger());
    await runner.start([definition({ run })]);
    expect(runner.isStarted).toBe(true);
    expect(runner.scheduledJobs()).toEqual(['test-job']);

    await vi.advanceTimersByTimeAsync(99);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(run).toHaveBeenCalledTimes(5);

    await runner.stop();
  });

  it('start is idempotent', async () => {
    const run = vi.fn(async () => ({ rowsAffected: 0 }));
    const runner = new TimerJobRunner(fakeLogger());
    await runner.start([definition({ run })]);
    await runner.start([definition({ run })]);
    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(1);
    await runner.stop();
  });

  it('skips a tick while the previous run is still in progress', async () => {
    const logger = fakeLogger();
    let release: (() => void) | undefined;
    const run = vi.fn(
      () =>
        new Promise<{ rowsAffected: number }>((resolve) => {
          release = () => resolve({ rowsAffected: 1 });
        }),
    );
    const runner = new TimerJobRunner(logger);
    await runner.start([definition({ run })]);

    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(1);
    // Two interval ticks pass during the long run: both skipped.
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(logger.warns).toHaveLength(2);
    expect(logger.warns[0]).toContain('skipped: previous run still in progress');

    release?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    release?.();
    await runner.stop();
  });

  it('a failing job is logged and the schedule continues', async () => {
    const logger = fakeLogger();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('transient');
      return { rowsAffected: 0 };
    });
    const runner = new TimerJobRunner(logger);
    await runner.start([definition({ run })]);

    await vi.advanceTimersByTimeAsync(100);
    expect(logger.errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(logger.lines.some((l) => l.includes('finished'))).toBe(true);
    await runner.stop();
  });

  it('stop clears timers so nothing runs afterwards', async () => {
    const run = vi.fn(async () => ({ rowsAffected: 0 }));
    const runner = new TimerJobRunner(fakeLogger());
    await runner.start([definition({ run })]);
    await runner.stop();
    expect(runner.isStarted).toBe(false);
    expect(runner.scheduledJobs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).not.toHaveBeenCalled();
  });

  it('stop waits for the in-flight run to finish', async () => {
    let release: (() => void) | undefined;
    const run = vi.fn(
      () =>
        new Promise<{ rowsAffected: number }>((resolve) => {
          release = () => resolve({ rowsAffected: 1 });
        }),
    );
    const runner = new TimerJobRunner(fakeLogger());
    await runner.start([definition({ run })]);
    await vi.advanceTimersByTimeAsync(100);
    expect(run).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = runner.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    release?.();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('stop before start is a no-op', async () => {
    const runner = new TimerJobRunner(fakeLogger());
    await expect(runner.stop()).resolves.toBeUndefined();
  });
});
