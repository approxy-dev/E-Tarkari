import { Inject, Injectable, Logger } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@etarkari/shared/constants';
import { CACHE_STORE, type CacheStore } from '../cache/cache-store.js';
import { AppConfig } from '../config/config.module.js';
import type { Row } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';
import { parseStaleReadyOrderAlertMinutes } from '../modules/jobs/dispatch-ops.rules.js';
import { STALE_PENDING_REFUND_HOURS } from '../modules/payments/reconciliation.js';
import {
  evaluateSignals,
  type Alert,
  type AlertDispatchOutcome,
  type AlertSignals,
  type AlertThresholds,
} from './alerts.js';
import { AlertDispatcher } from './alerts.js';
import { ERROR_REPORTER, type ErrorReporter } from './error-reporter.js';
import { JobHealthRegistry } from './job-health.js';
import { smsHealthKeys, sumSmsHealth } from './sms-health.js';

/**
 * Alert evaluation + ops summary (T11.07).
 *
 * One read of the operational signals (a single statement, so the
 * counts describe one snapshot — the admin-queues pattern), judged
 * by the pure rules in `alerts.ts` and routed by the dispatcher.
 * The `alert-evaluation` maintenance job calls {@link evaluate}
 * every five minutes on the `RUN_JOBS=true` instance; the admin
 * ops summary (`GET /admin/ops/summary`) reads the same signals
 * live plus today's orders/payments/dispatch aggregates, so the
 * dashboard and the alert can never disagree about what "drift"
 * means.
 *
 * Signal definitions reuse the surfaces that already judge them:
 * drift is `v_inventory_drift` (drift-check job), stale refunds
 * are `pending` past {@link STALE_PENDING_REFUND_HOURS}h (T5.09
 * reconciliation, admin queues), low stock is the inventory
 * predicate (`low_stock_threshold > 0 AND quantity_on_hand <=
 * low_stock_threshold`), stale-ready is the T6.10 job's rule with
 * its stored threshold, queue depths mirror `GET /admin/queues`
 * predicates. Readiness is the `/ready` judgement from this
 * process. Job failures come from the in-process registry.
 *
 * Counts only — no names, phones, ids or amounts tied to a person
 * leave through an alert or the summary.
 */

/** DI token for the configured {@link AlertDispatcher}. */
export const ALERT_DISPATCHER = Symbol('ALERT_DISPATCHER');

/** Notifications pending (push/sms) longer than this count as stuck. */
export const NOTIFICATION_PENDING_OLD_MINUTES = 15;

interface SignalsRow extends Row {
  drifted_products: number;
  stale_pending_refunds: number;
  oldest_stale_refund_age_seconds: number | null;
  low_stock_products: number;
  stale_ready_orders: number;
  refunds_pending: number;
  returns_requested: number;
  rider_payouts_requested: number;
  settlements_pending: number;
  notifications_pending_old: number;
  notifications_failed_24h: number;
}

export interface AlertEvaluationResult {
  evaluatedAt: string;
  signals: AlertSignals;
  alerts: Alert[];
  outcomes: AlertDispatchOutcome[];
}

@Injectable()
export class AlertEvaluationService {
  private readonly logger = new Logger('Alerts');
  private lastEvaluatedAt: string | null = null;
  private lastResult: AlertEvaluationResult | null = null;

  constructor(
    private readonly db: DbService,
    private readonly config: AppConfig,
    @Inject(CACHE_STORE) private readonly cache: CacheStore,
    @Inject(ALERT_DISPATCHER) private readonly dispatcher: AlertDispatcher,
    @Inject(ERROR_REPORTER) private readonly reporter: ErrorReporter,
    private readonly jobHealth: JobHealthRegistry,
  ) {}

  private get thresholds(): AlertThresholds {
    return {
      lowStockCount: this.config.ALERT_LOW_STOCK_COUNT,
      queueDepth: this.config.ALERT_QUEUE_DEPTH,
      staleRefundHours: STALE_PENDING_REFUND_HOURS,
    };
  }

