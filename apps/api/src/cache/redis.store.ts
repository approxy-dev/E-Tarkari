import { Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { cacheKey, type CacheStore } from './cache-store.js';

/**
 * `INCR` followed by `EXPIRE`, in one round trip and without a race.
 *
 * The naive version is two commands, and between them the process can die or a
 * second caller can read the counter with no TTL — which creates a key that
 * never expires and a rate limit that never resets. A Lua script runs
 * atomically inside Redis, so the counter and its window are always created
 * together.
 *
 * `PEXPIRE` is only issued when the counter is new (`current == 1`). Refreshing
 * it on every increment would turn the fixed window into a sliding one, and a
 * client sending one request every 59 seconds would never be limited.
 */
const INCR_WITH_TTL = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

/** Anything at all: `ioredis` reports connection problems through the callback. */
interface RedisError {
  message?: string;
}

/**
 * Redis `CacheStore`. Chosen by the factory provider when `REDIS_URL` is set.
 *
 * Three decisions:
 *
 *   1. **Lazy connect.** Constructing the client must not open a socket during
 *      module init, because a slow DNS lookup would delay boot for every
 *      deployment even when nothing needs the cache yet.
 *   2. **`maxRetriesPerRequest: 2`.** The default (20) means a request waits
 *      through the client's entire reconnect schedule before failing — roughly
 *      20 × 500 ms — which is longer than the API's own statement timeout and
 *      turns a cache blip into a wave of timeouts. Two retries is enough to
 *      ride out a reconnect that has already happened.
 *   3. **The socket error handler never throws.** `ioredis` emits `error` from a
 *      background reconnect loop; an unhandled `error` event on an EventEmitter
 *      terminates the process. An unhandled rejection would do the same, so
 *      every path here catches.
 */
@Injectable()
export class RedisCacheStore implements CacheStore {
  private readonly logger = new Logger('RedisCache');
  private readonly client: Redis;
  private readonly prefix: string;
  private closed = false;
  /** Rate-limits the "redis is down" log so a long outage is one line a minute. */
  private lastErrorLogAt = 0;
  constructor(url: string, prefix: string) {
    this.prefix = prefix;
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      connectTimeout: 5_000,
      // Do not queue commands forever while disconnected: queueing is what
      // turns an unreachable cache into unbounded memory growth per request.
      enableOfflineQueue: false,
      // A prefix attached to every command would also be applied to the Lua
      // KEYS array in ways that differ between `eval` and `evalsha`; the
      // adapter prefixes explicitly instead, so there is one rule.
      keyPrefix: undefined,
    });

    this.client.on('error', (error: RedisError) => {
      this.logError(error);
    });
    this.client.on('ready', () => {
      this.logger.log('Connected to Redis');
    });
  }

  /** Connects eagerly once, so the first request does not pay for a handshake. */
  async init(): Promise<void> {
    if (this.client.status !== 'wait') return;
    try {
      await this.client.connect();
    } catch (error) {
      // Not fatal: Redis may come back, and `enableOfflineQueue: false` means
      // requests fail fast meanwhile instead of hanging.
      this.logError(error);
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(this.k(key));
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    // Not `async`, deliberately: `assertTtl` must throw synchronously, the
    // way `MemoryCacheStore` does. Inside an `async` method the same throw
    // becomes a rejected promise, and a caller that does not await (or a
    // contract test asserting a throw) never sees it (T11.01, first live run).
    assertTtl(ttlSeconds);
    // `EX` rather than `EXAT`: the TTL is relative to the server's clock, so a
    // skewed client clock cannot shorten or extend a window.
    return this.client.set(this.k(key), value, 'EX', ttlSeconds).then(() => undefined);
  }

  async del(key: string): Promise<void> {
    await this.client.del(this.k(key));
  }

  async mget(keys: string[]): Promise<(string | null)[]> {
    if (keys.length === 0) return [];
    return this.client.mget(keys.map((key) => this.k(key)));
  }

  incrWithTtl(key: string, ttlSeconds: number): Promise<number> {
    // Synchronous `assertTtl`, as in `set` above.
    assertTtl(ttlSeconds);
    return this.client.eval(
      INCR_WITH_TTL,
      1,
      this.k(key),
      String(ttlSeconds * 1000),
    ) as Promise<number>;
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      // A readiness probe must get a boolean, never an exception: the caller's
      // only decision is whether to send traffic here.
      return false;
    }
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(this.k(key));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      // `quit` waits for pending replies; `disconnect` would drop them and
      // produce errors in the log at exactly the moment an operator is reading it.
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  private k(key: string): string {
    return cacheKey(this.prefix, key);
  }

  /** One line a minute per client: an outage must not fill the disk with noise. */
  private logError(error: unknown): void {
    const now = Date.now();
    if (now - this.lastErrorLogAt < 60_000) return;
    this.lastErrorLogAt = now;
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Redis unavailable: ${message}`);
  }
}

function assertTtl(ttlSeconds: number): void {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error(`ttlSeconds must be a positive number, received ${String(ttlSeconds)}`);
  }
}
