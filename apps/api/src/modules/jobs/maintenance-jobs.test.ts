import { describe, expect, it, vi } from 'vitest';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import {
  BATCH_EXPIRY_JOB,
  CART_CLEANUP_JOB,
  DRIFT_CHECK_JOB,
  MaintenanceJobs,
  OTP_CLEANUP_JOB,
  REFRESH_CLEANUP_JOB,
  UPLOAD_CLEANUP_JOB,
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
  it('registers the six jobs with their cadences and staggered first runs', () => {
    const { jobs } = build();
    const definitions = jobs.definitions(() => NOW);
    expect(definitions.map((d) => [d.name, d.intervalMs, d.initialDelayMs])).toEqual([
      [OTP_CLEANUP_JOB, DAY_MS, 5 * 60 * 1000],
      [REFRESH_CLEANUP_JOB, DAY_MS, 6 * 60 * 1000],
      [DRIFT_CHECK_JOB, 15 * 60 * 1000, 60 * 1000],
      [UPLOAD_CLEANUP_JOB, 60 * 60 * 1000, 7 * 60 * 1000],
      [BATCH_EXPIRY_JOB, DAY_MS, 8 * 60 * 1000],
      [CART_CLEANUP_JOB, DAY_MS, 9 * 60 * 1000],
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

describe('upload-cleanup (T3.02)', () => {
  function buildUploadCleanup(options: { keys: string[]; failKeys?: Set<string> }): {
    jobs: MaintenanceJobs;
    deleted: string[];
    queries: string[];
  } {
    const deleted: string[] = [];
    const queries: string[] = [];
    const client = {
      query: async (text: string) => {
        queries.push(text);
        return {
          rows: options.keys.map((storage_key) => ({ storage_key })),
          rowCount: options.keys.length,
        };
      },
    } as unknown as TxClient;
    const db = {
      withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>) => fn(client),
    } as unknown as DbService;
    const hook: DriftAlertHook = { onInventoryDrift: () => undefined };
    const storage = {
      deleteObject: async (key: string) => {
        if (options.failKeys?.has(key)) throw new Error('disk gone');
        deleted.push(key);
      },
    } as unknown as StoragePort;
    return { jobs: new MaintenanceJobs(db, hook, storage), deleted, queries };
  }

  it('deletes expired rows via the definer function, then their bytes', async () => {
    const keys = [
      'return_photo/44444444-4444-4444-8444-444444444444.png',
      'product_image/55555555-5555-4555-8555-555555555555.jpg',
    ];
    const { jobs, deleted, queries } = buildUploadCleanup({ keys });
    const result = await jobs.deleteExpiredUploads(NOW);
    expect(queries[0]).toContain('delete_expired_file_uploads');
    expect(deleted).toEqual(keys);
    expect(result).toEqual({
      rowsAffected: 2,
      detail: 'filesDeleted=2 filesFailed=0',
    });
  });

  it('a failed byte delete is counted, not fatal (orphan bytes, rows gone)', async () => {
    const keys = ['return_photo/44444444-4444-4444-8444-444444444444.png'];
    const { jobs } = buildUploadCleanup({ keys, failKeys: new Set(keys) });
    const result = await jobs.deleteExpiredUploads(NOW);
    expect(result).toEqual({
      rowsAffected: 1,
      detail: 'filesDeleted=0 filesFailed=1',
    });
  });

  it('nothing expired is a clean no-op', async () => {
    const { jobs, deleted } = buildUploadCleanup({ keys: [] });
    await expect(jobs.deleteExpiredUploads(NOW)).resolves.toEqual({
      rowsAffected: 0,
      detail: 'filesDeleted=0 filesFailed=0',
    });
    expect(deleted).toEqual([]);
  });
});

describe('batch-expiry (T3.09)', () => {
  function buildExpiry(rows: Array<Record<string, string>>) {
    const queries: Array<{ text: string; params: readonly unknown[] }> = [];
    const txActors: Array<string | null> = [];
    const audits: Array<Record<string, unknown>> = [];
    const client = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return { rows, rowCount: rows.length };
      },
    } as unknown as TxClient;
    const db = {
      withTx: async <T>(actor: string | null, fn: (c: TxClient) => Promise<T>): Promise<T> => {
        txActors.push(actor);
        return fn(client);
      },
    } as unknown as DbService;
    const hook: DriftAlertHook = { onInventoryDrift: () => undefined };
    const audit = {
      record: async (_client: TxClient, event: Record<string, unknown>) => {
        audits.push(event);
        return true;
      },
    } as unknown as AuditService;
    return {
      jobs: new MaintenanceJobs(db, hook, undefined, audit),
      queries,
      txActors,
      audits,
    };
  }

  it('flips only available batches before the Kathmandu today, auditing each', async () => {
    const fakes = buildExpiry([
      {
        id: '99999999-9999-4999-8999-999999999999',
        product_id: '88888888-8888-4888-8888-888888888888',
        expiry_date: '2026-12-13',
        remaining_qty: '3.500',
      },
    ]);
    // 2026-12-13T19:00Z is already 2026-12-14 in Kathmandu (UTC+05:45):
    // the boundary bound is the Kathmandu date, not the UTC date.
    const result = await fakes.jobs.expireBatches(Date.parse('2026-12-13T19:00:00.000Z'));
    expect(result).toEqual({ rowsAffected: 1, detail: 'expired=1' });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries).toHaveLength(1);
    expect(fakes.queries[0]?.text).toContain("status = 'available'");
    expect(fakes.queries[0]?.text).toContain('expiry_date < $1::date');
    // No spoilage movement: the one statement touches stock_batches only.
    expect(fakes.queries[0]?.text).not.toContain('inventory_movements');
    expect(fakes.queries[0]?.params).toEqual(['2026-12-14']);
    expect(fakes.audits).toEqual([
      expect.objectContaining({
        actorUserId: null,
        action: 'batch.expire',
        entityType: 'batch',
        entityId: '99999999-9999-4999-8999-999999999999',
        oldData: { status: 'available' },
        data: expect.objectContaining({ status: 'expired', remainingQty: '3.500' }),
      }),
    ]);
  });

  it('nothing past expiry is a clean no-op (twice-run safe)', async () => {
    const fakes = buildExpiry([]);
    await expect(fakes.jobs.expireBatches(NOW)).resolves.toEqual({
      rowsAffected: 0,
      detail: 'expired=0',
    });
    expect(fakes.audits).toEqual([]);
    // NOW is midday UTC on the 13th, still the 13th in Kathmandu.
    expect(fakes.queries[0]?.params).toEqual(['2026-12-13']);
  });
});

describe('cart-cleanup (T4.04)', () => {
  it('abandons active carts untouched for seven days, as a null-actor transaction', async () => {
    const fakes = build({ rowCount: 4 });
    const result = await fakes.jobs.abandonStaleCarts(NOW);
    expect(result).toEqual({ rowsAffected: 4, detail: 'abandoned=4' });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries).toHaveLength(1);
    expect(fakes.queries[0]?.text).toContain("UPDATE carts SET status = 'abandoned'");
    expect(fakes.queries[0]?.text).toContain("status = 'active' AND updated_at < $1");
    expect(fakes.queries[0]?.params).toEqual([new Date(NOW - 7 * DAY_MS)]);
  });

  it('nothing stale is a clean no-op (twice-run safe: only active carts match)', async () => {
    const fakes = build({ rowCount: 0 });
    await expect(fakes.jobs.abandonStaleCarts(NOW)).resolves.toEqual({
      rowsAffected: 0,
      detail: 'abandoned=0',
    });
  });
});
