import { SetMetadata } from '@nestjs/common';

/** What the limit is counted against. */
export type RateLimitKeyKind = 'ip' | 'user' | 'phone' | 'identifier';

export interface RateLimitOptions {
  /**
   * `ip`         — the client address (behind the configured proxies).
   * `user`       — the authenticated user id. The global guard chain runs
   *                `JwtAuthGuard` before `RateLimitGuard` (T2.14), so the
   *                verified caller is attached by the time this keys on it;
   *                on a public route there is no user and the limit cannot
   *                key, so do not declare one there.
   * `phone`      — a phone number from the request body, for pre-authentication
   *                endpoints such as OTP request.
   * `identifier` — a login identifier (phone or email) from the body. Hashed
   *                before use, so a database of rate-limit keys does not become
   *                a list of who tried to log in.
   */
  key: RateLimitKeyKind;
  /** Requests allowed per window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
}

export const RATE_LIMIT_METADATA = 'etarkari:rate-limit';
export const SKIP_RATE_LIMIT_METADATA = 'etarkari:skip-rate-limit';

/**
 * Attaches a route-specific limit. The global coarse limit still applies, so a
 * route is bounded by both: the wider one stops a flood across the whole API,
 * the narrower one stops abuse of this endpoint.
 *
 * Numbers belong in `cache/rate-limit.rules.ts` so the whole policy is readable
 * in one place, rather than as a literal on each controller method.
 */
export const RateLimit = (options: RateLimitOptions): MethodDecorator =>
  SetMetadata(RATE_LIMIT_METADATA, options);

/**
 * Exempts a route from all rate limiting.
 *
 * Only for endpoints an orchestrator calls on a fixed schedule. A readiness
 * probe that returns 429 is read as "not ready", so rate limiting it would take
 * every instance out of the pool at once — a self-inflicted outage.
 */
export const SkipRateLimit = (): MethodDecorator & ClassDecorator =>
  SetMetadata(SKIP_RATE_LIMIT_METADATA, true);
