/**
 * SMS provider health counters: send attempts and provider
 * failures in 5-minute buckets in the shared cache, recorded by
 * `SmsService` around every provider call and read by alert
 * evaluation over the last hour.
 *
 * Why this exists: OTP sends fail silently by design
 * (anti-enumeration — the route answers the same whether the SMS
 * left or not), so a Sparrow outage is invisible to users and,
 * before these counters, visible only as `provider_error` log
 * lines nobody watches. Notification SMS failures land in the
 * notifications table, but OTP failures persist nowhere (the OTP
 * row is deleted so an undelivered code cannot be guessed).
 *
 * The cache (Redis in production) is the shared store on purpose:
 * OTP sends happen on API instances while alert evaluation runs on
 * the `RUN_JOBS=true` instance, which may be a different process.
 * Counts only — no phone numbers, bodies or provider messages.
 * A cache failure while recording is swallowed by the caller: the
 * readiness alert already covers a down Redis.
 */

/** Bucket width; twelve buckets make the judged hour. */
export const SMS_HEALTH_BUCKET_MS = 5 * 60_000;
export const SMS_HEALTH_BUCKETS = 12;
/** Counter TTL: outlives the judged hour for the oldest bucket. */
export const SMS_HEALTH_TTL_SECONDS = 70 * 60;

export type SmsHealthKind = 'attempts' | 'failures';

export function smsHealthKey(kind: SmsHealthKind, atMs: number): string {
  return `sms:health:${kind}:${Math.floor(atMs / SMS_HEALTH_BUCKET_MS)}`;
}

/** Keys for the last hour of buckets, oldest first, per kind. */
export function smsHealthKeys(kind: SmsHealthKind, nowMs: number): string[] {
  const current = Math.floor(nowMs / SMS_HEALTH_BUCKET_MS);
  return Array.from({ length: SMS_HEALTH_BUCKETS }, (_, i) =>
    smsHealthKey(kind, (current - (SMS_HEALTH_BUCKETS - 1 - i)) * SMS_HEALTH_BUCKET_MS),
  );
}

/** Sums counter values as read by `mget` (null/garbage counts as 0). */
export function sumSmsHealth(values: ReadonlyArray<string | null>): number {
  return values.reduce((sum, value) => {
    const parsed = value === null ? 0 : Number.parseInt(value, 10);
    return sum + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
  }, 0);
}
