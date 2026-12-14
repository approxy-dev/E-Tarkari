import { Inject, Injectable } from '@nestjs/common';
import { CACHE_STORE, type CacheStore } from './cache-store.js';

/** The answer to one rate-limit check. */
export interface RateLimitResult {
  /** False when the caller has used its allowance for this window. */
  allowed: boolean;
  /** How many requests remain in the current window; never negative. */
  remaining: number;
  /** Seconds until the window ends. Drives `Retry-After`. */
  retryAfterSeconds: number;
  /** The configured ceiling, echoed so a client can render an honest message. */
  limit: number;
}

/** A named limit from the spec's table, resolved to concrete numbers. */
export interface RateLimitRule {
  limit: number;
  windowSeconds: number;
  /**
   * Credential-guessing limits fail closed: when the cache is
   * unreachable the request is refused (429) rather than allowed,
   * because unbounded TOTP/password guessing during a Redis outage
   * is worse than a brief login outage. Coarse limits stay fail-open.
   */
  failClosed?: boolean;
}

/**
 * Fixed-window rate limiting on top of `CacheStore`.
 *
 * "Fixed window" rather than "sliding log" is deliberate: a sliding log needs
 * one stored timestamp per request, so a 120-per-minute IP limit costs 120
 * entries per active IP and a determined caller can inflate that without bound.
 * One counter per key per window is O(1). The trade-off is the known burst at a
 * window boundary (up to 2× the limit across two adjacent windows), which for
 * abuse control is acceptable and is why the OTP limits also exist in the
 * database.
 *
 * The counter is incremented **before** the decision, not after. That means a
 * rejected request still consumes allowance, which is the behaviour you want:
 * a flood at the limit stays blocked instead of every request in the flood
 * being allowed to try and re-read the count.
 */
@Injectable()
export class RateLimiterService {
  constructor(@Inject(CACHE_STORE) private readonly cache: CacheStore) {}

  /**
   * Records one hit against `key` and reports the result.
   *
   * Failure to reach the cache is **not** an error for the caller: the request
   * is allowed. That is a deliberate fail-open. The alternative — failing closed
   * — turns a cache outage into a total outage, and rate limiting is a defence
   * against overload, not the authorisation decision itself. Endpoints whose
   * abuse matters more than availability (OTP) additionally enforce their limits
   * in the database, which is authoritative and cannot be bypassed this way.
   */
  async hit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    assertRule(rule);

    let count: number;
    try {
      count = await this.cache.incrWithTtl(`rl:${key}`, rule.windowSeconds);
    } catch {
      if (rule.failClosed) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: 60,
          limit: rule.limit,
        };
      }
      return {
        allowed: true,
        remaining: rule.limit,
        retryAfterSeconds: 0,
        limit: rule.limit,
      };
    }

    if (count <= rule.limit) {
      return {
        allowed: true,
        remaining: Math.max(0, rule.limit - count),
        retryAfterSeconds: 0,
        limit: rule.limit,
      };
    }

    // Over the limit: report the real remaining window so the client's retry is
    // not earlier than the reset and not later than it needs to be.
    let retryAfterSeconds = rule.windowSeconds;
    try {
      const ttl = await this.cache.ttl(`rl:${key}`);
      if (ttl > 0) retryAfterSeconds = ttl;
    } catch {
      // Keep the conservative full window if the cache cannot answer.
    }

    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      limit: rule.limit,
    };
  }

  /**
   * Checks without consuming. Used where a limit must be reported before an
   * action is taken, and by tests that inspect the state of a window.
   */
  async peek(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    const raw = await this.cache.get(`rl:${key}`);
    const used = raw === null ? 0 : Number(raw);
    const remaining = Math.max(0, rule.limit - used);
    return {
      allowed: remaining > 0,
      remaining,
      retryAfterSeconds: remaining > 0 ? 0 : Math.max(1, await this.cache.ttl(`rl:${key}`)),
      limit: rule.limit,
    };
  }

  /** Clears a window. Used by tests and by an admin unlock. */
  async reset(key: string): Promise<void> {
    await this.cache.del(`rl:${key}`);
  }
}

function assertRule(rule: RateLimitRule): void {
  if (!Number.isInteger(rule.limit) || rule.limit <= 0) {
    throw new Error(`rate limit must be a positive integer, received ${String(rule.limit)}`);
  }
  if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds <= 0) {
    throw new Error(
      `rate limit windowSeconds must be a positive integer, received ${String(rule.windowSeconds)}`,
    );
  }
}
