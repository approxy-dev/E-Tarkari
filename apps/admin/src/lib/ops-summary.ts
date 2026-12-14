import type { ApiSchema } from '@etarkari/shared/api-types';

/**
 * Ops dashboard summary logic (T11.07): the pure half of the admin
 * dashboard's today/signals/alerts section, over
 * `GET /admin/ops/summary`. Kept out of the component so the
 * judgement (what is attention-worthy) is unit-tested without a
 * DOM, mirroring the API's alert rules: drift and stale refunds
 * are critical at any non-zero count, stale-ready likewise, low
 * stock is a count to watch.
 */

export type AdminOpsSummary = ApiSchema<'AdminOpsSummary'>;

export type OpsTone = 'ok' | 'warn' | 'danger';

export interface OpsSignalCard {
  key: 'drift' | 'staleRefunds' | 'lowStock' | 'staleReady';
  count: number;
  tone: OpsTone;
}

/** The four headline signals with their attention tone. */
export function opsSignalCards(summary: AdminOpsSummary): OpsSignalCard[] {
  const { signals } = summary;
  return [
    {
      key: 'drift',
      count: signals.driftedProducts,
      tone: signals.driftedProducts > 0 ? 'danger' : 'ok',
    },
    {
      key: 'staleRefunds',
      count: signals.stalePendingRefunds,
      tone: signals.stalePendingRefunds > 0 ? 'danger' : 'ok',
    },
    {
      key: 'lowStock',
      count: signals.lowStockProducts,
      tone: signals.lowStockProducts > 0 ? 'warn' : 'ok',
    },
    {
      key: 'staleReady',
      count: signals.staleReadyOrders,
      tone: signals.staleReadyOrders > 0 ? 'danger' : 'ok',
    },
  ];
}

/** True when any critical signal or readiness check needs a human now. */
export function opsNeedsAttention(summary: AdminOpsSummary): boolean {
  return (
    opsSignalCards(summary).some((card) => card.tone === 'danger') ||
    summary.readiness.database === 'down' ||
    summary.readiness.redis === 'down' ||
    summary.alerts.active.some((alert) => alert.severity === 'critical')
  );
}

/** Jobs currently failing (latest run failed, not since succeeded). */
export function failingJobs(summary: AdminOpsSummary): AdminOpsSummary['jobs'] {
  return summary.jobs.filter((job) => job.consecutiveFailures > 0);
}
