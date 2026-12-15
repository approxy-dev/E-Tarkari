import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationDispatchService } from '../../common/notifications/notification-dispatch.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import { PushReceiptsService } from '../../push/push-receipts.service.js';
// Value import: constructor parameter (see DbService note below).
import { AlertEvaluationService } from '../../observability/alert-evaluation.service.js';
// Value import, not `import type`: Nest reads the constructor parameter types
// from decorator metadata, and a type-only import erases the value (ADR 0002).
import { DbService } from '../../db/db.service.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { kathmanduDate } from '../batches/batch-rules.js';
import { runMoneyReconciliation, type MoneyReconciliation } from '../payments/reconciliation.js';
import { DispatchRepository } from '../riders/dispatch.repository.js';
import { DispatchService } from '../riders/dispatch.service.js';
import {
  RIDER_LOCATION_STALE_MINUTES,
  RIDER_LOCATION_STALENESS_BATCH_LIMIT,
  STALE_READY_ORDER_BATCH_LIMIT,
  isRiderLocationStale,
  parseStaleReadyOrderAlertMinutes,
} from './dispatch-ops.rules.js';
import type { JobDefinition, JobResult } from './job-runner.js';
import {
  ORDER_EXPIRY_BATCH_LIMIT,
  SCHEDULED_ACCEPT_WAIT_CAP_MINUTES,
  parseOrderAcceptTimeoutMinutes,
} from './order-expiry.rules.js';

/**
 * The maintenance jobs themselves (T2.17, upload expiry added T3.02,
 * batch expiry T3.09, stale-cart abandonment T4.04, order expiry
 * T4.10, money reconciliation T5.09, licence expiry T6.03,
 * assignment expiry T6.04, stale-ready alert and rider location
 * staleness T6.10, notification dispatch T7.07, push receipts
 * T11.05, alert evaluation T11.07, retention purge T11.09):
 * cleanups, reconciliation/alert checks, lifecycle flips and one
 * delivery dispatcher, as plain functions over the database (plus
 * the storage port for upload bytes and the push/SMS ports for
 * notification delivery).
 *
 * They are scheduler-agnostic on purpose. `job-runner.ts` decides *when*;
 * this file decides *what*, and the same definitions run under BullMQ in
 * production and under in-process timers without Redis (D9). Every job is
 * idempotent and safe to run twice, because both schedulers — and a manual
 * `JobsService.runJob` — may overlap a scheduled run.
 *
 * Privileges, verified against `etarkari_test` before writing this: migration
 * `0002` revokes writes on the ledgers, stock and wallets, but **not** on
 * `otp_codes`, `refresh_tokens` or `stock_batches`, so `app_backend` holds
 * `DELETE`/`UPDATE` on them and these jobs run as the normal runtime role.
 * No role switch, no new grant, no migration. The one job family that
 * cannot run here — rider
 * location partition maintenance, whose functions are not `SECURITY DEFINER`
 * — stays an owner-role ops cron; see `docs/ops-jobs.md`.
 *
 * The cutoffs are computed from an injected clock and bound as parameters
 * rather than written as `now() - interval '1 day'` in the SQL. That makes
 * the boundary unit-testable without waiting or backdating fixtures, at the
 * price of trusting the app clock — which the OTP and token expiry paths
 * already do. Hosts are expected to run NTP; a skewed clock shifts a cleanup
 * boundary by the skew, it does not delete live rows, because both cutoffs
 * sit far behind the rows' own expiry.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** OTP rows are kept one day past creation, for abuse investigation. */
export const OTP_CLEANUP_JOB = 'otp-cleanup';
/** Refresh rows are kept seven days past expiry, for reuse forensics. */
export const REFRESH_CLEANUP_JOB = 'refresh-cleanup';
/** Stock-vs-ledger reconciliation, every fifteen minutes. */
export const DRIFT_CHECK_JOB = 'drift-check';
/** Unconfirmed upload grants past their one-hour window, hourly (T3.02). */
export const UPLOAD_CLEANUP_JOB = 'upload-cleanup';
/** Available batches past their expiry date (Kathmandu day), daily (T3.09). */
export const BATCH_EXPIRY_JOB = 'batch-expiry';
/** Active carts untouched for seven days become abandoned, daily (T4.04). */
export const CART_CLEANUP_JOB = 'cart-cleanup';
/** Pending orders past the accept timeout auto-cancel, every minute (T4.10). */
export const ORDER_EXPIRY_JOB = 'order-expiry';
/** Payments/refunds/wallet reconciliation, nightly (daily) (T5.09). */
export const MONEY_RECONCILIATION_JOB = 'money-reconciliation';
/** Approved riders past licence expiry go offline + `expired`, daily (T6.03). */
export const RIDER_LICENCE_EXPIRY_JOB = 'rider-licence-expiry';
/** Stale dispatch offers flip to `expired` and re-offer, every 15 s (T6.04). */
export const ASSIGNMENT_EXPIRY_JOB = 'assignment-expiry';
/** Ready orders waiting past the alert threshold alert + re-dispatch, every 5 min (T6.10). */
export const STALE_READY_ORDER_ALERT_JOB = 'stale-ready-order-alert';
/** Online riders silent over 10 minutes are forced offline, every minute (T6.10). */
export const RIDER_LOCATION_STALENESS_JOB = 'rider-location-staleness';
/** Queued push/SMS notifications are claimed and sent, every 15 s (T7.07). */
export const NOTIFICATION_DISPATCH_JOB = 'notification-dispatch';
/** Expo push receipts are read back and dead tokens pruned, every 15 min (T11.05). */
export const PUSH_RECEIPTS_JOB = 'push-receipts';
/** Operational signals judged and routed to a human, every 5 min (T11.07). */
export const ALERT_EVALUATION_JOB = 'alert-evaluation';
/** Aged notifications + stale device tokens purged, daily (T11.09). */
export const RETENTION_PURGE_JOB = 'retention-purge';
/** COD-overdue online riders are forced offline, every 5 min (0027). */
export const COD_OVERDUE_OFFLINE_JOB = 'cod-overdue-offline';
/** Lapsed 15-minute package reservations expire, every minute (0026). */
export const PACKAGE_RESERVATION_EXPIRY_JOB = 'package-reservation-expiry';

/** Read inbox rows are kept 180 days (T11.09 retention decision). */
export const NOTIFICATION_READ_RETENTION_DAYS = 180;
/** Unread/terminal rows are kept 365 days; pending rows never purge. */
export const NOTIFICATION_UNREAD_RETENTION_DAYS = 365;
/** Device tokens unseen for 180 days are stale registrations. */
export const DEVICE_TOKEN_RETENTION_DAYS = 180;
/** Per-table delete bound per run; the daily cadence drains backlog. */
export const RETENTION_PURGE_BATCH_LIMIT = 5000;

/**
 * Where a non-zero drift count is reported.
 *
 * A seam, not a metrics system: the default implementation logs at `error`.
 * Since T11.07 the human routing lives in the `alert-evaluation` job, which
 * re-reads the same signal every five minutes and routes it through the
 * alert dispatcher (webhook/log, cooldown-deduped) — one routing path, so
 * this hook stays the immediate log line and does not double-alert.
 */
export interface DriftAlertHook {
  onInventoryDrift(driftedProducts: number): void;
}

/** Token that injects the active {@link DriftAlertHook}. */
export const DRIFT_ALERT_HOOK = Symbol('DRIFT_ALERT_HOOK');

/** Default hook: an `error` log line. See {@link DriftAlertHook}. */
@Injectable()
export class LoggingDriftAlertHook implements DriftAlertHook {
  private readonly logger = new Logger('Jobs');

  onInventoryDrift(driftedProducts: number): void {
    this.logger.error(
      `inventory drift detected: ${driftedProducts} product(s) disagree with ` +
        'the inventory ledger (v_inventory_drift). Stock is written only ' +
        'through inventory_movements, so a non-zero count means a bug or a ' +
        'manual edit — investigate before the next stock movement.',
    );
  }
}

/**
 * Where money-reconciliation findings are reported (T5.09) —
 * the drift hook's sibling seam. The default logs at `error`
 * with counts and the offending ids/amounts (never names,
 * phones or provider payloads); when Sentry/metrics land they
 * implement this interface and the job does not change. There
 * are no external alerting credentials today, so the error log
 * plus the admin payments report (which surfaces the same
 * findings live) are the alert.
 */
export interface MoneyReconciliationAlertHook {
  onMoneyReconciliationFindings(findings: MoneyReconciliation): void;
}

/** Token that injects the active {@link MoneyReconciliationAlertHook}. */
export const MONEY_RECONCILIATION_ALERT_HOOK = Symbol('MONEY_RECONCILIATION_ALERT_HOOK');

/** Default hook: an `error` log line. See {@link MoneyReconciliationAlertHook}. */
@Injectable()
export class LoggingMoneyReconciliationAlertHook implements MoneyReconciliationAlertHook {
  private readonly logger = new Logger('Jobs');

