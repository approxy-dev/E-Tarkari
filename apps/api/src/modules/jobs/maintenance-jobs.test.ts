import { describe, expect, it, vi } from 'vitest';
import type { DbService, TxClient, TxOptions } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import {
  ALERT_EVALUATION_JOB,
  ASSIGNMENT_EXPIRY_JOB,
  COD_OVERDUE_OFFLINE_JOB,
  PACKAGE_RESERVATION_EXPIRY_JOB,
  BATCH_EXPIRY_JOB,
  CART_CLEANUP_JOB,
  DRIFT_CHECK_JOB,
  MaintenanceJobs,
  MONEY_RECONCILIATION_JOB,
  NOTIFICATION_DISPATCH_JOB,
  ORDER_EXPIRY_JOB,
  PUSH_RECEIPTS_JOB,
  OTP_CLEANUP_JOB,
  REFRESH_CLEANUP_JOB,
  RETENTION_PURGE_JOB,
  RIDER_LICENCE_EXPIRY_JOB,
  RIDER_LOCATION_STALENESS_JOB,
  STALE_READY_ORDER_ALERT_JOB,
  UPLOAD_CLEANUP_JOB,
  type DriftAlertHook,
  type MoneyReconciliationAlertHook,
  type StaleReadyOrderAlertHook,
  type StaleReadyOrdersAlert,
} from './maintenance-jobs.js';
import type { DispatchService } from '../riders/dispatch.service.js';
import type { MoneyReconciliation } from '../payments/reconciliation.js';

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
  txOptions: Array<TxOptions | undefined>;
  driftAlerts: number[];
  moneyAlerts: MoneyReconciliation[];
}

