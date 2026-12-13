/**
 * The cache port.
 *
 * Everything that needs short-lived shared state — rate limits, OTP cooldowns,
 * token deny-lists — talks to this interface, never to Redis. Two reasons:
 *
 *   1. **A local adapter must exist.** Redis is optional in development, and a
 *      test suite must not need a server. A bare `RedisService` would spread
 *      `if (redis) ...` branches through every feature.
 *   2. **The semantics are narrower than Redis.** Everything here has a TTL and
 *      nothing needs transactions or pub/sub, so the interface can stay small
 *      enough that both adapters can honour it exactly.
 *
 * The one operation that cannot be emulated trivially is `incrWithTtl`: it must
 * be atomic, because it is the basis of every rate limit. Each adapter
 * implements it with the strongest primitive it has.
 */
export interface CacheStore {
  /** Returns the stored string, or null when absent or expired. */
  get(key: string): Promise<string | null>;

  /** Stores a value. `ttlSeconds` is required: a key without a TTL is a leak. */
  set(key: string, value: string, ttlSeconds: number): Promise<void>;

  /** Removes a key. Removing a missing key is not an error. */
  del(key: string): Promise<void>;

  /** Reads several keys at once, in the same order. Missing keys return null. */
  mget(keys: string[]): Promise<(string | null)[]>;

  /**
   * Atomically increments a counter, setting the TTL on first use, and returns
   * the new value. This is the only correct way to implement a fixed-window
   * rate limit: read-then-write lets two concurrent requests both see `limit-1`.
   */
  incrWithTtl(key: string, ttlSeconds: number): Promise<number>;

  /** True when the backing store answers. Used by the readiness probe. */
  ping(): Promise<boolean>;

  /**
   * Seconds left before the key expires, or -2 when it does not exist. This is
   * not a convenience: a fixed-window rate limit can only answer `Retry-After`
   * honestly if it knows when the window ends, and guessing "the whole window"
   * makes a client wait longer than it must.
   */
  ttl(key: string): Promise<number>;

  /** Closes connections. Called on shutdown. */
  close(): Promise<void>;
}

/** Token that injects the active `CacheStore`. */
export const CACHE_STORE = Symbol('CACHE_STORE');

/**
 * Builds a namespaced key.
 *
 * Keys are built in one place so the two adapters cannot drift, and so an
 * environment sharing one Redis instance cannot collide with another. An empty
 * prefix is allowed and means "no namespacing", which is what a dedicated
 * instance wants.
 */
export function cacheKey(prefix: string, key: string): string {
  return prefix ? `${prefix}${key}` : key;
}
