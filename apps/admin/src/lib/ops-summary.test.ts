import { describe, expect, it } from 'vitest';
import {
  failingJobs,
  opsNeedsAttention,
  opsSignalCards,
  type AdminOpsSummary,
} from './ops-summary';

/** Ops dashboard judgement (T11.07): tones mirror the API alert rules. */

function summary(overrides: Partial<AdminOpsSummary> = {}): AdminOpsSummary {
  return {
    generatedAt: '2026-12-14T10:00:00.000Z',
    timezone: 'Asia/Kathmandu',
    date: '2026-12-14',
    today: {
      ordersPlaced: 12,
      ordersDelivered: 9,
      ordersCancelled: 1,
      gmv: '4500.00',
      paymentsPaid: { count: 10, amount: '5200.00' },
      refundsProcessed: { count: 1, amount: '300.00' },
      dispatch: {
        offers: 20,
        accepted: 11,
        ridersOnline: 6,
        ridersBusy: 3,
        staleReadyOrders: 0,
      },
    },
    signals: {
      driftedProducts: 0,
      stalePendingRefunds: 0,
      lowStockProducts: 0,
      staleReadyOrders: 0,
      queueDepths: { refundsPending: 2 },
    },
    readiness: { database: 'up', redis: 'up' },
    alerts: {
      webhookConfigured: false,
      cooldownMinutes: 60,
      sentryEnabled: false,
      evaluatedInThisProcess: false,
      lastEvaluatedAt: null,
      active: [],
      lastFired: [],
    },
    jobs: [],
    ...overrides,
  };
}

describe('ops summary judgement', () => {
  it('healthy summary is all-clear with ok tones', () => {
    const healthy = summary();
    expect(opsNeedsAttention(healthy)).toBe(false);
    expect(opsSignalCards(healthy).every((card) => card.tone === 'ok')).toBe(true);
  });

  it('drift/stale signals are danger, low stock is warn', () => {
    const firing = summary({
      signals: {
        driftedProducts: 2,
        stalePendingRefunds: 1,
        lowStockProducts: 5,
        staleReadyOrders: 0,
        queueDepths: {},
      },
    });
    expect(opsSignalCards(firing).map((card) => [card.key, card.tone])).toEqual([
      ['drift', 'danger'],
      ['staleRefunds', 'danger'],
      ['lowStock', 'warn'],
      ['staleReady', 'ok'],
    ]);
    expect(opsNeedsAttention(firing)).toBe(true);
  });

  it('readiness down and failing jobs need attention', () => {
    expect(opsNeedsAttention(summary({ readiness: { database: 'down', redis: 'up' } }))).toBe(true);
    const withJobs = summary({
      jobs: [
        {
          job: 'drift-check',
          lastSuccessAt: null,
          lastFailureAt: '2026-12-14T09:00:00.000Z',
          consecutiveFailures: 3,
        },
        {
          job: 'otp-cleanup',
          lastSuccessAt: '2026-12-14T09:00:00.000Z',
          lastFailureAt: null,
          consecutiveFailures: 0,
        },
      ],
    });
    expect(failingJobs(withJobs).map((job) => job.job)).toEqual(['drift-check']);
  });
});