function build(
  options: {
    rowCount?: number;
    driftCount?: string;
    /** Rows per reconciliation check, in query order. */
    reconciliationRows?: unknown[][];
  } = {},
): Fakes {
  const queries: Fakes['queries'] = [];
  const txActors: Fakes['txActors'] = [];
  const txOptions: Fakes['txOptions'] = [];
  const driftAlerts: number[] = [];
  const moneyAlerts: MoneyReconciliation[] = [];
  let reconciliationCall = 0;

  const client = {
    query: async (text: string, params: readonly unknown[] = []) => {
      queries.push({ text, params });
      if (options.reconciliationRows) {
        const rows = options.reconciliationRows[reconciliationCall] ?? [];
        reconciliationCall += 1;
        return { rows, rowCount: rows.length };
      }
      return { rows: [], rowCount: options.rowCount ?? 0 };
    },
  } as unknown as TxClient;

  const db = {
    withTx: async <T>(
      actor: string | null,
      fn: (client: TxClient) => Promise<T>,
      options?: TxOptions,
    ): Promise<T> => {
      txActors.push(actor);
      txOptions.push(options);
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
  const moneyHook: MoneyReconciliationAlertHook = {
    onMoneyReconciliationFindings: (findings) => moneyAlerts.push(findings),
  };

  return {
    jobs: new MaintenanceJobs(db, hook, undefined, undefined, moneyHook),
    queries,
    txActors,
    txOptions,
    driftAlerts,
    moneyAlerts,
  };
}

describe('MaintenanceJobs definitions', () => {
  it('registers the eighteen jobs with their cadences and staggered first runs', () => {
    const { jobs } = build();
    const definitions = jobs.definitions(() => NOW);
    expect(definitions.map((d) => [d.name, d.intervalMs, d.initialDelayMs])).toEqual([
      [OTP_CLEANUP_JOB, DAY_MS, 5 * 60 * 1000],
      [REFRESH_CLEANUP_JOB, DAY_MS, 6 * 60 * 1000],
      [DRIFT_CHECK_JOB, 15 * 60 * 1000, 60 * 1000],
      [UPLOAD_CLEANUP_JOB, 60 * 60 * 1000, 7 * 60 * 1000],
      [BATCH_EXPIRY_JOB, DAY_MS, 8 * 60 * 1000],
      [CART_CLEANUP_JOB, DAY_MS, 9 * 60 * 1000],
      [ORDER_EXPIRY_JOB, 60 * 1000, 30 * 1000],
      [ASSIGNMENT_EXPIRY_JOB, 15 * 1000, 15 * 1000],
      [RIDER_LOCATION_STALENESS_JOB, 60 * 1000, 45 * 1000],
      [STALE_READY_ORDER_ALERT_JOB, 5 * 60 * 1000, 2 * 60 * 1000],
      [RIDER_LICENCE_EXPIRY_JOB, DAY_MS, 11 * 60 * 1000],
      [MONEY_RECONCILIATION_JOB, DAY_MS, 10 * 60 * 1000],
      [NOTIFICATION_DISPATCH_JOB, 15 * 1000, 10 * 1000],
      [PUSH_RECEIPTS_JOB, 15 * 60 * 1000, 12 * 60 * 1000],
      [ALERT_EVALUATION_JOB, 5 * 60 * 1000, 90 * 1000],
      [RETENTION_PURGE_JOB, DAY_MS, 13 * 60 * 1000],
      [COD_OVERDUE_OFFLINE_JOB, 5 * 60 * 1000, 2 * 60 * 1000],
      [PACKAGE_RESERVATION_EXPIRY_JOB, 60 * 1000, 50 * 1000],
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

describe('retention-purge (T11.09)', () => {
  it('purges aged terminal notifications and stale device tokens, null actor', async () => {
    const fakes = build({ rowCount: 4 });
    const result = await fakes.jobs.purgeRetainedData(NOW);
    // The fake reports 4 rows per delete; the detail splits them.
    expect(result).toEqual({ rowsAffected: 8, detail: 'notifications=4 deviceTokens=4' });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries).toHaveLength(2);
    // Read > 180d / unread > 365d, pending never, batch-bounded.
    expect(fakes.queries[0]?.text).toContain("status <> 'pending'");
    expect(fakes.queries[0]?.text).toContain('read_at IS NOT NULL');
    expect(fakes.queries[0]?.params).toEqual([
      new Date(NOW - 180 * DAY_MS),
      new Date(NOW - 365 * DAY_MS),
      5000,
    ]);
    // Device tokens unseen > 180d, batch-bounded.
    expect(fakes.queries[1]?.text).toContain('DELETE FROM device_tokens');
    expect(fakes.queries[1]?.params).toEqual([new Date(NOW - 180 * DAY_MS), 5000]);
    // Audit evidence is never a purge target.
    expect(fakes.queries.some((q) => q.text.includes('audit_logs'))).toBe(false);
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

describe('order-expiry (T4.10)', () => {
  const ORDER_ID = '11111111-1111-4111-8111-111111111111';

  function buildExpiry(options: {
    setting?: unknown;
    candidates?: string[];
    lockedStatus?: string;
    deadlineOffsetMs?: number;
    failUpdate?: boolean;
  }) {
    const queries: Array<{ text: string; params: readonly unknown[] }> = [];
    const txActors: Array<string | null> = [];
    const audits: Array<Record<string, unknown>> = [];
    const client = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        if (text.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                id: ORDER_ID,
                order_number: '100001',
                store_id: '22222222-2222-4222-8222-222222222222',
                status: options.lockedStatus ?? 'pending',
                payment_method: 'wallet',
                total: '290.00',
                placed_at: new Date(NOW - 31 * 60 * 1000),
                scheduled_for: null,
                deadline: new Date(NOW + (options.deadlineOffsetMs ?? -60 * 1000)),
              },
            ],
            rowCount: 1,
          };
        }
        if (text.startsWith('SELECT id FROM refunds')) return { rows: [], rowCount: 0 };
        if (text.includes('UPDATE orders')) {
          if (options.failUpdate) throw new Error('trigger exploded');
          return { rows: [], rowCount: 1 };
        }
        if (text.includes('SUM(amount)')) return { rows: [{ amount: '290.00' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    } as unknown as TxClient;
    const db = {
      queryOne: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return options.setting === undefined ? null : { value: options.setting };
      },
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return (options.candidates ?? [ORDER_ID]).map((id) => ({ id }));
      },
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

  it('cancels a stale pending order as store_timeout, actor null, auditing the refund', async () => {
    const fakes = buildExpiry({ setting: 30 });
    const result = await fakes.jobs.expirePendingOrders(NOW);
    expect(result).toEqual({
      rowsAffected: 1,
      detail: 'cancelled=1 failed=0 timeoutMinutes=30',
    });
    expect(fakes.txActors).toEqual([null]);
    // Candidate scan: pending only, deadline expression, batch limit.
    const scan = fakes.queries.find((q) => q.text.includes("o.status = 'pending'"));
    expect(scan?.text).toContain('scheduled_for');
    expect(scan?.params).toEqual([new Date(NOW), 30, 24 * 60, 100]);
    const update = fakes.queries.find((q) => q.text.includes('UPDATE orders'));
    expect(update?.text).toContain("cancellation_reason = 'store_timeout'");
    expect(update?.text).toContain('cancelled_by = NULL');
    expect(update?.text).toContain("status = 'pending'");
    expect(fakes.audits).toEqual([
      expect.objectContaining({
        actorUserId: null,
        action: 'order.auto_cancel',
        entityType: 'order',
        entityId: ORDER_ID,
        oldData: { status: 'pending' },
        data: expect.objectContaining({
          reason: 'store_timeout',
          timeoutMinutes: 30,
          queuedRefundAmount: '290.00',
        }),
      }),
    ]);
  });

  it('a malformed setting falls back to the seeded 30', async () => {
    const fakes = buildExpiry({ setting: 0, candidates: [] });
    const result = await fakes.jobs.expirePendingOrders(NOW);
    expect(result.detail).toBe('cancelled=0 failed=0 timeoutMinutes=30');
    expect(fakes.txActors).toEqual([]);
  });

  it('an order decided between scan and lock is skipped, unaudited (the accept race)', async () => {
    const fakes = buildExpiry({ setting: 30, lockedStatus: 'accepted' });
    const result = await fakes.jobs.expirePendingOrders(NOW);
    expect(result.rowsAffected).toBe(0);
    expect(fakes.queries.some((q) => q.text.includes('UPDATE orders'))).toBe(false);
    expect(fakes.audits).toEqual([]);
  });

  it('one failing order counts as failed and does not stop the batch', async () => {
    const fakes = buildExpiry({ setting: 30, failUpdate: true });
    const result = await fakes.jobs.expirePendingOrders(NOW);
    expect(result).toEqual({
      rowsAffected: 0,
      detail: 'cancelled=0 failed=1 timeoutMinutes=30',
    });
    expect(fakes.audits).toEqual([]);
  });
});

describe('money-reconciliation (T5.09)', () => {
  it('clean data is silent: zero findings, no alert, read-only null-actor tx', async () => {
    const fakes = build({ reconciliationRows: [[], [], []] });
    const result = await fakes.jobs.reconcileMoney(NOW);
    expect(result).toEqual({
      rowsAffected: 0,
      detail: 'findings=0 orderMismatches=0 walletMismatches=0 staleRefunds=0',
    });
    expect(fakes.moneyAlerts).toEqual([]);
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.txOptions).toEqual([{ isolation: 'repeatable read', readOnly: true }]);
    // Report-only: every statement is a read.
    for (const query of fakes.queries) {
      expect(query.text).not.toMatch(/^\s*(INSERT|UPDATE|DELETE)/i);
    }
  });

  it('alerts through the hook with the findings, twice-run identical', async () => {
    const rows = [
      [
        {
          order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          order_number: '1042',
          expected_status: 'paid',
          actual_status: 'pending',
          order_total: '200.00',
          paid_total: '200.00',
          refunded_total: '0.00',
          total_count: 1,
        },
      ],
      [],
      [
        {
          refund_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          order_number: '1042',
          amount: '30.00',
          created_at: '2026-12-11T12:00:00.000Z',
          age_seconds: 172_801,
          total_count: 1,
        },
      ],
    ];
    const first = build({ reconciliationRows: rows });
    const result = await first.jobs.reconcileMoney(NOW);
    expect(result).toEqual({
      rowsAffected: 2,
      detail: 'findings=2 orderMismatches=1 walletMismatches=0 staleRefunds=1',
    });
    expect(first.moneyAlerts).toHaveLength(1);
    expect(first.moneyAlerts[0]?.orderPaymentStatusMismatches.items[0]?.orderId).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
    // Idempotent: a second run over the same data reports the
    // same findings and writes nothing either time.
    const second = build({ reconciliationRows: rows });
    await expect(second.jobs.reconcileMoney(NOW)).resolves.toEqual(result);
    expect(second.moneyAlerts).toEqual(first.moneyAlerts);
  });
});

describe('rider-licence-expiry (T6.03)', () => {
  function buildLicence(rows: Array<Record<string, string>>) {
    const queries: Array<{ text: string; params: readonly unknown[] }> = [];
    const txActors: Array<string | null> = [];
    const audits: Array<Record<string, unknown>> = [];
    let call = 0;
    const client = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        call += 1;
        // First statement flips riders; the rest expire documents.
        return call === 1 ? { rows, rowCount: rows.length } : { rows: [], rowCount: 1 };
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
    return { jobs: new MaintenanceJobs(db, hook, undefined, audit), queries, txActors, audits };
  }

  it('expires approved riders on/before the Kathmandu today, auditing each', async () => {
    const fakes = buildLicence([
      {
        id: '99999999-9999-4999-8999-999999999999',
        old_status: 'online',
        license_expiry: '2026-12-14',
      },
    ]);
    // 2026-12-13T19:00Z is already 2026-12-14 in Kathmandu.
    const result = await fakes.jobs.expireRiderLicences(Date.parse('2026-12-13T19:00:00.000Z'));
    expect(result).toEqual({ rowsAffected: 1, detail: 'expired=1' });
    expect(fakes.txActors).toEqual([null]);
    expect(fakes.queries[0]?.text).toContain("kyc_status = 'approved'");
    expect(fakes.queries[0]?.text).toContain('license_expiry <= $1::date');
    expect(fakes.queries[0]?.text).toContain("status = 'offline', kyc_status = 'expired'");
    expect(fakes.queries[0]?.params).toEqual(['2026-12-14']);
    expect(fakes.queries[1]?.text).toContain('rider_documents');
    expect(fakes.queries[1]?.text).toContain("doc_type = 'license'");
    expect(fakes.audits).toEqual([
      expect.objectContaining({
        actorUserId: null,
        action: 'rider.license_expired',
        entityType: 'rider',
        entityId: '99999999-9999-4999-8999-999999999999',
        oldData: { kycStatus: 'approved', status: 'online' },
        data: expect.objectContaining({
          kycStatus: 'expired',
          status: 'offline',
          licenseExpiry: '2026-12-14',
          licenseDocumentExpired: true,
        }),
      }),
    ]);
  });

  it('nothing lapsed is a clean no-op (twice-run safe)', async () => {
    const fakes = buildLicence([]);
    await expect(fakes.jobs.expireRiderLicences(NOW)).resolves.toEqual({
      rowsAffected: 0,
      detail: 'expired=0',
    });
    expect(fakes.queries).toHaveLength(1);
    expect(fakes.audits).toEqual([]);
  });
});

describe('stale-ready-order-alert (T6.10)', () => {
  const ORDER_ID = '11111111-1111-4111-8111-111111111111';
  const STORE_ID = '22222222-2222-4222-8222-222222222222';

  function buildStale(options: {
    setting?: unknown;
    candidates?: string[];
    locked?: Record<string, unknown>;
    reoffered?: number;
    failDispatch?: boolean;
  }) {
    const queries: Array<{ text: string; params: readonly unknown[] }> = [];
    const txActors: Array<string | null> = [];
    const alerts: StaleReadyOrdersAlert[] = [];
    const dispatchCalls: Array<{ orderId: string; via: string; actorUserId: string | null }> = [];
    const client = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return {
          rows: [
            {
              id: ORDER_ID,
              order_number: '100001',
              store_id: STORE_ID,
              status: 'ready_for_pickup',
              rider_id: null,
              ready_at: new Date(NOW - 20 * 60 * 1000),
              open_offers: 0,
              total_offers: 15,
              has_accepted: false,
              ...options.locked,
            },
          ],
          rowCount: 1,
        };
      },
    } as unknown as TxClient;
    const db = {
      queryOne: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return options.setting === undefined ? null : { value: options.setting };
      },
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return (options.candidates ?? [ORDER_ID]).map((id) => ({ id }));
      },
      withTx: async <T>(actor: string | null, fn: (c: TxClient) => Promise<T>): Promise<T> => {
        txActors.push(actor);
        return fn(client);
      },
    } as unknown as DbService;
    const hook: DriftAlertHook = { onInventoryDrift: () => undefined };
    const dispatch = {
      offerReadyOrder: async (
        _client: TxClient,
        orderId: string,
        context: { actorUserId: string | null; via: string },
      ) => {
        dispatchCalls.push({ orderId, via: context.via, actorUserId: context.actorUserId });
        if (options.failDispatch) throw new Error('dispatch exploded');
        return options.reoffered ?? 0;
      },
    } as unknown as DispatchService;
    const staleHook: StaleReadyOrderAlertHook = {
      onStaleReadyOrders: (alert) => alerts.push(alert),
    };
    return {
      jobs: new MaintenanceJobs(db, hook, undefined, undefined, undefined, dispatch, staleHook),
      queries,
      txActors,
      alerts,
      dispatchCalls,
    };
  }

  it('alerts through the hook with ids and age, re-dispatching within the caps', async () => {
    const fakes = buildStale({ setting: 15, reoffered: 2 });
    const result = await fakes.jobs.alertStaleReadyOrders(NOW);
    expect(result).toEqual({
      rowsAffected: 1,
      detail: 'stale=1 reoffered=2 failed=0 thresholdMinutes=15',
    });
    expect(fakes.txActors).toEqual([null]);
    // Candidate scan: ready, unassigned, no accepted assignment,
    // past the cutoff, bounded.
    const scan = fakes.queries.find((q) => q.text.includes("o.status = 'ready_for_pickup'"));
    expect(scan?.text).toContain("a.status = 'accepted'");
    expect(scan?.params).toEqual([new Date(NOW - 15 * 60 * 1000), 100]);
    expect(fakes.dispatchCalls).toEqual([
      { orderId: ORDER_ID, via: 'stale_ready_redispatch', actorUserId: null },
    ]);
    expect(fakes.alerts).toEqual([
      {
        thresholdMinutes: 15,
        orders: [
          {
            orderId: ORDER_ID,
            orderNumber: '100001',
            storeId: STORE_ID,
            readyAt: new Date(NOW - 20 * 60 * 1000).toISOString(),
            ageSeconds: 20 * 60,
            openOffers: 0,
            totalOffers: 15,
            reoffered: 2,
          },
        ],
      },
    ]);
  });

  it('a malformed setting falls back to the seeded 15', async () => {
    const fakes = buildStale({ setting: 0, candidates: [] });
    const result = await fakes.jobs.alertStaleReadyOrders(NOW);
    expect(result).toEqual({
      rowsAffected: 0,
      detail: 'stale=0 reoffered=0 failed=0 thresholdMinutes=15',
    });
    expect(fakes.alerts).toEqual([]);
    expect(fakes.txActors).toEqual([]);
  });

  it('an order decided between scan and lock is neither alerted nor offered', async () => {
    for (const locked of [
      { status: 'rider_assigned', rider_id: '33333333-3333-4333-8333-333333333333' },
      { has_accepted: true },
      { ready_at: new Date(NOW - 5 * 60 * 1000) },
    ]) {
      const fakes = buildStale({ setting: 15, locked });
      const result = await fakes.jobs.alertStaleReadyOrders(NOW);
      expect(result.rowsAffected).toBe(0);
      expect(fakes.dispatchCalls).toEqual([]);
      expect(fakes.alerts).toEqual([]);
    }
  });

  it('one failing order counts as failed and does not stop the batch', async () => {
    const fakes = buildStale({ setting: 15, failDispatch: true });
    const result = await fakes.jobs.alertStaleReadyOrders(NOW);
    expect(result).toEqual({
      rowsAffected: 0,
      detail: 'stale=0 reoffered=0 failed=1 thresholdMinutes=15',
    });
    expect(fakes.alerts).toEqual([]);
  });
});

describe('rider-location-staleness (T6.10)', () => {
  const RIDER_ID = '99999999-9999-4999-8999-999999999999';

  function buildStaleness(options: {
    candidates?: string[];
    locked?: Record<string, unknown>;
    cancelledOffers?: number;
    failCancel?: boolean;
  }) {
    const queries: Array<{ text: string; params: readonly unknown[] }> = [];
    const txActors: Array<string | null> = [];
    const audits: Array<Record<string, unknown>> = [];
    const client = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        if (text.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                id: RIDER_ID,
                status: 'online',
                location_updated_at: new Date(NOW - 25 * 60 * 1000),
                has_active_delivery: false,
                ...options.locked,
              },
            ],
            rowCount: 1,
          };
        }
        if (text.includes('UPDATE rider_assignments')) {
          if (options.failCancel) throw new Error('guard exploded');
          return { rows: [], rowCount: options.cancelledOffers ?? 2 };
        }
        if (text.includes('UPDATE riders')) return { rows: [], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    } as unknown as TxClient;
    const db = {
      query: async (text: string, params: readonly unknown[] = []) => {
        queries.push({ text, params });
        return (options.candidates ?? [RIDER_ID]).map((id) => ({ id }));
      },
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

  it('forces a silent online rider offline, cancelling offers and auditing rider.offline', async () => {
    const fakes = buildStaleness({});
    const result = await fakes.jobs.expireStaleRiderLocations(NOW);
    expect(result).toEqual({
      rowsAffected: 1,
      detail: 'forcedOffline=1 cancelledOffers=2 failed=0',
    });
    expect(fakes.txActors).toEqual([null]);
    // Candidate scan: online only, silent past ten minutes, bounded.
    const scan = fakes.queries.find((q) => q.text.includes("status = 'online'"));
    expect(scan?.text).toContain('location_updated_at < $1');
    expect(scan?.params).toEqual([new Date(NOW - 10 * 60 * 1000), 100]);
    const cancel = fakes.queries.find((q) => q.text.includes('UPDATE rider_assignments'));
    expect(cancel?.text).toContain("status = 'cancelled'");
    expect(cancel?.text).toContain("status = 'offered'");
    const flip = fakes.queries.find((q) => q.text.includes('UPDATE riders'));
    expect(flip?.text).toContain("status = 'offline'");
    expect(flip?.text).toContain("status = 'online'");
    expect(fakes.audits).toEqual([
      expect.objectContaining({
        actorUserId: null,
        action: 'rider.offline',
        entityType: 'rider',
        entityId: RIDER_ID,
        oldData: { status: 'online' },
        data: {
          status: 'offline',
          cancelledOffers: 2,
          reason: 'location_stale',
          staleThresholdMinutes: 10,
          locationAgeSeconds: 25 * 60,
        },
      }),
    ]);
  });

  it('never forces busy, active-delivery or freshly-pinged riders', async () => {
    for (const locked of [
      { status: 'busy' },
      { has_active_delivery: true },
      { location_updated_at: new Date(NOW - 5 * 60 * 1000) },
      { status: 'offline' },
    ]) {
      const fakes = buildStaleness({ locked });
      const result = await fakes.jobs.expireStaleRiderLocations(NOW);
      expect(result).toEqual({
        rowsAffected: 0,
        detail: 'forcedOffline=0 cancelledOffers=0 failed=0',
      });
      expect(fakes.queries.some((q) => q.text.includes('UPDATE riders'))).toBe(false);
      expect(fakes.audits).toEqual([]);
    }
  });

  it('a null location timestamp counts as stale, with a null age in the audit', async () => {
    const fakes = buildStaleness({ locked: { location_updated_at: null } });
    const result = await fakes.jobs.expireStaleRiderLocations(NOW);
    expect(result.rowsAffected).toBe(1);
    expect(fakes.audits[0]?.data).toEqual(
      expect.objectContaining({ reason: 'location_stale', locationAgeSeconds: null }),
    );
  });

  it('nothing stale is a clean no-op (twice-run safe: only online riders match)', async () => {
    const fakes = buildStaleness({ candidates: [] });
    await expect(fakes.jobs.expireStaleRiderLocations(NOW)).resolves.toEqual({
      rowsAffected: 0,
      detail: 'forcedOffline=0 cancelledOffers=0 failed=0',
    });
    expect(fakes.txActors).toEqual([]);
    expect(fakes.audits).toEqual([]);
  });

  it('one failing rider counts as failed and does not stop the batch', async () => {
    const fakes = buildStaleness({ failCancel: true });
    const result = await fakes.jobs.expireStaleRiderLocations(NOW);
    expect(result).toEqual({
      rowsAffected: 0,
      detail: 'forcedOffline=0 cancelledOffers=0 failed=1',
    });
    expect(fakes.audits).toEqual([]);
  });
});
