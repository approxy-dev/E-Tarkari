import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/config.module.js';
import { CACHE_STORE, type CacheStore } from '../cache/cache-store.js';

/**
 * The daily SMS budget.
 *
 * ## Why there is a cap at all
 *
 * SMS is the only part of this system that spends money per request, and the
 * request is public: anyone who can reach `POST /auth/otp` can make the API send
 * a message. The per-phone and per-IP caps limit one caller; this one limits the
 * total, so a distributed attempt or a bug that loops cannot run up an unbounded
 * bill overnight. It is the last line, not the first.
 *
 * ## Why the counter is not authoritative
 *
 * It lives in the `CacheStore` port, and the memory adapter's counter dies with
 * the process. That is deliberate and safe: the failure mode is a *lower*
 * budget after a restart, never a higher one, and the per-phone/per-IP limits
 * (which will be enforced in the database in T2.10) are the ones that must
 * survive. Putting this in the database would mean a write on every OTP request
 * to a table that only exists to be counted.
 *
 * ## The day boundary
 *
 * `Asia/Kathmandu`, not UTC. Nepal is UTC+05:45, so a UTC day boundary falls at
 * 05:45 local: an operator comparing the bill to this counter would see two
 * different days. The date is formatted from the configured timezone so the
 * window matches the one the provider bills on.
 */

/** Anchor for the counter key. */
export const SMS_BUDGET_KEY_PREFIX = 'sms:budget:';

/** The date `now` falls on in `timeZone`, as `YYYY-MM-DD`. */
export function budgetDate(now: Date, timeZone: string): string {
  // `en-CA` formats as YYYY-MM-DD, which sorts and compares as a string. Using
  // the locale's default format would give `12/13/2026` in some environments.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export interface BudgetDecision {
  /** False when the day's allowance is gone; the caller must not send. */
  allowed: boolean;
  /** The count including this attempt. */
  used: number;
  limit: number;
}

@Injectable()
export class SmsBudgetService {
  private readonly logger = new Logger('SmsBudget');
  /** Warned-once flags, so a full day of rejections logs one line per day. */
  private warnedFor = new Set<string>();

  constructor(
    @Inject(CACHE_STORE) private readonly cache: CacheStore,
    private readonly config: AppConfig,
  ) {}

  /**
   * Counts one message against today's budget.
   *
   * The increment happens **before** the decision, so a rejection still counts.
   * A caller that retried on every rejection would otherwise walk past the limit
   * one request at a time.
   *
   * A cache failure refuses the send (overnight fix 7): this is the
   * SMS-cost path, so it fails closed like the credential limiters.
   * The OTP request response stays uniform either way — the caller
   * cannot tell a budget suppression from a send — so failing closed
   * costs no enumeration signal, only the message itself during a
   * Redis outage (which /ready already reports as degraded).
   *
   * There is deliberately no `purpose` argument. The budget is global, and a
   * per-purpose split would let a caller spend twice by alternating purposes.
   * The purpose is still logged by `SmsService`, which is where it belongs.
   */
  async charge(now: Date = new Date()): Promise<BudgetDecision> {
    const limit = this.config.SMS_DAILY_BUDGET;
    const date = budgetDate(now, this.config.TZ);
    const key = `${SMS_BUDGET_KEY_PREFIX}${date}`;

    // The TTL is 26 hours, not 24: the counter must outlive its own day even if
    // the first message of the day arrives just before midnight, or a restart
    // would reset a day that has only partly elapsed.
    let used: number;
    try {
      used = await this.cache.incrWithTtl(key, 26 * 60 * 60);
    } catch {
      this.logger.error(
        'SMS budget counter unreachable; suppressing sends until the cache returns (fail-closed).',
      );
      return { allowed: false, used: limit, limit };
    }

    if (used > limit) {
      // Once per day per process. A log line per rejected message would fill
      // the log with the one thing an outage produces most.
      if (!this.warnedFor.has(date)) {
        this.warnedFor.add(date);
        this.logger.error(
          `SMS daily budget exhausted for ${date} (${limit} messages). ` +
            'Messages are being suppressed; OTP requests still return success so the ' +
            'failure is not visible to callers. Raise SMS_DAILY_BUDGET or investigate.',
        );
      }
      return { allowed: false, used: used - 1, limit };
    }

    // At 80 %, one line per day: enough warning to act before users are cut off.
    if (used === Math.ceil(limit * 0.8) && !this.warnedFor.has(`warn:${date}`)) {
      this.warnedFor.add(`warn:${date}`);
      this.logger.warn(
        `SMS budget for ${date} is at ${used} of ${limit} (80 %). ` +
          'Messages stop entirely when the limit is reached.',
      );
    }

    return { allowed: true, used, limit };
  }

  /** The count so far today, without charging one. For an operator query. */
  async used(now: Date = new Date()): Promise<number> {
    const date = budgetDate(now, this.config.TZ);
    const value = await this.cache.get(`${SMS_BUDGET_KEY_PREFIX}${date}`);
    return value === null ? 0 : Number(value) || 0;
  }
}
