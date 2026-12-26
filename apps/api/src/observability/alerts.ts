import { Logger } from '@nestjs/common';
import { scrubString, scrubValue } from './scrub.js';

/**
 * Operational alerts (T11.07): the signals the system already
 * computes — inventory drift, refunds pending past 48 h, low
 * stock, stale ready orders, back-office queue depths, readiness,
 * job failures — judged against thresholds and routed somewhere a
 * human sees.
 *
 * Routing is a generic HTTPS webhook (`ALERT_WEBHOOK_URL`) with the
 * JSON shape documented on {@link AlertWebhookPayload}; the owner
 * points it at a Slack/Telegram/email bridge of their choice (see
 * `docs/runbooks/observability.md`). Without a webhook the alert is
 * an `error` log line — the pre-T11.07 behaviour, kept as the
 * fallback so alerting is never silently off, only less routed.
 *
 * Dedupe is a per-key cooldown in the dispatcher's memory. The
 * evaluation job runs on the single `RUN_JOBS=true` instance, so
 * in-memory state is the whole state; a restart re-fires a standing
 * alert once, which is the safe direction. A key that stops firing
 * after having fired sends one `resolved` event.
 */

/** The measured world at one evaluation instant. Counts only, no PII. */
export interface AlertSignals {
  /** Rows in `v_inventory_drift`. Healthy is exactly 0. */
  driftedProducts: number;
  /** Refunds `pending` past the stale threshold (48 h default). */
  stalePendingRefunds: number;
  /** Age of the oldest stale refund, seconds; null when none. */
  oldestStaleRefundAgeSeconds: number | null;
  /** Products at/under their low-stock threshold (threshold > 0). */
  lowStockProducts: number;
  /** Ready orders past the stale-ready threshold with no rider. */
  staleReadyOrders: number;
  /**
   * Back-office queue depths by name (`refundsPending`,
   * `returnsRequested`, `riderPayoutsRequested`,
   * `settlementsPending`, `notificationsPendingOld`,
   * `notificationsFailed`).
   */
  queueDepths: Record<string, number>;
  /** Dependency readiness, the `/ready` judgement. `redis: null` = not configured. */
  readiness: { database: boolean; redis: boolean | null };
  /** Jobs whose latest run failed and has not since succeeded. */
  jobFailures: Array<{ job: string; failedAt: string; message: string }>;
  /**
   * SMS provider attempts / provider failures in the last hour
   * (sms-health.ts). OTP failures are invisible to users by
   * anti-enumeration design, so this is the only outage signal.
   */
  smsAttempts1h: number;
  smsProviderFailures1h: number;
}

/** Thresholds an operator can tune by env; the rest are fixed rules. */
export interface AlertThresholds {
  /** Alert when low-stock products reach this count. */
  lowStockCount: number;
  /** Alert when any one queue depth reaches this count. */
  queueDepth: number;
  /** The stale-refund age the signal was measured against (for the message). */
  staleRefundHours: number;
}

export const DEFAULT_ALERT_THRESHOLDS: AlertThresholds = {
  lowStockCount: 10,
  queueDepth: 50,
  staleRefundHours: 48,
};

/**
 * SMS provider alert floor: at least this many provider failures in
 * the hour AND at least half of attempts failing. One bad number or
 * a brief blip stays below it; a Sparrow outage (every OTP failing)
 * crosses it within the first few logins.
 */
export const SMS_PROVIDER_FAILURE_ALERT_MIN = 5;
export const SMS_PROVIDER_FAILURE_ALERT_RATE = 0.5;

export type AlertSeverity = 'critical' | 'warning';

/** One firing alert. `key` is the dedupe/cooldown identity. */
export interface Alert {
  key: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
  value: number;
  threshold: number;
}

/**
 * Signals → firing alerts. Pure, so the threshold table is
 * unit-tested without a database. Severity: money/stock truth and
 * readiness are `critical` (wake someone); backlog growth is
 * `warning` (next working hour).
 */
