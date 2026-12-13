import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { CacheStore } from './cache-store.js';

/** Optional clock override, for tests that need to advance time. */
export const CACHE_CLOCK = Symbol('CACHE_CLOCK');

/** One stored entry. `expiresAt` is an epoch millisecond timestamp. */
interface Entry {
  value: string;
  expiresAt: number;
}

/**
 * In-process `CacheStore`, used when `REDIS_URL` is unset.
 *
 * It is **per-process**, which is the whole reason the config module refuses to
 * boot production without Redis: two instances would keep two independent
 * counters, so a 10-per-day OTP cap would become 10 per instance per day and a
 * token deny-list entry would only take effect on the instance that wrote it.
 *
 * Two implementation decisions are worth knowing:
 *
 *   1. **No timer per key.** The obvious implementation starts a `setTimeout`
 *      per `set()`, which at a few thousand rate-limit keys means a few thousand
 *      live timers competing with request handling. Expiry is checked lazily on
 *      read instead, and a single unref'd sweep bounds memory for keys that are
 *      written and never read again. The sweep does not keep the process alive.
 *   2. **`incrWithTtl` has no `await` in its body.** JavaScript runs it to
 *      completion, so a read-modify-write that never yields cannot interleave
 *      with another request. That is what makes it atomic here; introducing an
 *      `await` inside would silently reintroduce the race the interface exists
 *      to prevent.
 */
@Injectable()
export class MemoryCacheStore implements CacheStore {
  private readonly logger = new Logger('MemoryCache');
  private readonly entries = new Map<string, Entry>();
  private readonly sweeper: NodeJS.Timeout;
  private readonly now: () => number;
  private closed = false;

  constructor(@Optional() @Inject(CACHE_CLOCK) now?: () => number) {
    // The clock is injectable so tests can advance time without sleeping. A
    // default parameter would still be a constructor argument, which Nest tries
    // to resolve, so it is `@Optional` and falls back here.
    this.now = now ?? Date.now;
    // Once a minute is enough to bound memory: an expired entry that is never
    // read again is only wasted bytes, not wrong behaviour, because every read
    // checks expiry itself.
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    // Do not hold the event loop open. Without this a test process and a
    // `--watch` run never exit.
    this.sweeper.unref?.();
  }

  get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve(null);
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    assertTtl(ttlSeconds);
    this.entries.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
    return Promise.resolve();
  }

  del(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  mget(keys: string[]): Promise<(string | null)[]> {
    // Reuses `get` so the expiry rule cannot drift between the two paths.
    return Promise.all(keys.map((key) => this.get(key)));
  }

  incrWithTtl(key: string, ttlSeconds: number): Promise<number> {
    assertTtl(ttlSeconds);
    const now = this.now();
    const existing = this.entries.get(key);

    if (!existing || existing.expiresAt <= now) {
      // First hit in this window: create the counter and its window together,
      // which is the equivalent of `INCR` followed by `EXPIRE` only when the
      // counter is new.
      this.entries.set(key, { value: '1', expiresAt: now + ttlSeconds * 1000 });
      return Promise.resolve(1);
    }

    const next = Number(existing.value === '' ? 0 : existing.value) + 1;
    // The window is NOT extended on later hits: a sliding window would never
    // reset under sustained traffic, and a fixed window is what the limits in
    // the spec are written against.
    existing.value = String(next);
    return Promise.resolve(next);
  }

  ping(): Promise<boolean> {
    return Promise.resolve(true);
  }

  ttl(key: string): Promise<number> {
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve(-2);
    const remainingMs = entry.expiresAt - this.now();
    if (remainingMs <= 0) {
      this.entries.delete(key);
      return Promise.resolve(-2);
    }
    // Rounded up: reporting 0 seconds would tell a client to retry immediately
    // while the key still exists.
    return Promise.resolve(Math.ceil(remainingMs / 1000));
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    clearInterval(this.sweeper);
    this.entries.clear();
    this.logger.log('Memory cache closed');
    return Promise.resolve();
  }

  /** Test/diagnostic visibility. Not part of the port. */
  get size(): number {
    return this.entries.size;
  }

  private sweep(): void {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    if (removed > 0 && this.entries.size > 10_000) {
      // Only worth a log when it is large enough to mean something went wrong,
      // such as a key that is written with no useful TTL.
      this.logger.warn(`Swept ${removed} expired keys; ${this.entries.size} remain`);
    }
  }
}

/** A TTL of zero or less would create a key that never expires. */
function assertTtl(ttlSeconds: number): void {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error(`ttlSeconds must be a positive number, received ${String(ttlSeconds)}`);
  }
}