  onMoneyReconciliationFindings(findings: MoneyReconciliation): void {
    const orders = findings.orderPaymentStatusMismatches;
    const wallets = findings.walletBalanceMismatches;
    const stale = findings.stalePendingRefunds;
    // Ids and amounts only — enough to open the admin report and
    // find the rows, nothing a log aggregator should not hold.
    // Lists arrive capped (100 per check); the counts are true.
    this.logger.error(
      `money reconciliation found ${findings.totalFindings} finding(s): ` +
        `${orders.count} order payment-status mismatch(es) ` +
        `[${orders.items.map((i) => `order ${i.orderId} (#${i.orderNumber}) stored=${i.actualStatus} expected=${i.expectedStatus} paid=${i.paidTotal} refunded=${i.refundedTotal} total=${i.orderTotal}`).join('; ')}], ` +
        `${wallets.count} wallet balance mismatch(es) ` +
        `[${wallets.items.map((i) => `user ${i.userId} balance=${i.balance ?? 'missing'} ledger=${i.ledgerSum} difference=${i.difference}`).join('; ')}], ` +
        `${stale.count} refund(s) pending over 48h ` +
        `[${stale.items.map((i) => `refund ${i.refundId} order ${i.orderId} amount=${i.amount} ageSeconds=${i.ageSeconds}`).join('; ')}]. ` +
        'Nothing was auto-fixed: investigate the cause, then correct the ' +
        'rows by hand. GET /admin/reports/payments shows the same findings live.',
    );
  }
}

/**
 * One stale ready order in a {@link StaleReadyOrdersAlert}:
 * ids, the ready age and the offer counts an operator needs to
 * act (admin assign, call the store) — never a customer name,
 * phone or address, and never a location.
 */
export interface StaleReadyOrder {
  orderId: string;
  orderNumber: string;
  storeId: string;
  /** When the order first became ready (ISO); a drop does not restamp it. */
  readyAt: string;
  ageSeconds: number;
  /** Open (`offered`) assignments at judgement time. */
  openOffers: number;
  /** Assignments the order has ever made, against the 15-offer cap. */
  totalOffers: number;
  /** Fresh offers this run's re-dispatch made (0 when spent or nobody new). */
  reoffered: number;
}

/** What the stale-ready job found in one run (T6.10). */
export interface StaleReadyOrdersAlert {
  thresholdMinutes: number;
  /** Oldest-ready first, capped at the job's batch limit. */
  orders: StaleReadyOrder[];
}

/**
 * Where stale ready orders are reported (T6.10) — the drift and
 * money-reconciliation hooks' sibling seam. The default logs at
 * `error` with order ids/numbers and ages; when Sentry/metrics
 * land they implement this interface and the job does not
 * change. There is no admin read for this today: the alert log
 * plus the order itself (still `ready_for_pickup`, assignable
 * by hand) are the operator surface.
 */
export interface StaleReadyOrderAlertHook {
  onStaleReadyOrders(alert: StaleReadyOrdersAlert): void;
}

/** Token that injects the active {@link StaleReadyOrderAlertHook}. */
export const STALE_READY_ORDER_ALERT_HOOK = Symbol('STALE_READY_ORDER_ALERT_HOOK');

/** Default hook: an `error` log line. See {@link StaleReadyOrderAlertHook}. */
@Injectable()
export class LoggingStaleReadyOrderAlertHook implements StaleReadyOrderAlertHook {
  private readonly logger = new Logger('Jobs');

  onStaleReadyOrders(alert: StaleReadyOrdersAlert): void {
    // Ids, numbers and ages only — enough to open the order and
    // assign a rider by hand, nothing a log aggregator should
    // not hold. The list is capped by the job's batch limit.
    this.logger.error(
      `stale ready order(s): ${alert.orders.length} order(s) ready_for_pickup ` +
        `for over ${alert.thresholdMinutes} minute(s) with no accepted rider ` +
        `[${alert.orders.map((o) => `order ${o.orderId} (#${o.orderNumber}) store ${o.storeId} readyAgeSeconds=${o.ageSeconds} openOffers=${o.openOffers} totalOffers=${o.totalOffers} reoffered=${o.reoffered}`).join('; ')}]. ` +
        'Re-dispatch was attempted within the offer caps; assign a rider ' +
        'by hand (POST /admin/orders/:id/assign) or check rider coverage ' +
        'near the store. The alert repeats every run while an order waits.',
    );
  }
}

@Injectable()
export class MaintenanceJobs {
  private readonly logger = new Logger('Jobs');

  constructor(
    private readonly db: DbService,
    @Inject(DRIFT_ALERT_HOOK) private readonly driftAlert: DriftAlertHook,
    // Optional only so unit tests can construct the jobs with a fake
    // database alone; JobsModule always provides the real adapter.
    // Without it the cleanup still deletes rows and reports the bytes
    // it could not delete as failed, rather than skipping the job.
    @Optional() @Inject(STORAGE_PORT) private readonly storage?: StoragePort,
    // Optional for the same reason; AuditService is stateless (a
    // logger and the INSERT), so the fallback is the real thing,
    // not a stub — batch expiry must audit even in a bare harness.
    @Optional() audit?: AuditService,
    // Optional for the same reason; the fallback is the real
    // logging hook, so findings alert even in a bare harness.
    @Optional()
    @Inject(MONEY_RECONCILIATION_ALERT_HOOK)
    moneyAlert?: MoneyReconciliationAlertHook,
    // Optional for the same reason; the fallback is the real
    // dispatch service over this database, so assignment expiry
    // works even in a bare harness. JobsModule provides it.
    @Optional() dispatch?: DispatchService,
    // Optional for the same reason; the fallback is the real
    // logging hook, so stale orders alert even in a bare harness.
    @Optional()
    @Inject(STALE_READY_ORDER_ALERT_HOOK)
    staleReadyAlert?: StaleReadyOrderAlertHook,
    // Optional for the same reason; stateless like AuditService,
    // so the fallback is the real enqueue writer (T7.06).
    @Optional() notifications?: NotificationService,
    // Optional for the same reason, but with no fallback: the
    // dispatcher needs the configured push/SMS providers, and a
    // bare harness has no config to choose them from. The global
    // notifications module always provides it in the real graph;
    // without it the job fails loudly rather than sending through
    // a guessed provider (T7.07).
    @Optional() notificationDispatch?: NotificationDispatchService,
    // Optional for the same reason; without it the receipt job
    // fails loudly rather than guessing a provider (T11.05).
    @Optional() pushReceipts?: PushReceiptsService,
    // Optional for the same reason; without it the alert job
    // fails loudly rather than silently not alerting (T11.07).
    // The global observability module provides it in the real graph.
    @Optional() alertEvaluation?: AlertEvaluationService,
  ) {
    this.notificationDispatch = notificationDispatch;
    this.pushReceipts = pushReceipts;
    this.alertEvaluation = alertEvaluation;
    this.audit = audit ?? new AuditService();
    this.notifications = notifications ?? new NotificationService();
    this.moneyAlert = moneyAlert ?? new LoggingMoneyReconciliationAlertHook();
    this.dispatch =
      dispatch ?? new DispatchService(db, new DispatchRepository(), this.audit, this.notifications);
    this.staleReadyAlert = staleReadyAlert ?? new LoggingStaleReadyOrderAlertHook();
  }

  private readonly audit: AuditService;
  private readonly notifications: NotificationService;
  private readonly moneyAlert: MoneyReconciliationAlertHook;
  private readonly dispatch: DispatchService;
  private readonly staleReadyAlert: StaleReadyOrderAlertHook;
  private readonly notificationDispatch?: NotificationDispatchService;
  private readonly pushReceipts?: PushReceiptsService;
  private readonly alertEvaluation?: AlertEvaluationService;