export function evaluateSignals(signals: AlertSignals, thresholds: AlertThresholds): Alert[] {
  const alerts: Alert[] = [];

  if (signals.driftedProducts > 0) {
    alerts.push({
      key: 'inventory_drift',
      severity: 'critical',
      title: 'Inventory drift detected',
      detail:
        `${signals.driftedProducts} product(s) disagree with the inventory ledger ` +
        '(v_inventory_drift). Stock is written only through inventory_movements, so ' +
        'this means a bug or a manual edit — investigate before the next stock movement.',
      value: signals.driftedProducts,
      threshold: 1,
    });
  }

  if (signals.stalePendingRefunds > 0) {
    const ageHours =
      signals.oldestStaleRefundAgeSeconds === null
        ? null
        : Math.floor(signals.oldestStaleRefundAgeSeconds / 3600);
    alerts.push({
      key: 'refunds_pending_stale',
      severity: 'critical',
      title: 'Refunds pending past the processing expectation',
      detail:
        `${signals.stalePendingRefunds} refund(s) pending over ${thresholds.staleRefundHours}h` +
        (ageHours === null ? '' : ` (oldest ${ageHours}h)`) +
        '. Process or fail them in the admin refunds queue; ' +
        'GET /admin/reports/payments shows the same findings live.',
      value: signals.stalePendingRefunds,
      threshold: 1,
    });
  }

  if (signals.lowStockProducts >= thresholds.lowStockCount) {
    alerts.push({
      key: 'low_stock',
      severity: 'warning',
      title: 'Low-stock products piling up',
      detail:
        `${signals.lowStockProducts} product(s) at or under their low-stock threshold ` +
        `(alert at ${thresholds.lowStockCount}). Stores are notified per crossing; ` +
        'this count means restocking is not keeping up.',
      value: signals.lowStockProducts,
      threshold: thresholds.lowStockCount,
    });
  }

  if (signals.staleReadyOrders > 0) {
    alerts.push({
      key: 'stale_ready_orders',
      severity: 'critical',
      title: 'Ready orders waiting for a rider',
      detail:
        `${signals.staleReadyOrders} order(s) ready_for_pickup past the stale threshold ` +
        'with no accepted rider. Re-dispatch runs automatically; assign by hand ' +
        '(POST /admin/orders/:id/assign) or check rider coverage near the store.',
      value: signals.staleReadyOrders,
      threshold: 1,
    });
  }

  for (const [queue, depth] of Object.entries(signals.queueDepths)) {
    if (depth >= thresholds.queueDepth) {
      alerts.push({
        key: `queue_depth:${queue}`,
        severity: 'warning',
        title: `Queue depth high: ${queue}`,
        detail:
          `${queue} holds ${depth} item(s) (alert at ${thresholds.queueDepth}). ` +
          'GET /admin/queues shows every queue with its oldest wait.',
        value: depth,
        threshold: thresholds.queueDepth,
      });
    }
  }

  if (!signals.readiness.database) {
    alerts.push({
      key: 'readiness_database',
      severity: 'critical',
      title: 'Database not ready',
      detail:
        'The readiness check cannot reach PostgreSQL from the jobs instance. ' +
        'Traffic instances will be draining on /ready; check the database first.',
      value: 0,
      threshold: 1,
    });
  }
  if (signals.readiness.redis === false) {
    alerts.push({
      key: 'readiness_redis',
      severity: 'critical',
      title: 'Redis not ready',
      detail:
        'The readiness check cannot reach Redis. Credential rate limits ' +
        'fail closed (email login codes are refused), other rate limits ' +
        'and the token deny-list fail open (bounded); timer-mode jobs ' +
        'keep firing, BullMQ-mode schedulers stop — ' +
        'see docs/runbooks/redis-jobs.md.',
      value: 0,
      threshold: 1,
    });
  }

  if (
    signals.smsProviderFailures1h >= SMS_PROVIDER_FAILURE_ALERT_MIN &&
    signals.smsAttempts1h > 0 &&
    signals.smsProviderFailures1h / signals.smsAttempts1h >= SMS_PROVIDER_FAILURE_ALERT_RATE
  ) {
    alerts.push({
      key: 'sms_provider_failures',
      severity: 'critical',
      title: 'SMS provider failing (OTP delivery at risk)',
      detail:
        `${signals.smsProviderFailures1h} of ${signals.smsAttempts1h} SMS sends failed ` +
        'at the provider in the last hour. OTP failures are silent to users by ' +
        'anti-enumeration design, so logins may be failing invisibly — check the ' +
        'SMS provider account/status and the `provider_error` log lines.',
      value: signals.smsProviderFailures1h,
      threshold: SMS_PROVIDER_FAILURE_ALERT_MIN,
    });
  }

  for (const failure of signals.jobFailures) {
    alerts.push({
      key: `job_failure:${failure.job}`,
      severity: 'warning',
      title: `Maintenance job failing: ${failure.job}`,
      detail:
        `Last failure at ${failure.failedAt}: ${scrubString(failure.message)}. ` +
        'The job retries on its cadence; a standing failure means its work ' +
        '(cleanup, expiry, dispatch) is not happening.',
      value: 1,
      threshold: 1,
    });
  }

  return alerts;
}

