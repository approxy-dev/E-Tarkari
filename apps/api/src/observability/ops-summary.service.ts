import { Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import type { Row } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';
import type { AdminOpsSummary } from '../openapi/schemas/ops.schema.js';
import { AlertEvaluationService, kathmanduToday } from './alert-evaluation.service.js';
import { JobHealthRegistry } from './job-health.js';

/**
 * `GET /admin/ops/summary` (T11.07): the one-screen ops dashboard
 * the roadmap asked for, assembled from surfaces that already
 * exist rather than a parallel metrics store:
 *
 *   - **Today** (Asia/Kathmandu day): orders placed/delivered/
 *     cancelled, GMV from the settlement view (the reports'
 *     definition), payments paid, refunds processed, dispatch
 *     offers/accepts, riders online. Range history stays on
 *     `GET /admin/reports/overview` + `/payments` + `/riders`.
 *   - **Signals**: the alert evaluation's live counts (drift,
 *     stale refunds, low stock, stale-ready, queue depths) — the
 *     same read the alert job judges, so the dashboard and the
 *     alert cannot disagree.
 *   - **Alerts/jobs**: this process's dispatch state and job
 *     health. On a split api/worker deployment these live on the
 *     worker; `evaluatedInThisProcess` says which truth this
 *     answer carries instead of implying "all quiet".
 *
 * Counts and money totals only; no PII, no ids.
 */

interface TodayRow extends Row {
  orders_placed: number;
  orders_delivered: number;
  orders_cancelled: number;
  gmv: string;
  payments_paid_count: number;
  payments_paid_amount: string;
  refunds_processed_count: number;
  refunds_processed_amount: string;
  dispatch_offers: number;
  dispatch_accepted: number;
  riders_online: number;
  riders_busy: number;
}

@Injectable()
export class OpsSummaryService {
  constructor(
    private readonly db: DbService,
    private readonly evaluation: AlertEvaluationService,
    private readonly jobHealth: JobHealthRegistry,
  ) {}

  async summary(now: Date = new Date()): Promise<AdminOpsSummary> {
    const date = kathmanduToday(now);
    const [today, signals] = await Promise.all([
      this.db.queryOne<TodayRow>(
        `WITH bounds AS (
           SELECT ($1::date::timestamp AT TIME ZONE $2) AS start_at,
                  (($1::date + 1)::timestamp AT TIME ZONE $2) AS end_at
         )
         SELECT
           (SELECT count(*)::int FROM orders o, bounds b
             WHERE o.placed_at >= b.start_at AND o.placed_at < b.end_at)
             AS orders_placed,
           (SELECT count(*)::int FROM orders o, bounds b
             WHERE o.delivered_at >= b.start_at AND o.delivered_at < b.end_at)
             AS orders_delivered,
           (SELECT count(*)::int FROM orders o, bounds b
             WHERE o.cancelled_at >= b.start_at AND o.cancelled_at < b.end_at)
             AS orders_cancelled,
           (SELECT COALESCE(SUM(v.store_gross_amount), 0.00)::text
              FROM v_order_settlement v, bounds b
             WHERE v.delivered_at >= b.start_at AND v.delivered_at < b.end_at)
             AS gmv,
           (SELECT count(*)::int FROM payments p, bounds b
             WHERE p.status IN ('paid', 'partially_refunded', 'refunded')
               AND p.paid_at >= b.start_at AND p.paid_at < b.end_at)
             AS payments_paid_count,
           (SELECT COALESCE(SUM(p.amount), 0.00)::text FROM payments p, bounds b
             WHERE p.status IN ('paid', 'partially_refunded', 'refunded')
               AND p.paid_at >= b.start_at AND p.paid_at < b.end_at)
             AS payments_paid_amount,
           (SELECT count(*)::int FROM refunds r, bounds b
             WHERE r.status = 'processed'
               AND r.processed_at >= b.start_at AND r.processed_at < b.end_at)
             AS refunds_processed_count,
           (SELECT COALESCE(SUM(r.amount), 0.00)::text FROM refunds r, bounds b
             WHERE r.status = 'processed'
               AND r.processed_at >= b.start_at AND r.processed_at < b.end_at)
             AS refunds_processed_amount,
           (SELECT count(*)::int FROM rider_assignments a, bounds b
             WHERE a.offered_at >= b.start_at AND a.offered_at < b.end_at)
             AS dispatch_offers,
           (SELECT count(*)::int FROM rider_assignments a, bounds b
             WHERE a.status = 'accepted'
               AND a.responded_at >= b.start_at AND a.responded_at < b.end_at)
             AS dispatch_accepted,
           (SELECT count(*)::int FROM riders WHERE status = 'online') AS riders_online,
           (SELECT count(*)::int FROM riders WHERE status = 'busy') AS riders_busy`,
        [date, DEFAULT_TIMEZONE],
      ),
      this.evaluation.readSignals(now.getTime()),
    ]);
    if (!today) throw new Error('ops summary today query returned no row');

    return {
      generatedAt: now.toISOString(),
      timezone: DEFAULT_TIMEZONE,
      date,
      today: {
        ordersPlaced: today.orders_placed,
        ordersDelivered: today.orders_delivered,
        ordersCancelled: today.orders_cancelled,
        gmv: today.gmv,
        paymentsPaid: { count: today.payments_paid_count, amount: today.payments_paid_amount },
        refundsProcessed: {
          count: today.refunds_processed_count,
          amount: today.refunds_processed_amount,
        },
        dispatch: {
          offers: today.dispatch_offers,
          accepted: today.dispatch_accepted,
          ridersOnline: today.riders_online,
          ridersBusy: today.riders_busy,
          staleReadyOrders: signals.staleReadyOrders,
        },
      },
      signals: {
        driftedProducts: signals.driftedProducts,
        stalePendingRefunds: signals.stalePendingRefunds,
        lowStockProducts: signals.lowStockProducts,
        staleReadyOrders: signals.staleReadyOrders,
        queueDepths: signals.queueDepths,
      },
      readiness: {
        database: signals.readiness.database ? 'up' : 'down',
        redis:
          signals.readiness.redis === null
            ? 'not_configured'
            : signals.readiness.redis
              ? 'up'
              : 'down',
      },
      alerts: this.evaluation.alertState(),
      jobs: this.jobHealth.snapshot().map((entry) => ({
        job: entry.job,
        lastSuccessAt: entry.lastSuccessAt,
        lastFailureAt: entry.lastFailureAt,
        consecutiveFailures: entry.consecutiveFailures,
      })),
    };
  }
}