  /**
   * The job definitions, in schedule order.
   *
   * `clock` is injectable so tests can pin the cutoff boundary; production
   * passes nothing and gets `Date.now`. It is read at run time, not at
   * definition time, so a long-lived definition never deletes against a
   * stale cutoff.
   */
  definitions(clock: () => number = Date.now): JobDefinition[] {
    return [
      {
        name: OTP_CLEANUP_JOB,
        intervalMs: DAY_MS,
        // First run minutes after boot, staggered: see JobDefinition.
        initialDelayMs: 5 * 60 * 1000,
        run: () => this.deleteExpiredOtpCodes(clock()),
      },
      {
        name: REFRESH_CLEANUP_JOB,
        intervalMs: DAY_MS,
        initialDelayMs: 6 * 60 * 1000,
        run: () => this.deleteExpiredRefreshTokens(clock()),
      },
      {
        name: DRIFT_CHECK_JOB,
        intervalMs: 15 * 60 * 1000,
        initialDelayMs: 60 * 1000,
        run: () => this.checkInventoryDrift(),
      },
      {
        name: UPLOAD_CLEANUP_JOB,
        // Hourly: grants live one hour, so an abandoned upload's row
        // and bytes are gone within roughly two hours of creation.
        intervalMs: HOUR_MS,
        initialDelayMs: 7 * 60 * 1000,
        run: () => this.deleteExpiredUploads(clock()),
      },
      {
        name: BATCH_EXPIRY_JOB,
        // Daily: expiry is a calendar-date boundary (Kathmandu), so
        // one run a day flips everything that crossed it; the
        // near-expiry list already surfaces overdue batches between
        // runs. First run staggered after the cleanups.
        intervalMs: DAY_MS,
        initialDelayMs: 8 * 60 * 1000,
        run: () => this.expireBatches(clock()),
      },
      {
        name: CART_CLEANUP_JOB,
        // Daily: staleness is a seven-day boundary, so one run a day
        // flips everything that crossed it. First run staggered
        // after batch-expiry.
        intervalMs: DAY_MS,
        initialDelayMs: 9 * 60 * 1000,
        run: () => this.abandonStaleCarts(clock()),
      },
      {
        name: ORDER_EXPIRY_JOB,
        // Every minute: the accept timeout is a customer-facing
        // promise (seeded 30 minutes, tunable down to 5), so the
        // cancellation should land within a minute of the deadline,
        // not up to five after it. The scan is the partial pending
        // index (0007) and a run cancels at most
        // ORDER_EXPIRY_BATCH_LIMIT orders, so the cadence is cheap.
        // First run 30 s after boot — ahead of drift-check's minute
        // — so a restart clears whatever expired while the API was
        // down before anything else reports on the database.
        intervalMs: 60 * 1000,
        initialDelayMs: 30 * 1000,
        run: () => this.expirePendingOrders(clock()),
      },
      {
        name: ASSIGNMENT_EXPIRY_JOB,
        // Every 15 seconds: offers live 30 seconds, so a lapsed
        // round is flipped and re-offered to the next riders
        // within one interval of expiring — the finest cadence
        // either runner needs to honour (BullMQ repeat and the
        // in-process timer both take the interval as-is). The
        // scan is the partial offered-expiry index (0012) and a
        // run re-judges at most 100 orders, so the cadence is
        // cheap. First run 15 s after boot, ahead of
        // order-expiry, so offers that lapsed while the API was
        // down are replaced before anything else reports.
        intervalMs: 15 * 1000,
        initialDelayMs: 15 * 1000,
        run: () => this.expireAssignments(clock()),
      },
      {
        name: RIDER_LOCATION_STALENESS_JOB,
        // Every minute: the threshold is ten silent minutes, so
        // a rider is forced offline within about eleven minutes
        // of their last ping — soon enough that the online pool
        // dispatch and admins see is real, without scanning
        // riders at assignment-expiry cadence. The scan is the
        // partial online index (0016) and a run re-judges at
        // most 100 riders. First run 45 s after boot, after
        // order-expiry, so riders who went silent while the API
        // was down are taken offline early.
        intervalMs: 60 * 1000,
        initialDelayMs: 45 * 1000,
        run: () => this.expireStaleRiderLocations(clock()),
      },
      {
        name: STALE_READY_ORDER_ALERT_JOB,
        // Every five minutes: the alert threshold is fifteen
        // minutes (seeded, tunable 5–240), so an order alerts
        // within five minutes of crossing it and re-alerts at
        // most every five minutes while it waits — the cadence
        // is the alert's rate limit, which is why no dedupe
        // state is kept. The scan is the partial ready index
        // (0016) and a run re-judges at most 100 orders. First
        // run two minutes after boot, after drift-check, so a
        // restart surfaces orders that went stale while the API
        // was down without racing the boot cleanups.
        intervalMs: 5 * 60 * 1000,
        initialDelayMs: 2 * 60 * 1000,
        run: () => this.alertStaleReadyOrders(clock()),
      },
      {
        name: RIDER_LICENCE_EXPIRY_JOB,
        // Daily: licence expiry is a calendar-date boundary
        // (Kathmandu), like batch expiry. First run staggered
        // after money-reconciliation. The online gate also
        // refuses a lapsed licence between runs, so the cadence
        // bounds how long the row says `approved`, not whether
        // the rider can take work.
        intervalMs: DAY_MS,
        initialDelayMs: 11 * 60 * 1000,
        run: () => this.expireRiderLicences(clock()),
      },
      {
        name: MONEY_RECONCILIATION_JOB,
        // Nightly (daily): the checks scan orders, payments,
        // refunds, wallets and the wallet ledger, and a
        // discrepancy is a bug or a manual edit to investigate
        // in working hours, not a minute-level promise — the
        // stale-refund threshold is 48 h, so a daily run still
        // alerts within a day of crossing it. First run
        // staggered after cart-cleanup.
        intervalMs: DAY_MS,
        initialDelayMs: 10 * 60 * 1000,
        run: () => this.reconcileMoney(clock()),
      },
      {
        name: NOTIFICATION_DISPATCH_JOB,
        // Every 15 seconds: a queued push is a customer/rider
        // promise (an assignment offer expires in 30 s), so
        // delivery latency is bounded by one interval, like
        // assignment expiry. The claim scan is the partial
        // pending index (0019) and a run claims at most 50 rows,
        // so the cadence is cheap when the queue is empty. First
        // run 10 s after boot, ahead of assignment-expiry, so
        // notifications queued while the API was down go out
        // before anything else reports. Overlapping runs are
        // safe: claims are SKIP LOCKED and leased (T7.07).
        intervalMs: 15 * 1000,
        initialDelayMs: 10 * 1000,
        run: () => this.dispatchNotifications(clock()),
      },
      {
        name: PUSH_RECEIPTS_JOB,
        // Every 15 minutes: Expo receipts are ready about 15
        // minutes after sending and cleared after 24 hours, so
        // this cadence reads each receipt well inside its
        // retention and prunes dead device tokens before the
        // next day's sends pay to reach them (T11.05). First run
        // 12 minutes after boot, staggered from dispatch.
        intervalMs: 15 * 60 * 1000,
        initialDelayMs: 12 * 60 * 1000,
        run: () => this.checkPushReceipts(clock()),
      },
      {
        name: ALERT_EVALUATION_JOB,
        // Every five minutes: drift/stale-ready/refund signals are
        // minute-scale operational facts, and the dispatcher's
        // cooldown (default 60 min) — not this cadence — is what
        // stops a standing condition from re-alerting. First run
        // 90 s after boot, after drift-check's minute, so a restart
        // routes whatever accumulated while the API was down.
        intervalMs: 5 * 60 * 1000,
        initialDelayMs: 90 * 1000,
        run: () => this.evaluateAlerts(clock()),
      },
      {
        name: RETENTION_PURGE_JOB,
        // Daily: the boundaries are 180/365 days, so one run a day
        // purges everything that crossed them; each table's delete
        // is batch-bounded so a first run against years of history
        // cannot lock the inbox. First run 13 minutes after boot,
        // after push-receipts, staggered from the other dailies.
        intervalMs: DAY_MS,
        initialDelayMs: 13 * 60 * 1000,
        run: () => this.purgeRetainedData(clock()),
      },
      {
        name: COD_OVERDUE_OFFLINE_JOB,
        // Every five minutes: the 9 PM deposit deadline and the
        // held-cash cap are judged in the database
        // (`rider_cod_overdue`); go-online and package claim already
        // refuse an overdue rider, so this bounds how long an
        // already-online rider stays in the pool. Busy riders are
        // never forced mid-delivery.
        intervalMs: 5 * 60 * 1000,
        initialDelayMs: 2 * 60 * 1000,
        run: () => this.forceCodOverdueRidersOffline(clock()),
      },
      {
        name: PACKAGE_RESERVATION_EXPIRY_JOB,
        // Every minute: reservations also expire lazily on every
        // package read/reserve/confirm, so this only keeps the
        // claim audit current for packages nobody re-reads.
        intervalMs: 60 * 1000,
        initialDelayMs: 50 * 1000,
        run: () => this.expirePackageReservations(clock()),
      },
    ];
  }

  /**
   * Claims and sends queued push/SMS notifications (T7.07). The
   * work — claim lease, backoff, terminal states, redacted
   * `last_error` — is the dispatch service's; this wrapper only
   * shapes the job result/log detail. Rows affected is rows
   * claimed: a run that claimed nothing is the healthy idle.
   */
  async dispatchNotifications(nowMs: number): Promise<JobResult> {
    if (!this.notificationDispatch) {
      throw new Error(
        'notification dispatch is not configured: NotificationDispatchService ' +
          'was not provided (the global notifications module provides it)',
      );
    }
    const result = await this.notificationDispatch.dispatch(nowMs);
    if (result.failed > 0) {
      this.logger.warn(
        `notification-dispatch parked ${result.failed} notification(s) failed ` +
          'this run; last_error on each row names the redacted cause.',
      );
    }
    return {
      rowsAffected: result.claimed,
      detail:
        `claimed=${result.claimed} sent=${result.sent} skipped=${result.skipped} ` +
        `failed=${result.failed} retried=${result.retried} ` +
        `prunedDevices=${result.prunedDevices}`,
    };
  }