/**
 * The webhook body, version 1 — our shape, defined here so a bridge
 * can be written against it without reading this code:
 *
 * ```json
 * {
 *   "version": 1,
 *   "source": "etarkari-api",
 *   "environment": "production",
 *   "sentAt": "2026-12-14T16:45:00.000Z",
 *   "event": "firing" | "resolved",
 *   "alert": { "key": "inventory_drift", "severity": "critical",
 *              "title": "…", "detail": "…", "value": 3, "threshold": 1 },
 *   "text": "[critical] Inventory drift detected — 3 product(s) …"
 * }
 * ```
 *
 * `text` is the one-line rendering a Slack/Telegram bridge can
 * forward verbatim. Counts and ids only — never names, phones,
 * amounts tied to a person, or credentials (scrubbed regardless).
 */
export interface AlertWebhookPayload {
  version: 1;
  source: 'etarkari-api';
  environment: string;
  sentAt: string;
  event: 'firing' | 'resolved';
  alert: Alert;
  text: string;
}

export type AlertDelivery = 'webhook' | 'log' | 'suppressed-cooldown' | 'webhook-failed-logged';

export interface AlertDispatchOutcome {
  key: string;
  event: 'firing' | 'resolved';
  delivery: AlertDelivery;
}

export interface AlertDispatcherOptions {
  webhookUrl?: string;
  /** Sent as `Authorization: Bearer …` when set. Never logged. */
  webhookToken?: string;
  environment: string;
  /** Per-key re-fire suppression window. */
  cooldownMs: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

interface FiredRecord {
  key: string;
  severity: AlertSeverity;
  title: string;
  firedAtMs: number;
  delivery: AlertDelivery;
}

/**
 * Routes firing/resolved alerts to the webhook (or the log),
 * suppressing re-fires inside the cooldown. Delivery failure never
 * throws and never marks the key fired, so the next evaluation
 * retries — a broken bridge is itself visible in the log each cycle.
 */
export class AlertDispatcher {
  private readonly logger = new Logger('Alerts');
  private readonly lastFired = new Map<string, FiredRecord>();
  private readonly active = new Map<string, Alert>();
  /** Keys a human was actually told about (for resolved announcements). */
  private readonly announced = new Set<string>();

  constructor(private readonly options: AlertDispatcherOptions) {}

  get webhookConfigured(): boolean {
    return Boolean(this.options.webhookUrl);
  }

