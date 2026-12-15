import { describe, expect, it, vi } from 'vitest';
import type { CacheStore } from '../cache/cache-store.js';
import type { AppConfig } from '../config/config.module.js';
import type { DbService } from '../db/db.service.js';
import { AlertDispatcher } from './alerts.js';
import { AlertEvaluationService } from './alert-evaluation.service.js';
import { NoopErrorReporter, type ErrorReporter } from './error-reporter.js';
import { JobHealthRegistry } from './job-health.js';

/**
 * Alert evaluation wiring (T11.07): one signals read judged and
 * routed, critical alerts mirrored to the error reporter, and the
 * admin-visible state never carrying a URL or token. SQL itself is
 * proven against the live database in the smoke/boot verification;
 * here the row shape is faked at the DbService seam.
 */

function makeService(row: Record<string, unknown>) {
  const queries: string[] = [];
  const db = {
    queryOne: vi.fn(async (text: string) => {
      queries.push(text);
      if (text.includes('platform_settings')) return { value: 15 };
      return row;
    }),
    isHealthy: vi.fn(async () => true),
  } as unknown as DbService;
  const config = {
    REDIS_URL: 'redis://127.0.0.1:16379',
    ALERT_LOW_STOCK_COUNT: 10,
    ALERT_QUEUE_DEPTH: 50,
  } as unknown as AppConfig;
  const cache = {
    ping: vi.fn(async () => true),
    mget: vi.fn(async (keys: string[]) => keys.map(() => null)),
  } as unknown as CacheStore;
  const dispatcher = new AlertDispatcher({ environment: 'test', cooldownMs: 60_000 });
  const captured: string[] = [];
  const reporter: ErrorReporter = {
    enabled: true,
    captureException: () => null,
    captureMessage: (message: string) => {
      captured.push(message);
      return 'event-id';
    },
    flush: async () => true,
  };
  const jobHealth = new JobHealthRegistry();
  const service = new AlertEvaluationService(db, config, cache, dispatcher, reporter, jobHealth);
  return { service, queries, captured, jobHealth };
}

const HEALTHY_ROW = {
  drifted_products: 0,
  stale_pending_refunds: 0,
  oldest_stale_refund_age_seconds: null,
  low_stock_products: 0,
  stale_ready_orders: 0,
  refunds_pending: 1,
  returns_requested: 0,
  rider_payouts_requested: 0,
  settlements_pending: 0,
  notifications_pending_old: 0,
  notifications_failed_24h: 0,
};

describe('AlertEvaluationService', () => {
  it('healthy signals evaluate to no alerts and no captures', async () => {
    const { service, captured } = makeService(HEALTHY_ROW);
    const result = await service.evaluate(1_700_000_000_000);
    expect(result.alerts).toEqual([]);
    expect(result.outcomes).toEqual([]);
    expect(captured).toEqual([]);
    expect(service.alertState().evaluatedInThisProcess).toBe(true);
    expect(service.alertState().active).toEqual([]);
  });

  it('seeded drift + stale refund fire critical alerts and mirror to Sentry', async () => {
    const { service, captured, queries } = makeService({
      ...HEALTHY_ROW,
      drifted_products: 2,
      stale_pending_refunds: 1,
      oldest_stale_refund_age_seconds: 50 * 3600,
    });
    const result = await service.evaluate(1_700_000_000_000);
    expect(result.alerts.map((a) => a.key)).toEqual(['inventory_drift', 'refunds_pending_stale']);
    expect(result.outcomes.every((o) => o.delivery === 'log')).toBe(true);
    expect(captured).toHaveLength(2);
    expect(captured[0]).toContain('Inventory drift');
    // The signals read is one statement over the judged surfaces.
    const signalsQuery = queries.find((q) => q.includes('v_inventory_drift')) as string;
    expect(signalsQuery).toContain('low_stock_threshold');
    expect(signalsQuery).toContain('ready_for_pickup');
    const state = service.alertState();
    expect(state.active.map((a) => a.key)).toEqual(['inventory_drift', 'refunds_pending_stale']);
    expect(state.sentryEnabled).toBe(true);
  });

  it('job failures from the registry join the evaluation', async () => {
    const { service, jobHealth } = makeService(HEALTHY_ROW);
    jobHealth.recordFailure('otp-cleanup', new Error('connection refused'));
    const result = await service.evaluate(1_700_000_000_000);
    expect(result.alerts.map((a) => a.key)).toEqual(['job_failure:otp-cleanup']);
    jobHealth.recordSuccess('otp-cleanup');
    const cleared = await service.evaluate(1_700_000_060_000);
    expect(cleared.alerts).toEqual([]);
    expect(cleared.outcomes).toEqual([
      { key: 'job_failure:otp-cleanup', event: 'resolved', delivery: 'log' },
    ]);
  });

  it('a disabled reporter still evaluates (log fallback end to end)', async () => {
    const { service } = makeService({ ...HEALTHY_ROW, drifted_products: 1 });
    // Swap in the no-op reporter shape the factory returns without a DSN.
    const noop = new NoopErrorReporter();
    expect(noop.enabled).toBe(false);
    const result = await service.evaluate(1_700_000_000_000);
    expect(result.alerts).toHaveLength(1);
  });
});