  /**
   * Reads Expo push receipts back and prunes dead device tokens
   * (T11.05). The judgement lives in `PushReceiptsService`; this
   * wrapper shapes the job result. Rows affected is tickets
   * resolved plus expired swept.
   */
  async checkPushReceipts(nowMs: number): Promise<JobResult> {
    if (!this.pushReceipts) {
      throw new Error(
        'push receipts are not configured: PushReceiptsService was not ' +
          'provided (the global notifications module provides it)',
      );
    }
    const result = await this.pushReceipts.checkReceipts(nowMs);
    return {
      rowsAffected: result.resolved + result.expired,
      detail:
        `checked=${result.checked} resolved=${result.resolved} ` +
        `prunedDevices=${result.prunedDevices} expired=${result.expired}`,
    };
  }

  /**
   * Judges the operational signals and routes firing alerts to a
   * human (T11.07). The judgement/routing lives in
   * `AlertEvaluationService` + the dispatcher; this wrapper shapes
   * the job result. Rows affected is alerts currently firing, so
   * the finish log graphs the standing-alert count.
   */
  async evaluateAlerts(nowMs: number): Promise<JobResult> {
    if (!this.alertEvaluation) {
      throw new Error(
        'alert evaluation is not configured: AlertEvaluationService ' +
          'was not provided (the global observability module provides it)',
      );
    }
    const result = await this.alertEvaluation.evaluate(nowMs);
    const delivered = result.outcomes.filter(
      (o) => o.event === 'firing' && o.delivery !== 'suppressed-cooldown',
    ).length;
    const resolved = result.outcomes.filter((o) => o.event === 'resolved').length;
    return {
      rowsAffected: result.alerts.length,
      detail:
        `firing=${result.alerts.length} delivered=${delivered} resolved=${resolved} ` +
        `drift=${result.signals.driftedProducts} ` +
        `staleRefunds=${result.signals.stalePendingRefunds} ` +
        `lowStock=${result.signals.lowStockProducts} ` +
        `staleReady=${result.signals.staleReadyOrders}`,
    };
  }

  /**
   * `DELETE FROM otp_codes WHERE created_at < now - 1 day`.
   *
   * Runs in a transaction with a null actor: there is no user behind a
   * scheduled job, and `DbService.withTx` documents null as exactly this
   * case. The transaction is also what returns `rowCount` — `DbService.query`
   * returns rows only, and the finish log needs the count.
   */
  async deleteExpiredOtpCodes(nowMs: number): Promise<JobResult> {
    const cutoff = new Date(nowMs - DAY_MS);
    const deleted = await this.db.withTx(null, async (client) => {
      const result = await client.query('DELETE FROM otp_codes WHERE created_at < $1', [cutoff]);
      return result.rowCount ?? 0;
    });
    return { rowsAffected: deleted };
  }

  /**
   * `DELETE FROM refresh_tokens WHERE expires_at < now - 7 days`.
   *
   * Seven days past expiry, not at expiry: a recently expired token is
   * evidence when a reuse alert fires, and the table is small. Revoked but
   * unexpired rows are kept for the same reason — reuse detection reads
   * them.
   */
  async deleteExpiredRefreshTokens(nowMs: number): Promise<JobResult> {
    const cutoff = new Date(nowMs - 7 * DAY_MS);
    const deleted = await this.db.withTx(null, async (client) => {
      const result = await client.query('DELETE FROM refresh_tokens WHERE expires_at < $1', [
        cutoff,
      ]);
      return result.rowCount ?? 0;
    });
    return { rowsAffected: deleted };
  }

  /**
   * Retention purge (T11.09; policy in
   * `docs/runbooks/data-protection.md` §3): the two row families
   * whose growth is unbounded and whose value expires.
   *
   * Notifications: read rows older than
   * {@link NOTIFICATION_READ_RETENTION_DAYS} days and unread rows
   * older than {@link NOTIFICATION_UNREAD_RETENTION_DAYS} days are
   * deleted — but only in a terminal status. A `pending` push/SMS
   * row is undelivered work, not history: however old it is, this
   * job never deletes it, because silently dropping a queued
   * notification would hide the stuck queue the alert-evaluation
   * queue-depth signal exists to surface. Push/SMS rows carry no
   * `read_at` (only the inbox marks read), so delivered/failed/
   * skipped rows fall under the 365-day line. The inbox is the
   * user's record until those lines; anonymisation deletes a
   * user's rows immediately, ahead of this schedule.
   *
   * Device tokens: `last_seen_at` older than
   * {@link DEVICE_TOKEN_RETENTION_DAYS} days. Provider-evidenced
   * dead tokens are already pruned at send/receipt time (T11.05);
   * this bounds registrations whose device simply never returned
   * (re-registering refreshes `last_seen_at`, so a live device is
   * never purged). Push tickets need no line here: `push-receipts`
   * sweeps them past Expo's 24-hour receipt retention.
   *
   * What this job deliberately never touches: `audit_logs`
   * (evidence; `app_backend` holds no DELETE on it and the
   * append-only trigger refuses — keep-and-archive is an owner
   * decision, data-protection.md §3) and
   * `rider_location_history` (partition DROP under the owner-role
   * cron; DDL is not granted to `app_backend`).
   *
   * Each delete is batch-bounded ({@link RETENTION_PURGE_BATCH_LIMIT}
   * oldest first, indexed by migration 0022) inside one null-actor
   * transaction; cutoffs are computed from the injected clock and
   * bound as parameters, the cleanup pattern. Idempotent: a rerun
   * finds nothing the first run took, and a backlog larger than
   * one batch drains over successive daily runs.
   */
  async purgeRetainedData(nowMs: number): Promise<JobResult> {
    const readCutoff = new Date(nowMs - NOTIFICATION_READ_RETENTION_DAYS * DAY_MS);
    const unreadCutoff = new Date(nowMs - NOTIFICATION_UNREAD_RETENTION_DAYS * DAY_MS);
    const deviceCutoff = new Date(nowMs - DEVICE_TOKEN_RETENTION_DAYS * DAY_MS);
    const { notifications, deviceTokens } = await this.db.withTx(null, async (client) => {
      const purgedNotifications = await client.query(
        `DELETE FROM notifications
          WHERE id IN (SELECT id FROM notifications
                        WHERE status <> 'pending'
                          AND ((read_at IS NOT NULL AND created_at < $1)
                               OR (read_at IS NULL AND created_at < $2))
                        ORDER BY created_at
                        LIMIT $3)`,
        [readCutoff, unreadCutoff, RETENTION_PURGE_BATCH_LIMIT],
      );
      const purgedDevices = await client.query(
        `DELETE FROM device_tokens
          WHERE id IN (SELECT id FROM device_tokens
                        WHERE last_seen_at < $1
                        ORDER BY last_seen_at
                        LIMIT $2)`,
        [deviceCutoff, RETENTION_PURGE_BATCH_LIMIT],
      );
      return {
        notifications: purgedNotifications.rowCount ?? 0,
        deviceTokens: purgedDevices.rowCount ?? 0,
      };
    });
    return {
      rowsAffected: notifications + deviceTokens,
      detail: `notifications=${notifications} deviceTokens=${deviceTokens}`,
    };
  }

  /**
   * Deletes upload grants whose window closed, then their bytes
   * (T3.02). Rows go through `delete_expired_file_uploads()` — the
   * SECURITY DEFINER function from 0005, because `app_backend` has no
   * DELETE on `file_uploads` and the function can only remove
   * pending-past-expiry or expired rows, never a confirmed file.
   *
   * Rows first, bytes second, best-effort per object: a crash or a
   * storage outage between the two leaves orphan bytes (invisible —
   * no row names them — swept by the bucket lifecycle rule in
   * docs/runbooks/storage.md §5),
   * never a row promising a file that is gone. One run deletes at
   * most 500 rows; the hourly cadence drains any backlog. Idempotent:
   * a second run finds nothing the first already took.
   */
  async deleteExpiredUploads(nowMs: number): Promise<JobResult> {
    const keys = await this.db.withTx(null, async (client) => {
      const result = await client.query<{ storage_key: string }>(
        'SELECT storage_key FROM delete_expired_file_uploads($1, $2)',
        [new Date(nowMs), 500],
      );
      return result.rows.map((row) => row.storage_key);
    });

    let filesDeleted = 0;
    let filesFailed = 0;
    for (const key of keys) {
      try {
        if (!this.storage) throw new Error('no storage adapter configured');
        await this.storage.deleteObject(key);
        filesDeleted += 1;
      } catch (error) {
        filesFailed += 1;
        // No key in the log line: a private purpose's key is a locator
        // for a KYC document, and logs are kept longer than grants.
        this.logger.warn(
          `upload-cleanup could not delete an expired object: ${(error as Error).message}`,
        );
      }
    }
    return {
      rowsAffected: keys.length,
      detail: `filesDeleted=${filesDeleted} filesFailed=${filesFailed}`,
    };
  }