  /** Dispatches the current firing set; resolves keys that cleared. */
  async dispatch(current: readonly Alert[]): Promise<AlertDispatchOutcome[]> {
    const now = (this.options.now ?? Date.now)();
    const outcomes: AlertDispatchOutcome[] = [];
    const currentKeys = new Set(current.map((alert) => alert.key));

    for (const alert of current) {
      this.active.set(alert.key, alert);
      const last = this.lastFired.get(alert.key);
      // Cooldown covers both the standing alert (re-evaluated every
      // few minutes) and a flapping one (cleared, then back).
      if (last && now - last.firedAtMs < this.options.cooldownMs) {
        outcomes.push({ key: alert.key, event: 'firing', delivery: 'suppressed-cooldown' });
        continue;
      }
      const delivery = await this.deliver('firing', alert, now);
      if (delivery === 'webhook' || delivery === 'log') {
        this.announced.add(alert.key);
        this.lastFired.set(alert.key, {
          key: alert.key,
          severity: alert.severity,
          title: alert.title,
          firedAtMs: now,
          delivery,
        });
      }
      outcomes.push({ key: alert.key, event: 'firing', delivery });
    }

    for (const [key, alert] of [...this.active.entries()]) {
      if (currentKeys.has(key)) continue;
      this.active.delete(key);
      // Only announce a resolution a human was told about. The
      // last-fired record stays: it is the refire cooldown.
      if (!this.announced.has(key)) continue;
      this.announced.delete(key);
      const delivery = await this.deliver('resolved', alert, now);
      outcomes.push({ key, event: 'resolved', delivery });
    }

    return outcomes;
  }

  private async deliver(
    event: 'firing' | 'resolved',
    alert: Alert,
    nowMs: number,
  ): Promise<AlertDelivery> {
    const safeAlert: Alert = {
      ...alert,
      title: scrubString(alert.title),
      detail: scrubString(alert.detail),
    };
    const text =
      event === 'firing'
        ? `[${safeAlert.severity}] ${safeAlert.title} — ${safeAlert.detail}`
        : `[resolved] ${safeAlert.title} — the condition has cleared.`;

    if (!this.options.webhookUrl) {
      // Log fallback: the alert still reaches a human reading logs,
      // and the runbook says plainly that this is the unrouted mode.
      if (event === 'firing') this.logger.error(`ALERT ${text}`);
      else this.logger.log(`ALERT ${text}`);
      return 'log';
    }

    const payload: AlertWebhookPayload = {
      version: 1,
      source: 'etarkari-api',
      environment: this.options.environment,
      sentAt: new Date(nowMs).toISOString(),
      event,
      alert: safeAlert,
      text,
    };
    const fetchFn = this.options.fetchFn ?? fetch;
    try {
      const response = await fetchFn(this.options.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-etarkari-alert-key': safeAlert.key,
          ...(this.options.webhookToken
            ? { authorization: `Bearer ${this.options.webhookToken}` }
            : {}),
        },
        body: JSON.stringify(scrubValue(payload)),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5_000),
        redirect: 'manual',
      });
      await response.text().catch(() => '');
      if (response.status >= 200 && response.status < 300) return 'webhook';
      this.logger.error(
        `ALERT webhook refused ${safeAlert.key} (HTTP ${response.status}); ` +
          `falling back to this log line. ${text}`,
      );
      return 'webhook-failed-logged';
    } catch {
      // No URL or transport detail: the webhook URL can itself be a
      // capability (Slack/Telegram bridge URLs embed a token).
      this.logger.error(
        `ALERT webhook unreachable for ${safeAlert.key}; falling back to this log line. ${text}`,
      );
      return 'webhook-failed-logged';
    }
  }

  /** Admin-visible state: config booleans and fire history, never URLs/tokens. */
  snapshot(): {
    webhookConfigured: boolean;
    cooldownMinutes: number;
    active: Array<{ key: string; severity: AlertSeverity; title: string }>;
    lastFired: Array<{
      key: string;
      severity: AlertSeverity;
      title: string;
      firedAt: string;
      delivery: AlertDelivery;
    }>;
  } {
    return {
      webhookConfigured: this.webhookConfigured,
      cooldownMinutes: Math.round(this.options.cooldownMs / 60_000),
      active: [...this.active.values()].map((alert) => ({
        key: alert.key,
        severity: alert.severity,
        title: alert.title,
      })),
      lastFired: [...this.lastFired.values()]
        .sort((a, b) => b.firedAtMs - a.firedAtMs)
        .map((record) => ({
          key: record.key,
          severity: record.severity,
          title: record.title,
          firedAt: new Date(record.firedAtMs).toISOString(),
          delivery: record.delivery,
        })),
    };
  }
}
