import { describe, expect, it, vi } from 'vitest';
import type { DbService, TxClient } from '../../db/db.service.js';
import {
  DRIFT_CHECK_JOB,
  MaintenanceJobs,
  OTP_CLEANUP_JOB,
  REFRESH_CLEANUP_JOB,
  type DriftAlertHook,
} from './maintenance-jobs.js';

/**
 * The job functions against a fake database: SQL shape, cutoff arithmetic,
 * null actor, drift parsing and alerting. The integration suite
 * (`test/jobs.integration.test.ts`) proves the same statements against real
 * PostgreSQL; this file proves the boundary math without backdating rows.
 */

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

interface Fakes {
  jobs: MaintenanceJobs;
  queries: Array<{ text: string; params: readonly unknown[] }>;
  txActors: Array<string | null>;
  driftAlerts: number[];
}

function build(options: { rowCount?: number; driftCount?: string } = {}): Fakes {
  const queries: Fakes['queries'] = [];
  const txActors: Fakes['txActors'] = [];
  const driftAlerts: number[] = [];

  const client = {
    query: async (text: string, params: readonly unknown[] = []) => {
      queries.push({ text, params });
      return { rows: [], rowCount: options.rowCount ?? 0 };
    },
  } as unknown as TxClient;

  const db = {
    withTx: async <T>(actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> => {
      txActors.push(actor);
      return fn(client);
    },
    queryOne: async (text: string, params: readonly unknown[] = []) => {
      queries.push({ text, params });
      return { count: options.driftCount ?? '0' };
    },
  } as unknown as DbService;

  const hook: DriftAlertHook = {
    onInventoryDrift: (n) => driftAlerts.push(n),
  };

  return { jobs: new MaintenanceJobs(db, hook), queries, txActors, driftAlerts };
}

describe('MaintenanceJobs definitions', () => {
  it('registers the three spec jobs with their cadences and staggered first runs', () => {
    const { jobs } = build();
    const definitions = jobs.definitions(() => NOW);
    expect(definitions.map((d) => [d.name, d.intervalMs, d.initialDelayMs])).toEqual([
      [OTP_CLEANUP_JOB, DAY_MS, 5 * 60 * 1000],
      [REFRESH_CLEANUP_JOB, DAY_MS, 6 * 60 * 1000],
      [DRIFT_CHECK_JOB, 15 * 60 * 1000, 60 * 1000],
    ]);
  });

  it('reads the clock at run time, not definition time', async () => {
    const fakes = build();
    let now = NOW;
    const [otp] = fakes.jobs.definitions(() => now);
    now = NOW + DAY_MS;
    await otp?.run();
    expect(fakes.queries[0]?.params[0]).toEqual(new Date(NOW));
  });
});

describe('otp-cleanup', () => {
  it('deletes rows created more than a day ago, as a null-actor transaction', async () => {
    const fakes = build({ rowCount: 7 });
    const result = await fakes.jobs.deleteExpiredOtpCodes(NOW);
    expect(result).toEqual({ rowsAffected: 7 });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries).toHaveLength(1);
    expect(fakes.queries[0]?.text).toBe('DELETE FROM otp_codes WHERE created_at < $1');
    expect(fakes.queries[0]?.params).toEqual([new Date(NOW - DAY_MS)]);
  });

  it('reports zero when rowCount is null', async () => {
    const fakes = build({ rowCount: undefined });
    // The fake returns rowCount 0 by default; force the null path directly.
    const jobs = fakes.jobs as unknown as {
      db: { withTx: (a: null, fn: (c: TxClient) => Promise<unknown>) => Promise<unknown> };
    };
    jobs.db.withTx = async (_actor, fn) =>
      fn({ query: async () => ({ rows: [], rowCount: null }) } as unknown as TxClient);
    await expect(fakes.jobs.deleteExpiredOtpCodes(NOW)).resolves.toEqual({
      rowsAffected: 0,
    });
  });
});

describe('refresh-cleanup', () => {
  it('deletes rows expired more than seven days ago', async () => {
    const fakes = build({ rowCount: 3 });
    const result = await fakes.jobs.deleteExpiredRefreshTokens(NOW);
    expect(result).toEqual({ rowsAffected: 3 });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries[0]?.text).toBe('DELETE FROM refresh_tokens WHERE expires_at < $1');
    expect(fakes.queries[0]?.params).toEqual([new Date(NOW - 7 * DAY_MS)]);
  });
});

describe('drift-check', () => {
  it('is silent when the view is empty', async () => {
    const fakes = build({ driftCount: '0' });
    const result = await fakes.jobs.checkInventoryDrift();
    expect(result).toEqual({ rowsAffected: 0, detail: 'drift=0' });
    expect(fakes.driftAlerts).toEqual([]);
    expect(fakes.queries[0]?.text).toContain('v_inventory_drift');
    // A read: no transaction, no actor.
    expect(fakes.txActors).toEqual([]);
  });

  it('alerts through the hook when drift is non-zero', async () => {
    const fakes = build({ driftCount: '4' });
    const result = await fakes.jobs.checkInventoryDrift();
    expect(result).toEqual({ rowsAffected: 4, detail: 'drift=4' });
    expect(fakes.driftAlerts).toEqual([4]);
  });

  it('parses the bigint-as-string count and refuses garbage', async () => {
    const fakes = build({ driftCount: 'not-a-number' });
    await expect(fakes.jobs.checkInventoryDrift()).rejects.toThrow(/unreadable count/);
    expect(fakes.driftAlerts).toEqual([]);
  });

  it('does not alert when the query itself fails', async () => {
    const hook = { onInventoryDrift: vi.fn() };
    const db = {
      queryOne: async () => {
        throw new Error('connection refused');
      },
    } as unknown as DbService;
    const jobs = new MaintenanceJobs(db, hook);
    await expect(jobs.checkInventoryDrift()).rejects.toThrow('connection refused');
    expect(hook.onInventoryDrift).not.toHaveBeenCalled();
  });
});