  /**
   * Flips `available` batches past their expiry date to `expired`
   * (T3.09): `expiry_date < today` where today is the **Kathmandu**
   * calendar date — a batch expiring today is sellable through
   * today and flips tomorrow, the same boundary the batch API
   * refuses to create past. The date is computed from the injected
   * clock and bound as a parameter (the cleanup pattern), so the
   * boundary is unit-testable.
   *
   * Only `available` batches flip: `depleted`/`discarded` are
   * already out of circulation, undated batches have nothing to
   * cross, and an already-`expired` batch is not re-flipped — which
   * is also what makes the job idempotent and twice-run safe (the
   * second run matches nothing the first took, audits nothing).
   *
   * **No spoilage movement is written (G8).** Batches are
   * visibility, not stock; auto-writing spoilage would move
   * `quantity_on_hand` for stock the batch ledger never added, and
   * double-count whatever a human already wrote off. Each flip
   * audits `batch.expire` (actor null — no user behind a scheduled
   * job) inside the same transaction, remainder included, so the
   * console/human reconciliation has the waste quantity on record.
   * The finish log carries the count (`rows=<n>`, plus `expired=<n>`
   * in the detail); a non-zero run also logs at `warn` here, since
   * expired stock sitting on a shelf is an operator-visible event,
   * not routine cleanup.
   */
  async expireBatches(nowMs: number): Promise<JobResult> {
    const today = kathmanduDate(new Date(nowMs));
    const flipped = await this.db.withTx(null, async (client) => {
      const result = await client.query<{
        id: string;
        product_id: string;
        expiry_date: string;
        remaining_qty: string;
      }>(
        `UPDATE stock_batches
            SET status = 'expired'
          WHERE status = 'available'
            AND expiry_date IS NOT NULL
            AND expiry_date < $1::date
          RETURNING id, product_id, expiry_date::text AS expiry_date, remaining_qty`,
        [today],
      );
      for (const row of result.rows) {
        await this.audit.record(client, {
          actorUserId: null,
          action: AUDIT_ACTIONS.batchExpire,
          entityType: 'batch',
          entityId: row.id,
          oldData: { status: 'available' },
          data: {
            productId: row.product_id,
            status: 'expired',
            expiryDate: row.expiry_date,
            remainingQty: row.remaining_qty,
          },
        });
      }
      return result.rows.length;
    });
    if (flipped > 0) {
      this.logger.warn(
        `batch-expiry flipped ${flipped} available batch(es) past expiry ` +
          `(before ${today}, Asia/Kathmandu) to expired. No spoilage ` +
          'movement was written (G8): stores reconcile stock by hand.',
      );
    }
    return { rowsAffected: flipped, detail: `expired=${flipped}` };
  }

  /**
   * Abandons active carts untouched for seven days (T4.04):
   * `status = 'active' AND updated_at < now - 7 days` flips to
   * `abandoned`, the same transition `DELETE /me/cart` performs.
   * Lines stay as history; `uq_active_cart` frees, so the customer's
   * next add at that store mints a fresh cart instead of resurrecting
   * week-old prices and stock assumptions. Every cart mutation bumps
   * `updated_at` (the service touches the cart row), so the boundary
   * is last activity, not creation.
   *
   * Idempotent: only `active` carts match, so a second run finds
   * nothing the first took. A cart being mutated concurrently holds
   * its row lock and bumps `updated_at`, so it is not abandoned
   * underneath the mutation. No audit rows — a cart is not
   * consequential (the roadmap's call) — but a non-zero run logs at
   * `warn` with the count, and the finish log carries
   * `abandoned=<n>`.
   */
  async abandonStaleCarts(nowMs: number): Promise<JobResult> {
    const cutoff = new Date(nowMs - 7 * DAY_MS);
    const abandoned = await this.db.withTx(null, async (client) => {
      const result = await client.query(
        `UPDATE carts SET status = 'abandoned'
          WHERE status = 'active' AND updated_at < $1`,
        [cutoff],
      );
      return result.rowCount ?? 0;
    });
    if (abandoned > 0) {
      this.logger.warn(
        `cart-cleanup abandoned ${abandoned} active cart(s) untouched ` +
          'for over 7 days. Their lines remain as history; the next ' +
          'add at each store starts a fresh cart.',
      );
    }
    return { rowsAffected: abandoned, detail: `abandoned=${abandoned}` };
  }

