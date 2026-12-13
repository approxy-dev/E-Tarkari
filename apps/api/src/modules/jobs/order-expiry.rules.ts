/**
 * Pure order-expiry decisions (T4.10): how the
 * `order_accept_timeout_minutes` platform setting is read, and when
 * a pending order's accept deadline falls. The job in
 * `maintenance-jobs.ts` binds these values into its SQL; the SQL
 * deadline expression mirrors {@link orderAcceptDeadline} exactly,
 * and the integration suite proves the two agree against real
 * PostgreSQL.
 */

/** The seeded default, and the fallback for a malformed setting. */
export const ORDER_ACCEPT_TIMEOUT_DEFAULT_MINUTES = 30;
/**
 * Bounds for a tuned value. Below five minutes a store cannot
 * plausibly react (and the every-minute job would be the timeout);
 * above a day the reservation is speculation, not a queue. A value
 * outside the bounds is treated as malformed — the default applies
 * — rather than clamped, so a console typo (`3000` for `30`) cannot
 * silently become a 24-hour timeout nobody chose. The same
 * fail-to-seeded-default rule the weight-tolerance read uses.
 */
export const ORDER_ACCEPT_TIMEOUT_MIN_MINUTES = 5;
export const ORDER_ACCEPT_TIMEOUT_MAX_MINUTES = 1440;
/**
 * How long a scheduled order may wait for acceptance at most. A
 * scheduled order's deadline is ideally `timeout` before its
 * scheduled time (the store decides before it must pack), but an
 * order scheduled a week out must not sit unconfirmed — stock
 * reserved, customer unsure — for a week: the store gets a day to
 * confirm it, then it expires like any other.
 */
export const SCHEDULED_ACCEPT_WAIT_CAP_MINUTES = 24 * 60;
/** Orders cancelled per job run; the every-minute cadence drains a backlog. */
export const ORDER_EXPIRY_BATCH_LIMIT = 100;

/**
 * The stored setting as minutes. `platform_settings.value` is
 * JSONB: the seed writes a JSON number, a console may write a
 * numeric string — both are accepted when they name an integer
 * inside the bounds. Anything else (absent row, boolean, object,
 * fraction, zero, negative, out of bounds) is the default: a
 * malformed value must never mass-cancel fresh orders (zero) or
 * disable expiry forever (a huge number).
 */
export function parseOrderAcceptTimeoutMinutes(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isInteger(numeric) ||
    numeric < ORDER_ACCEPT_TIMEOUT_MIN_MINUTES ||
    numeric > ORDER_ACCEPT_TIMEOUT_MAX_MINUTES
  ) {
    return ORDER_ACCEPT_TIMEOUT_DEFAULT_MINUTES;
  }
  return numeric;
}

/**
 * When a pending order stops waiting for the store:
 *
 *   - immediate order: `placedAt + timeout`;
 *   - scheduled order: the later of `placedAt + timeout` (the store
 *     always gets the full timeout from placement — a 30-minute
 *     timeout must not cancel an order scheduled 45 minutes out
 *     before the store could react) and the earlier of
 *     `scheduledFor - timeout` (decide before packing time) and
 *     `placedAt + 24h` (the confirmation cap above).
 *
 * Expiry is `now >= deadline`: at the deadline the store has had
 * its full window.
 */
export function orderAcceptDeadline(
  placedAt: Date,
  scheduledFor: Date | null,
  timeoutMinutes: number,
): Date {
  const placedMs = placedAt.getTime();
  const timeoutMs = timeoutMinutes * 60_000;
  if (scheduledFor === null) return new Date(placedMs + timeoutMs);
  const scheduledDeadlineMs = Math.min(
    scheduledFor.getTime() - timeoutMs,
    placedMs + SCHEDULED_ACCEPT_WAIT_CAP_MINUTES * 60_000,
  );
  return new Date(Math.max(placedMs + timeoutMs, scheduledDeadlineMs));
}