  /** Reads every signal in one snapshot statement + readiness probes. */
  async readSignals(nowMs: number = Date.now()): Promise<AlertSignals> {
    const setting = await this.db.queryOne<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'stale_ready_order_alert_minutes'`,
    );
    const staleReadyMinutes = parseStaleReadyOrderAlertMinutes(setting?.value);
    const now = new Date(nowMs);

    const row = await this.db.queryOne<SignalsRow>(
      `SELECT
         (SELECT count(*)::int FROM v_inventory_drift) AS drifted_products,
         (SELECT count(*)::int FROM refunds
           WHERE status = 'pending'
             AND created_at < $1::timestamptz - make_interval(hours => $2))
           AS stale_pending_refunds,
         (SELECT floor(extract(epoch FROM ($1::timestamptz - min(created_at))))::int
            FROM refunds
           WHERE status = 'pending'
             AND created_at < $1::timestamptz - make_interval(hours => $2))
           AS oldest_stale_refund_age_seconds,
         (SELECT count(*)::int FROM inventory
           WHERE low_stock_threshold > 0
             AND quantity_on_hand <= low_stock_threshold) AS low_stock_products,
         (SELECT count(*)::int FROM orders o
           WHERE o.status = 'ready_for_pickup'
             AND o.rider_id IS NULL
             AND o.ready_at IS NOT NULL
             AND o.ready_at <= $1::timestamptz - make_interval(mins => $3)
             AND NOT EXISTS (
               SELECT 1 FROM rider_assignments a
                WHERE a.order_id = o.id AND a.status = 'accepted'))
           AS stale_ready_orders,
         (SELECT count(*)::int FROM refunds WHERE status = 'pending')
           AS refunds_pending,
         (SELECT count(*)::int FROM return_requests WHERE status = 'requested')
           AS returns_requested,
         (SELECT count(*)::int FROM rider_payouts WHERE status = 'requested')
           AS rider_payouts_requested,
         (SELECT count(*)::int FROM store_payouts WHERE status = 'pending')
           AS settlements_pending,
         (SELECT count(*)::int FROM notifications
           WHERE status = 'pending' AND channel IN ('push', 'sms')
             AND created_at < $1::timestamptz - make_interval(mins => $4))
           AS notifications_pending_old,
         (SELECT count(*)::int FROM notifications
           WHERE status = 'failed'
             AND created_at >= $1::timestamptz - interval '24 hours')
           AS notifications_failed_24h`,
      [now, STALE_PENDING_REFUND_HOURS, staleReadyMinutes, NOTIFICATION_PENDING_OLD_MINUTES],
    );
    if (!row) throw new Error('alert signals query returned no row');

    // SMS provider counters (sms-health.ts): shared-cache buckets
    // written by whichever instance sent the SMS. A cache read
    // failure reads as zero — readiness_redis covers that outage.
    const smsCounts = await this.cache
      .mget([...smsHealthKeys('attempts', nowMs), ...smsHealthKeys('failures', nowMs)])
      .catch(() => [] as Array<string | null>);

    const databaseUp = await this.db.isHealthy();
    const redisUp = this.config.REDIS_URL ? await this.cache.ping() : null;

    return {
      driftedProducts: row.drifted_products,
      stalePendingRefunds: row.stale_pending_refunds,
      oldestStaleRefundAgeSeconds: row.oldest_stale_refund_age_seconds,
      lowStockProducts: row.low_stock_products,
      staleReadyOrders: row.stale_ready_orders,
      queueDepths: {
        refundsPending: row.refunds_pending,
        returnsRequested: row.returns_requested,
        riderPayoutsRequested: row.rider_payouts_requested,
        settlementsPending: row.settlements_pending,
        notificationsPendingOld: row.notifications_pending_old,
        notificationsFailed24h: row.notifications_failed_24h,
      },
      readiness: { database: databaseUp, redis: redisUp },
      jobFailures: this.jobHealth.unresolvedFailures(),
      smsAttempts1h: sumSmsHealth(smsCounts.slice(0, 12)),
      smsProviderFailures1h: sumSmsHealth(smsCounts.slice(12)),
    };
  }

  /**
   * One evaluation cycle: read, judge, route. Critical alerts are
   * also captured to Sentry as message events (when configured) so
   * the error inbox and the alert channel tell the same story; the
   * dispatcher's cooldown governs the webhook, Sentry groups by
   * fingerprint title.
   */
  async evaluate(nowMs: number = Date.now()): Promise<AlertEvaluationResult> {
    const signals = await this.readSignals(nowMs);
    const alerts = evaluateSignals(signals, this.thresholds);
    const outcomes = await this.dispatcher.dispatch(alerts);
    for (const outcome of outcomes) {
      if (outcome.event !== 'firing' || outcome.delivery === 'suppressed-cooldown') continue;
      const alert = alerts.find((a) => a.key === outcome.key);
      if (alert?.severity === 'critical') {
        this.reporter.captureMessage(`ALERT ${alert.title}: ${alert.detail}`, 'error', {
          tags: { alert_key: alert.key },
          extra: { value: alert.value, threshold: alert.threshold },
        });
      }
    }
    const result: AlertEvaluationResult = {
      evaluatedAt: new Date(nowMs).toISOString(),
      signals,
      alerts,
      outcomes,
    };
    this.lastEvaluatedAt = result.evaluatedAt;
    this.lastResult = result;
    if (alerts.length > 0) {
      this.logger.warn(
        `alert evaluation: ${alerts.length} firing ` +
          `[${outcomes.map((o) => `${o.key}:${o.event}:${o.delivery}`).join(', ')}]`,
      );
    }
    return result;
  }

  /** Dispatcher + evaluation state for the admin ops summary. */
  alertState(): {
    webhookConfigured: boolean;
    cooldownMinutes: number;
    sentryEnabled: boolean;
    evaluatedInThisProcess: boolean;
    lastEvaluatedAt: string | null;
    active: Array<{ key: string; severity: Alert['severity']; title: string }>;
    lastFired: ReturnType<AlertDispatcher['snapshot']>['lastFired'];
  } {
    const snapshot = this.dispatcher.snapshot();
    return {
      webhookConfigured: snapshot.webhookConfigured,
      cooldownMinutes: snapshot.cooldownMinutes,
      sentryEnabled: this.reporter.enabled,
      // Alert dispatch state lives on the RUN_JOBS instance; an API
      // instance answering the summary says so instead of implying
      // "no alerts" from an empty local registry.
      evaluatedInThisProcess: this.lastEvaluatedAt !== null,
      lastEvaluatedAt: this.lastEvaluatedAt,
      active: snapshot.active,
      lastFired: snapshot.lastFired,
    };
  }

  /** The last evaluation in this process, for tests/diagnostics. */
  get lastEvaluation(): AlertEvaluationResult | null {
    return this.lastResult;
  }
}

/** Kathmandu calendar date (`YYYY-MM-DD`) for an instant. */
export function kathmanduToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIMEZONE }).format(now);
}