  /**
   * Auto-cancels `pending` orders the store did not accept within
   * `order_accept_timeout_minutes` (T4.10, seeded 30 by migration
   * 0007): status `cancelled`, reason `store_timeout`,
   * `cancelled_by` null — no user acted, and the history row's
   * actor is likewise null (`withTx(null)`). Everything
   * consequential is the DB's, verified not reimplemented:
   * `order_status_effects` releases the stock reservation and the
   * coupon usage and queues a pending refund for prepaid money,
   * exactly as a customer cancel or store reject does.
   *
   * The deadline is `orderAcceptDeadline` (order-expiry.rules.ts)
   * mirrored in SQL: immediate orders get `placed_at + timeout`;
   * scheduled orders the later of that and the earlier of
   * `scheduled_for - timeout` / `placed_at + 24h`, so scheduling
   * is not defeated by the timeout and a week-out order still
   * needs confirmation within a day. The setting is read once per
   * run and validated by `parseOrderAcceptTimeoutMinutes` — a
   * malformed or out-of-bounds value falls back to the seeded 30
   * rather than mass-cancelling or disabling expiry.
   *
   * Race safety is per order, not per batch: candidates are
   * scanned unlocked (oldest deadline first, at most
   * {@link ORDER_EXPIRY_BATCH_LIMIT}), then each order is locked
   * `FOR UPDATE` in its own transaction and re-judged — still
   * `pending`, deadline still crossed — before the update, which
   * repeats the status predicate as backstop. A store accept (or
   * customer cancel, or a second job instance) that locks first
   * wins; this run then sees the decided status and skips, which
   * is also what makes the job idempotent: a second run matches
   * nothing the first cancelled, audits nothing. Per-order
   * transactions also isolate failures — one poisoned order logs
   * and counts as `failed` instead of rolling back the batch and
   * blocking every later expiry behind it; the next minute's run
   * retries it. Each cancellation audits `order.auto_cancel`
   * (actor null) inside its transaction, naming the refund the
   * trigger queued (diffed by id, the store-reject pattern).
   */
  async expirePendingOrders(nowMs: number): Promise<JobResult> {
    const now = new Date(nowMs);
    const setting = await this.db.queryOne<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'order_accept_timeout_minutes'`,
    );
    const timeoutMinutes = parseOrderAcceptTimeoutMinutes(setting?.value);
    // The deadline expression, mirroring orderAcceptDeadline.
    // $2 = timeout minutes, $3 = scheduled-wait cap minutes.
    const deadline = `CASE
        WHEN o.scheduled_for IS NULL
          THEN o.placed_at + make_interval(mins => $2)
        ELSE GREATEST(
          o.placed_at + make_interval(mins => $2),
          LEAST(o.scheduled_for - make_interval(mins => $2),
                o.placed_at + make_interval(mins => $3)))
      END`;
    const candidates = await this.db.query<{ id: string }>(
      `SELECT o.id
         FROM orders o
        WHERE o.status = 'pending' AND ${deadline} <= $1
        ORDER BY ${deadline}, o.placed_at, o.id
        LIMIT $4`,
      [now, timeoutMinutes, SCHEDULED_ACCEPT_WAIT_CAP_MINUTES, ORDER_EXPIRY_BATCH_LIMIT],
    );

    let cancelled = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        const didCancel = await this.db.withTx(null, async (client) => {
          const locked = await client.query<{
            id: string;
            order_number: string;
            store_id: string;
            status: string;
            payment_method: string;
            total: string;
            placed_at: Date;
            scheduled_for: Date | null;
            deadline: Date;
          }>(
            `SELECT o.id, o.order_number::text AS order_number, o.store_id,
                    o.status, o.payment_method, o.total::text AS total,
                    o.placed_at, o.scheduled_for, ${deadline} AS deadline
               FROM orders o
              WHERE o.id = $1
              FOR UPDATE`,
            [candidate.id, timeoutMinutes, SCHEDULED_ACCEPT_WAIT_CAP_MINUTES],
          );
          const order = locked.rows[0];
          // Decided by someone else between scan and lock (accept,
          // cancel, another run), or no longer past its deadline:
          // not an error, and nothing is audited.
          if (order === undefined || order.status !== 'pending' || order.deadline > now) {
            return false;
          }
          const before = await client.query<{ id: string }>(
            'SELECT id FROM refunds WHERE order_id = $1',
            [order.id],
          );
          const updated = await client.query(
            `UPDATE orders
                SET status = 'cancelled',
                    cancellation_reason = 'store_timeout',
                    cancelled_by = NULL
              WHERE id = $1 AND status = 'pending'`,
            [order.id],
          );
          if ((updated.rowCount ?? 0) !== 1) return false;
          const queued = await client.query<{ amount: string | null }>(
            `SELECT SUM(amount)::text AS amount FROM refunds
              WHERE order_id = $1 AND NOT (id = ANY($2::uuid[]))`,
            [order.id, before.rows.map((row) => row.id)],
          );
          await this.audit.record(client, {
            actorUserId: null,
            action: AUDIT_ACTIONS.orderAutoCancel,
            entityType: 'order',
            entityId: order.id,
            oldData: { status: 'pending' },
            data: {
              storeId: order.store_id,
              orderNumber: order.order_number,
              reason: 'store_timeout',
              timeoutMinutes,
              placedAt: order.placed_at.toISOString(),
              scheduledFor: order.scheduled_for?.toISOString() ?? null,
              deadline: order.deadline.toISOString(),
              paymentMethod: order.payment_method,
              total: order.total,
              queuedRefundAmount: queued.rows[0]?.amount ?? null,
            },
          });
          // T7.06: an auto-cancel is a cancellation to both sides,
          // notified in the cancelling transaction under the
          // plain-cancel dedupe keys.
          const context = await this.notifications.orderContext(client, order.id);
          if (context !== null) {
            const storeRecipients = await this.notifications.storeUserIds(
              client,
              context.storeId,
              'all',
            );
            await this.notifications.enqueueMany(client, [
              {
                userId: context.customerId,
                templateKey: 'orderCancelled',
                params: {
                  orderNumber: context.orderNumber,
                  storeNameEn: context.storeNameEn,
                  storeNameNe: context.storeNameNe,
                },
                dedupeKey: `order.cancelled:${order.id}`,
                data: {
                  entityType: 'order',
                  entityId: order.id,
                  orderId: order.id,
                  storeId: context.storeId,
                },
              },
              ...storeRecipients.map((userId) => ({
                userId,
                templateKey: 'storeOrderCancelled' as const,
                params: { orderNumber: context.orderNumber },
                dedupeKey: `order.cancelled_store:${order.id}`,
                data: {
                  entityType: 'order',
                  entityId: order.id,
                  orderId: order.id,
                  storeId: context.storeId,
                },
              })),
            ]);
          }
          return true;
        });
        if (didCancel) cancelled += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(
          `order-expiry could not auto-cancel order ${candidate.id}: ` +
            `${(error as Error).message}. It stays pending; the next run retries it.`,
        );
      }
    }
    if (cancelled > 0) {
      this.logger.warn(
        `order-expiry auto-cancelled ${cancelled} pending order(s) the store ` +
          `did not accept within ${timeoutMinutes} minute(s) (store_timeout). ` +
          'Stock and coupon usage were released and prepaid refunds queued by the DB.',
      );
    }
    return {
      rowsAffected: cancelled,
      detail: `cancelled=${cancelled} failed=${failed} timeoutMinutes=${timeoutMinutes}`,
    };
  }

  /**
   * Money reconciliation (T5.09): per-order payments/refunds vs
   * `orders.payment_status`, wallet ledger sums vs balances, and
   * refunds pending over 48 hours — the checks in
   * `payments/reconciliation.ts`, shared with the admin payments
   * report so the alert and the report can never disagree.
   *
   * **Report-only.** The transaction is read-only (PostgreSQL
   * enforces it) with a null actor: the job never recomputes a
   * payment status, never touches a balance, never processes a
   * stale refund, and writes no audit row — there is no
   * consequential write to audit, and a nightly audit row
   * repeating the same findings would bury the trail. A
   * discrepancy means some other path is broken; silently
   * healing the cached value would destroy the evidence and
   * could paper over money that really is missing. Findings
   * alert through the hook (error log today) and stay visible
   * live on `GET /admin/reports/payments` until a human fixes
   * the cause and corrects the rows — so the alert repeats
   * nightly while a finding stands, by design. Clean data is
   * silent: no hook call, `findings=0` in the finish log.
   *
   * Idempotent trivially: a second run writes nothing and
   * reports the same findings. Reads need no new grant —
   * `app_backend` already selects orders/payments/refunds/
   * wallets/wallet_transactions (0002 revokes writes, not
   * reads) — and no SECURITY DEFINER function is involved.
   */
  async reconcileMoney(nowMs: number): Promise<JobResult> {
    const findings = await this.db.withTx(
      null,
      (client) => runMoneyReconciliation(client, new Date(nowMs)),
      { isolation: 'repeatable read', readOnly: true },
    );
    if (findings.totalFindings > 0) this.moneyAlert.onMoneyReconciliationFindings(findings);
    return {
      rowsAffected: findings.totalFindings,
      detail:
        `findings=${findings.totalFindings} ` +
        `orderMismatches=${findings.orderPaymentStatusMismatches.count} ` +
        `walletMismatches=${findings.walletBalanceMismatches.count} ` +
        `staleRefunds=${findings.stalePendingRefunds.count}`,
    };
  }

  /**
   * Expires approved riders whose licence date has passed
   * (T6.03): `status = 'offline'` and `kyc_status = 'expired'`
   * in one statement (the schema note's order — offline first,
   * and in a single UPDATE `chk_online_requires_kyc` sees only
   * the final row), the licence document to `expired` beside it.
   * The boundary is the rider module's: expiry on or before
   * today (Asia/Kathmandu) is already unusable at onboarding and
   * approval, so the job flips on the same line. The date is
   * computed from the injected clock and bound as a parameter
   * (the batch-expiry pattern).
   *
   * Only `approved` riders flip: a `pending` rider is still in
   * the review queue (approval itself refuses a lapsed licence),
   * a `rejected` rider keeps their rejection reason, and an
   * already-`expired` rider matches nothing — which is also what
   * makes the job idempotent and twice-run safe. A `busy` rider
   * is forced offline too: an expired licence cannot legally
   * ride, and leaving them `busy` would also violate
   * `chk_online_requires_kyc` once KYC flips. Their order stays
   * assigned and they may keep pinging until it ends (the ping
   * gate's expired-with-delivery exception); they cannot go
   * online or take new work. Renewal is the rider PATCHing a new
   * licence date, which re-pends KYC for re-approval (§1.2).
   *
   * Audit: the DB trigger snapshots the KYC flip as
   * `riders.update`; each flip also audits
   * `rider.license_expired` (actor null) naming the cause and the
   * availability it forced — the `rider.kyc_reject` pairing. A
   * non-zero run logs at `warn`: a rider just lost the ability
   * to work, which operations may need to chase.
   */
  async expireRiderLicences(nowMs: number): Promise<JobResult> {
    const today = kathmanduDate(new Date(nowMs));
    const expired = await this.db.withTx(null, async (client) => {
      const result = await client.query<{
        id: string;
        user_id: string;
        old_status: string;
        license_expiry: string;
      }>(
        `WITH due AS (
           SELECT id, user_id, status AS old_status, license_expiry
             FROM riders
            WHERE kyc_status = 'approved' AND license_expiry <= $1::date
            FOR UPDATE
         ),
         flipped AS (
           UPDATE riders r
              SET status = 'offline', kyc_status = 'expired', updated_at = now()
             FROM due
            WHERE r.id = due.id
           RETURNING r.id
         )
         SELECT due.id, due.user_id, due.old_status,
                due.license_expiry::text AS license_expiry
           FROM due JOIN flipped ON flipped.id = due.id
          ORDER BY due.license_expiry, due.id`,
        [today],
      );
      for (const row of result.rows) {
        const doc = await client.query(
          `UPDATE rider_documents
              SET status = 'expired'
            WHERE rider_id = $1 AND doc_type = 'license'
              AND status <> 'expired'`,
          [row.id],
        );
        await this.audit.record(client, {
          actorUserId: null,
          action: AUDIT_ACTIONS.riderLicenseExpired,
          entityType: 'rider',
          entityId: row.id,
          oldData: { kycStatus: 'approved', status: row.old_status },
          data: {
            kycStatus: 'expired',
            status: 'offline',
            licenseExpiry: row.license_expiry,
            licenseDocumentExpired: (doc.rowCount ?? 0) > 0,
          },
        });
        // T7.06: forced offline is notified in the flipping
        // transaction, keyed by the licence date so a renewal
        // that later lapses again notifies again.
        await this.notifications.enqueue(client, {
          userId: row.user_id,
          templateKey: 'licenceExpired',
          dedupeKey: `rider.licence_expired:${row.id}:${row.license_expiry}`,
          data: { entityType: 'rider', entityId: row.id, riderId: row.id },
        });
      }
      return result.rows.length;
    });
    if (expired > 0) {
      this.logger.warn(
        `rider-licence-expiry expired ${expired} approved rider(s) whose ` +
          `licence date passed (on or before ${today}, Asia/Kathmandu): ` +
          'forced offline, KYC expired. Renewal re-pends for re-approval.',
      );
    }
    return { rowsAffected: expired, detail: `expired=${expired}` };
  }

  /**
   * Flips stale dispatch offers to `expired` and re-offers each
   * still-waiting order to the next riders (T6.04). The work is
   * `DispatchService.expireStaleOffers` — per order, null actor,
   * under the order row lock, auditing `assignment.expire` per
   * flip and `assignment.offer` per re-offer — so the job and
   * the reject path share one re-dispatch implementation. This
   * wrapper only shapes the finish-log result. Idempotent: a
   * rerun flips nothing the first run took.
   */
  async expireAssignments(nowMs: number): Promise<JobResult> {
    const { expired, reoffered, failed } = await this.dispatch.expireStaleOffers(nowMs);
    return {
      rowsAffected: expired,
      detail: `expired=${expired} reoffered=${reoffered} failed=${failed}`,
    };
  }

  /**
   * Alerts operations about orders sitting `ready_for_pickup`
   * past `stale_ready_order_alert_minutes` (seeded 15 by
   * migration 0016) with no accepted assignment, and attempts a
   * re-dispatch for each (T6.10).
   *
   * Stale means: still `ready_for_pickup`, no rider assigned,
   * no `accepted` assignment, and `ready_at` at or before
   * `now - threshold`. `ready_at` is stamped when the order
   * first becomes ready and is not restamped by a rider drop
   * (the transition trigger coalesces), so the age is how long
   * the customer and the food have been waiting in total — a
   * dropped order that has already waited past the threshold
   * alerts at once, which is correct: it is the same wait.
   *
   * The re-dispatch is `DispatchService.offerReadyOrder` with
   * `via: 'stale_ready_redispatch'`, so it inherits every push
   * guard: five open offers, fifteen total, nearest eligible
   * riders only, and a rider previously assigned this order in
   * any status is never re-asked. That makes the attempt a
   * rescue for exactly one case — a rider who came online (or
   * into radius, or pinged fresh) after the original rounds —
   * and a no-op for a spent order, which stays ready for the
   * admin assign and the pull listing. It cannot nag: a rerun
   * minutes later finds the open round full or the candidates
   * already asked, and offers nothing new.
   *
   * **The alert repeats every run while an order waits, and
   * writes no audit row.** That is the money-reconciliation
   * precedent: the finding stands until a human fixes it, so
   * the alert stands too, bounded by the five-minute cadence
   * rather than by dedupe state. An audit row per alert would
   * bury the trail in repeats of a non-event (nothing changed;
   * the re-offers, when any, audit themselves as
   * `assignment.offer`), and deduping through the audit table
   * would make the alert's memory a query over a trail meant
   * for writes. Clean data is silent: no hook call.
   *
   * Race safety is per order (the order-expiry pattern):
   * candidates are scanned unlocked, oldest ready first, at
   * most {@link STALE_READY_ORDER_BATCH_LIMIT}; each order is
   * then locked `FOR UPDATE` in its own null-actor transaction
   * and re-judged before the re-dispatch, so an accept, claim,
   * admin assign or cancel that locks first wins and this run
   * neither alerts on nor offers a decided order. One poisoned
   * order counts as `failed`, logs at `error` with its id, and
   * is retried next run instead of blocking the batch. The
   * threshold setting is read once per run and validated by
   * `parseStaleReadyOrderAlertMinutes` — malformed falls back
   * to the seeded 15.
   */
  async alertStaleReadyOrders(nowMs: number): Promise<JobResult> {
    const now = new Date(nowMs);
    const setting = await this.db.queryOne<{ value: unknown }>(
      `SELECT value FROM platform_settings WHERE key = 'stale_ready_order_alert_minutes'`,
    );
    const thresholdMinutes = parseStaleReadyOrderAlertMinutes(setting?.value);
    const cutoff = new Date(nowMs - thresholdMinutes * 60_000);
    const candidates = await this.db.query<{ id: string }>(
      `SELECT o.id
         FROM orders o
        WHERE o.status = 'ready_for_pickup'
          AND o.rider_id IS NULL
          AND o.ready_at IS NOT NULL
          AND o.ready_at <= $1
          AND NOT EXISTS (
            SELECT 1 FROM rider_assignments a
             WHERE a.order_id = o.id AND a.status = 'accepted'
          )
        ORDER BY o.ready_at, o.id
        LIMIT $2`,
      [cutoff, STALE_READY_ORDER_BATCH_LIMIT],
    );

    const stale: StaleReadyOrder[] = [];
    let reoffered = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        const judged = await this.db.withTx(
          null,
          async (client) => {
            const locked = await client.query<{
              id: string;
              order_number: string;
              store_id: string;
              status: string;
              rider_id: string | null;
              ready_at: Date | null;
              open_offers: number;
              total_offers: number;
              has_accepted: boolean;
            }>(
              `SELECT o.id, o.order_number::text AS order_number, o.store_id,
                      o.status, o.rider_id, o.ready_at,
                      (SELECT count(*)::int FROM rider_assignments a
                        WHERE a.order_id = o.id AND a.status = 'offered')
                        AS open_offers,
                      (SELECT count(*)::int FROM rider_assignments a
                        WHERE a.order_id = o.id) AS total_offers,
                      EXISTS (SELECT 1 FROM rider_assignments a
                               WHERE a.order_id = o.id AND a.status = 'accepted')
                        AS has_accepted
                 FROM orders o
                WHERE o.id = $1
                FOR UPDATE`,
              [candidate.id],
            );
            const order = locked.rows[0];
            // Decided between scan and lock (accepted, claimed,
            // admin-assigned, cancelled), or no longer stale:
            // not an error, and neither alerted nor offered.
            if (
              order === undefined ||
              order.status !== 'ready_for_pickup' ||
              order.rider_id !== null ||
              order.has_accepted ||
              order.ready_at === null ||
              order.ready_at > cutoff
            ) {
              return null;
            }
            const made = await this.dispatch.offerReadyOrder(client, order.id, {
              actorUserId: null,
              via: 'stale_ready_redispatch',
            });
            return {
              orderId: order.id,
              orderNumber: order.order_number,
              storeId: order.store_id,
              readyAt: order.ready_at.toISOString(),
              ageSeconds: Math.max(
                0,
                Math.floor((now.getTime() - order.ready_at.getTime()) / 1000),
              ),
              openOffers: order.open_offers,
              totalOffers: order.total_offers,
              reoffered: made,
            } satisfies StaleReadyOrder;
          },
          { retries: 2 },
        );
        if (judged !== null) {
          stale.push(judged);
          reoffered += judged.reoffered;
        }
      } catch (error) {
        failed += 1;
        this.logger.error(
          `stale-ready-order-alert could not judge order ${candidate.id}: ` +
            `${(error as Error).message}. It stays ready; the next run retries it.`,
        );
      }
    }
    if (stale.length > 0) {
      this.staleReadyAlert.onStaleReadyOrders({ thresholdMinutes, orders: stale });
    }
    return {
      rowsAffected: stale.length,
      detail:
        `stale=${stale.length} reoffered=${reoffered} failed=${failed} ` +
        `thresholdMinutes=${thresholdMinutes}`,
    };
  }

  /**
   * Forces `online` riders with no location update for over
   * {@link RIDER_LOCATION_STALE_MINUTES} minutes offline
   * (T6.10), cancelling their open offers in the same
   * transaction — the rider's own offline transition (T6.03),
   * taken by the system because the rider's app has gone
   * silent. Dispatch already stopped offering them work at
   * five silent minutes; this takes the row itself offline so
   * the online pool, the pull listing and the admin view stop
   * counting a rider nobody is behind. The rider goes back
   * online with a fresh pin whenever they return; nothing else
   * about their profile changes.
   *
   * **`busy` is never forced offline** — mid-delivery silence
   * is a tunnel or a dead battery, and the delivery, the
   * customer tracking trail and the rider's earnings must not
   * be disturbed by it. The belt beside the status check: an
   * `online` rider who nevertheless holds an active delivery
   * (an inconsistent row) is also left alone, the go-offline
   * judgement. A null `location_updated_at` counts as stale
   * (no update was ever recorded; going online requires a
   * pin, so the row was written around the API).
   *
   * Race safety is per rider (the order-expiry pattern):
   * candidates are scanned unlocked, longest-silent first, at
   * most {@link RIDER_LOCATION_STALENESS_BATCH_LIMIT}; each
   * rider is then locked `FOR UPDATE` in their own null-actor
   * transaction and re-judged — still `online`, still stale,
   * no active delivery — before the flip. A ping or an accept
   * that locks first wins: the ping refreshes the timestamp
   * the re-judgement reads, the accept busies the rider, and
   * either way this run leaves them alone. That is also the
   * idempotence: a second run matches nothing the first took
   * (they are `offline` now) and audits nothing. One poisoned
   * rider counts as `failed` and is retried next run.
   *
   * Audit: `rider.offline` reused with a null actor and
   * `reason: 'location_stale'` — the same transition the rider
   * takes themselves, told apart by actor and reason, the
   * `assignment.accept` `via` precedent; a separate
   * `rider.forced_offline` action would split one transition
   * across two spellings. Data carries the cancelled-offer
   * count and the silence age, never the location itself. A
   * non-zero run logs at `warn`.
   */
  async expireStaleRiderLocations(nowMs: number): Promise<JobResult> {
    const now = new Date(nowMs);
    const cutoff = new Date(nowMs - RIDER_LOCATION_STALE_MINUTES * 60_000);
    const candidates = await this.db.query<{ id: string }>(
      `SELECT id
         FROM riders
        WHERE status = 'online'
          AND (location_updated_at IS NULL OR location_updated_at < $1)
        ORDER BY location_updated_at NULLS FIRST, id
        LIMIT $2`,
      [cutoff, RIDER_LOCATION_STALENESS_BATCH_LIMIT],
    );

    let forcedOffline = 0;
    let cancelledOffers = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        const judged = await this.db.withTx(
          null,
          async (client) => {
            const locked = await client.query<{
              id: string;
              status: string;
              location_updated_at: Date | null;
              has_active_delivery: boolean;
            }>(
              `SELECT r.id, r.status, r.location_updated_at,
                      (EXISTS (SELECT 1 FROM orders o
                                WHERE o.rider_id = r.id
                                  AND o.status IN ('rider_assigned', 'picked_up'))
                       OR EXISTS (SELECT 1 FROM rider_assignments a
                                    JOIN orders o ON o.id = a.order_id
                                   WHERE a.rider_id = r.id AND a.status = 'accepted'
                                     AND o.status IN ('rider_assigned', 'picked_up')))
                        AS has_active_delivery
                 FROM riders r
                WHERE r.id = $1
                FOR UPDATE`,
              [candidate.id],
            );
            const rider = locked.rows[0];
            // Pinged, accepted, went offline or picked up work
            // between scan and lock: not an error, nothing is
            // flipped or audited. Busy (and the active-delivery
            // belt) is never forced.
            if (
              rider === undefined ||
              rider.status !== 'online' ||
              rider.has_active_delivery ||
              !isRiderLocationStale(rider.location_updated_at, now)
            ) {
              return null;
            }
            const cancelled = await client.query(
              `UPDATE rider_assignments
                  SET status = 'cancelled', responded_at = now()
                WHERE rider_id = $1 AND status = 'offered'`,
              [rider.id],
            );
            const cancelledCount = cancelled.rowCount ?? 0;
            const updated = await client.query(
              `UPDATE riders SET status = 'offline', updated_at = now()
                WHERE id = $1 AND status = 'online'`,
              [rider.id],
            );
            if ((updated.rowCount ?? 0) !== 1) return null;
            await this.audit.record(client, {
              actorUserId: null,
              action: AUDIT_ACTIONS.riderOffline,
              entityType: 'rider',
              entityId: rider.id,
              oldData: { status: 'online' },
              data: {
                status: 'offline',
                cancelledOffers: cancelledCount,
                reason: 'location_stale',
                staleThresholdMinutes: RIDER_LOCATION_STALE_MINUTES,
                locationAgeSeconds:
                  rider.location_updated_at === null
                    ? null
                    : Math.max(
                        0,
                        Math.floor((now.getTime() - rider.location_updated_at.getTime()) / 1000),
                      ),
              },
            });
            return cancelledCount;
          },
          { retries: 2 },
        );
        if (judged !== null) {
          forcedOffline += 1;
          cancelledOffers += judged;
        }
      } catch (error) {
        failed += 1;
        this.logger.error(
          `rider-location-staleness could not take rider ${candidate.id} offline: ` +
            `${(error as Error).message}. They stay online; the next run retries it.`,
        );
      }
    }
    if (forcedOffline > 0) {
      this.logger.warn(
        `rider-location-staleness forced ${forcedOffline} online rider(s) offline ` +
          `after over ${RIDER_LOCATION_STALE_MINUTES} minute(s) without a location ` +
          `update, cancelling ${cancelledOffers} open offer(s). Busy riders are ` +
          'never forced; a rider returns by going online with a fresh pin.',
      );
    }
    return {
      rowsAffected: forcedOffline,
      detail: `forcedOffline=${forcedOffline} cancelledOffers=${cancelledOffers} failed=${failed}`,
    };
  }

  /**
   * `SELECT count(*) FROM v_inventory_drift`; alert when non-zero.
   *
   * The view compares `inventory` against the `inventory_movements` ledger
   * that is supposed to explain it, so zero is the only healthy answer. The
   * count comes back as a string (`count(*)` is `bigint`, which `pg` returns
   * as text to avoid precision loss) and is cast to text in SQL so the shape
   * is explicit rather than driver-dependent. A read, so no transaction and
   * no actor.
   */
  /**
   * COD auto-offline (0027): online (never busy) riders whose held
   * COD is overdue — past the 9 PM Kathmandu deadline or over the
   * cap — are forced offline, open offers cancelled, audited as
   * `rider.offline` with `reason: 'cod_overdue'`. The database
   * judges overdue; the setting can switch the forcing off (the
   * claim/go-online refusals still apply). Idempotent: an offline
   * rider no longer matches.
   */
  async forceCodOverdueRidersOffline(nowMs: number): Promise<JobResult> {
    void nowMs;
    const enabled = await this.db.queryOne<{ enabled: boolean }>(
      `SELECT COALESCE((SELECT (value #>> '{}')::boolean FROM platform_settings
                         WHERE key = 'cod_overdue_auto_offline'), true) AS enabled`,
    );
    if (enabled?.enabled === false) {
      return { rowsAffected: 0, detail: 'disabled' };
    }
    const candidates = await this.db.query<{ id: string }>(
      `SELECT r.id FROM riders r
        WHERE r.status = 'online' AND rider_cod_overdue(r.id)
        ORDER BY r.id LIMIT 200`,
    );
    let forcedOffline = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        const done = await this.db.withTx(
          null,
          async (client) => {
            const locked = await client.query<{
              id: string;
              status: string;
              overdue: boolean;
              has_active_delivery: boolean;
            }>(
              `SELECT r.id, r.status, rider_cod_overdue(r.id) AS overdue,
                      EXISTS (SELECT 1 FROM orders o
                               WHERE o.rider_id = r.id
                                 AND o.status IN ('rider_assigned', 'picked_up'))
                        AS has_active_delivery
                 FROM riders r WHERE r.id = $1 FOR UPDATE`,
              [candidate.id],
            );
            const rider = locked.rows[0];
            if (
              rider === undefined ||
              rider.status !== 'online' ||
              !rider.overdue ||
              rider.has_active_delivery
            ) {
              return false;
            }
            const cancelled = await client.query(
              `UPDATE rider_assignments
                  SET status = 'cancelled', responded_at = now()
                WHERE rider_id = $1 AND status = 'offered'`,
              [rider.id],
            );
            await client.query(
              `UPDATE riders SET status = 'offline', updated_at = now()
                WHERE id = $1 AND status = 'online'`,
              [rider.id],
            );
            await this.audit.record(client, {
              actorUserId: null,
              action: AUDIT_ACTIONS.riderOffline,
              entityType: 'rider',
              entityId: rider.id,
              oldData: { status: 'online' },
              data: {
                status: 'offline',
                cancelledOffers: cancelled.rowCount ?? 0,
                reason: 'cod_overdue',
              },
            });
            return true;
          },
          { retries: 2 },
        );
        if (done) forcedOffline += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(
          `cod-overdue-offline could not take rider ${candidate.id} offline: ` +
            `${(error as Error).message}. They stay online; the next run retries it.`,
        );
      }
    }
    if (forcedOffline > 0) {
      this.logger.warn(
        `cod-overdue-offline forced ${forcedOffline} rider(s) offline for overdue ` +
          'COD. They return by depositing the cash and going online again.',
      );
    }
    return {
      rowsAffected: forcedOffline,
      detail: `forcedOffline=${forcedOffline} failed=${failed}`,
    };
  }

  /**
   * Package reservation expiry (0026): lapsed holds flip to
   * `expired` with a claim-audit row. Lazy expiry on the package
   * endpoints already guarantees correctness; this keeps the audit
   * trail complete without waiting for a read.
   */
  async expirePackageReservations(nowMs: number): Promise<JobResult> {
    const now = new Date(nowMs);
    const expired = await this.db.withTx(null, async (client) => {
      const { rows } = await client.query<{
        id: string;
        order_id: string;
        rider_id: string;
      }>(
        `UPDATE package_reservations SET status = 'expired'
          WHERE status = 'reserved' AND expires_at <= $1
          RETURNING id, order_id, rider_id`,
        [now],
      );
      for (const row of rows) {
        await client.query(
          `INSERT INTO package_claim_audit (order_id, rider_id, reservation_id, action)
           VALUES ($1, $2, $3, 'expired')`,
          [row.order_id, row.rider_id, row.id],
        );
      }
      return rows.length;
    });
    return { rowsAffected: expired, detail: `expired=${expired}` };
  }

  async checkInventoryDrift(): Promise<JobResult> {
    const row = await this.db.queryOne<{ count: string }>(
      'SELECT count(*)::text AS count FROM v_inventory_drift',
    );
    const drifted = Number(row?.count ?? '0');
    if (!Number.isInteger(drifted) || drifted < 0) {
      throw new Error(`v_inventory_drift returned an unreadable count: ${row?.count}`);
    }
    if (drifted > 0) this.driftAlert.onInventoryDrift(drifted);
    return { rowsAffected: drifted, detail: `drift=${drifted}` };
  }
}
