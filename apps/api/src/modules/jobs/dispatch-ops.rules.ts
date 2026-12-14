/**
 * Pure dispatch-ops decisions (T6.10), recorded in
 * `docs/phase6-notes.md` §10: how long a ready order may wait
 * before operations is alerted, and how long an online rider may
 * stay silent before the system takes them offline. The jobs in
 * `maintenance-jobs.ts` bind these values into their SQL.
 */

/** The seeded default, and the fallback for a malformed setting. */
export const STALE_READY_ORDER_ALERT_DEFAULT_MINUTES = 15;
/**
 * Bounds for a tuned value. Below five minutes the alert fires
 * while normal dispatch rounds (30-second offers, topped up on
 * reject/expiry) are still legitimately working; above four
 * hours the food and the customer are long past rescuing, so a
 * larger value is a typo that would silence the alert, not a
 * policy. Outside the bounds the default applies rather than a
 * clamp — the order-expiry rule (T4.10), so a console typo
 * cannot quietly become a threshold nobody chose.
 */
export const STALE_READY_ORDER_ALERT_MIN_MINUTES = 5;
export const STALE_READY_ORDER_ALERT_MAX_MINUTES = 240;
/** Orders one stale-ready run re-judges; the five-minute cadence drains any backlog. */
export const STALE_READY_ORDER_BATCH_LIMIT = 100;

/**
 * How long an `online` rider may go without a location update
 * before the staleness job forces them offline (roadmap T6.10).
 * Deliberately a constant, not a platform setting: dispatch
 * already stops offering work at five silent minutes
 * (`DISPATCH_LOCATION_MAX_AGE_MINUTES`, T6.04), so ten is the
 * second, fixed line — the rider has had a full dispatch
 * freshness window to ping again, and an `online` row nobody is
 * behind only misleads the admin view and the pull listing.
 * `busy` riders are never judged by it: mid-delivery silence is
 * a tunnel or a dead battery, not an abandoned shift.
 */
export const RIDER_LOCATION_STALE_MINUTES = 10;
/** Riders one staleness run re-judges; the every-minute cadence drains any backlog. */
export const RIDER_LOCATION_STALENESS_BATCH_LIMIT = 100;

/**
 * The stored `stale_ready_order_alert_minutes` setting as
 * minutes. `platform_settings.value` is JSONB: the seed writes a
 * JSON number, a console may write a numeric string — both are
 * accepted when they name an integer inside the bounds.
 * Anything else (absent row, boolean, object, fraction, zero,
 * negative, out of bounds) is the default: a malformed value
 * must never alert on every fresh order (zero) or disable the
 * alert for a day (a huge number).
 */
export function parseStaleReadyOrderAlertMinutes(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isInteger(numeric) ||
    numeric < STALE_READY_ORDER_ALERT_MIN_MINUTES ||
    numeric > STALE_READY_ORDER_ALERT_MAX_MINUTES
  ) {
    return STALE_READY_ORDER_ALERT_DEFAULT_MINUTES;
  }
  return numeric;
}

/**
 * Whether an online rider's last location update is stale at
 * `now`: strictly older than the threshold, or never recorded
 * at all. A rider can only go online with a pin (T6.03), so a
 * null timestamp is a row written around the API — it has no
 * update to judge fresh, and treating it as fresh forever would
 * strand it online. Exactly at the threshold is not stale yet:
 * the rider has had ten minutes, not more than ten.
 */
export function isRiderLocationStale(locationUpdatedAt: Date | null, now: Date): boolean {
  if (locationUpdatedAt === null) return true;
  return now.getTime() - locationUpdatedAt.getTime() > RIDER_LOCATION_STALE_MINUTES * 60_000;
}
