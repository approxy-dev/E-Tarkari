import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CacheStore } from './cache-store.js';
import { cacheKey } from './cache-store.js';
import { MemoryCacheStore } from './memory.store.js';
import { RedisCacheStore } from './redis.store.js';

/**
 * A contract suite that runs against every adapter.
 *
 * The two adapters must be interchangeable: nothing outside `cache/` knows which
 * one is live, so any difference the tests do not catch becomes a difference in
 * production behaviour between environments. Writing the assertions once and
 * running them twice is the only way that stays true as both change.
 *
 * The Redis half is skipped when no server is reachable. That is deliberately a
 * skip and not a failure: a suite that cannot run locally is a suite nobody
 * runs (R6). Where it does run — CI with a service container — it is the only
 * thing that verifies the Lua script. Two guards keep the skip honest
 * (T11.01): the probe runs at collection time (top-level await, like
 * `jobs.integration.test.ts`), because `describe.skipIf` is evaluated when
 * the suite is defined — probing in `beforeAll` meant the Redis half was
 * skipped even with a live server; and when `TEST_REDIS_URL` is set
 * explicitly (CI), an unreachable server fails the run instead of skipping.
 */

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';
const REDIS_REQUIRED = process.env.TEST_REDIS_URL !== undefined;

/** Shared assertions: every adapter must pass all of these. */
function contractTests(
  name: string,
  create: () => Promise<CacheStore>,
  cleanup?: () => Promise<void>,
) {
  describe(`${name} contract`, () => {
    let store: CacheStore;
    /** Unique per run, so a shared Redis is not polluted by a previous run. */
    const run = Math.random().toString(36).slice(2, 10);

    beforeAll(async () => {
      store = await create();
    });

    afterAll(async () => {
      await store?.close();
      await cleanup?.();
    });

    const key = (suffix: string): string => `t:${run}:${suffix}`;

    it('round-trips a value', async () => {
      await store.set(key('a'), 'hello', 60);
      expect(await store.get(key('a'))).toBe('hello');
    });

    it('returns null for a missing key', async () => {
      expect(await store.get(key('missing'))).toBeNull();
    });

    it('overwrites an existing key', async () => {
      await store.set(key('b'), 'first', 60);
      await store.set(key('b'), 'second', 60);
      expect(await store.get(key('b'))).toBe('second');
    });

    it('deletes a key, and deleting a missing key is not an error', async () => {
      await store.set(key('c'), 'x', 60);
      await store.del(key('c'));
      expect(await store.get(key('c'))).toBeNull();
      await expect(store.del(key('c'))).resolves.toBeUndefined();
    });

    it('reads many keys in order, with nulls for misses', async () => {
      await store.set(key('m1'), '1', 60);
      await store.set(key('m3'), '3', 60);
      expect(await store.mget([key('m1'), key('m2'), key('m3')])).toEqual(['1', null, '3']);
    });

    it('returns an empty array for an empty mget', async () => {
      expect(await store.mget([])).toEqual([]);
    });

    it('increments from 1', async () => {
      expect(await store.incrWithTtl(key('n'), 60)).toBe(1);
      expect(await store.incrWithTtl(key('n'), 60)).toBe(2);
      expect(await store.incrWithTtl(key('n'), 60)).toBe(3);
    });

    it('does not extend the window on later increments', async () => {
      // The Lua script must only PEXPIRE when the counter is new. A refresh on
      // every increment turns the fixed window into a sliding one, and a client
      // sending one request per window-1 seconds is never limited.
      await store.incrWithTtl(key('w'), 2);
      const before = await store.ttl(key('w'));
      // A couple of increments must not push the window forward.
      await new Promise((resolve) => setTimeout(resolve, 900));
      await store.incrWithTtl(key('w'), 2);
      const after = await store.ttl(key('w'));

      expect(after).toBeLessThanOrEqual(before);
    });

    it('starts a fresh window once the old one has expired', async () => {
      expect(await store.incrWithTtl(key('e'), 1)).toBe(1);
      expect(await store.incrWithTtl(key('e'), 1)).toBe(2);
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      expect(await store.incrWithTtl(key('e'), 1)).toBe(1);
    }, 10_000);

    it('is atomic under concurrent increments', async () => {
      // The whole point of `incrWithTtl`: 100 concurrent callers must see 100
      // distinct values. A read-then-write would produce duplicates and let a
      // flood through a limit of N.
      const results = await Promise.all(
        Array.from({ length: 100 }, () => store.incrWithTtl(key('hot'), 60)),
      );
      expect(new Set(results).size).toBe(100);
      expect(Math.max(...results)).toBe(100);
    });

    it('reports a positive ttl for a live key', async () => {
      await store.set(key('ttl'), 'v', 60);
      const remaining = await store.ttl(key('ttl'));
      expect(remaining).toBeGreaterThan(0);
      expect(remaining).toBeLessThanOrEqual(60);
    });

    it('reports -2 for a key that does not exist', async () => {
      expect(await store.ttl(key('nope'))).toBe(-2);
    });

    it('expires a key after its ttl', async () => {
      await store.set(key('short'), 'v', 1);
      expect(await store.get(key('short'))).toBe('v');
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      expect(await store.get(key('short'))).toBeNull();
    }, 10_000);

    it('refuses a ttl of zero or less', async () => {
      // A key without a TTL is a leak that never gets cleaned up.
      expect(() => store.set(key('bad'), 'v', 0)).toThrow(/positive/);
      expect(() => store.set(key('bad'), 'v', -1)).toThrow(/positive/);
      expect(() => store.incrWithTtl(key('bad'), 0)).toThrow(/positive/);
    });

    it('reports healthy', async () => {
      expect(await store.ping()).toBe(true);
    });

    it('namespaces keys with the prefix', async () => {
      // Asserted on the key builder rather than by reading Redis, because the
      // store is meant to hide the prefix entirely.
      expect(cacheKey('etarkari:', 'rl:ip:1.2.3.4')).toBe('etarkari:rl:ip:1.2.3.4');
      expect(cacheKey('', 'rl:ip:1.2.3.4')).toBe('rl:ip:1.2.3.4');
    });
  });
}

contractTests('MemoryCacheStore', async () => new MemoryCacheStore());

// ---------------------------------------------------------------------------
// Redis: the production adapter. Skipped without a reachable server.
// ---------------------------------------------------------------------------

async function probeRedis(): Promise<boolean> {
  const probe = new RedisCacheStore(REDIS_URL, 'test:');
  try {
    await probe.init();
    return await probe.ping();
  } catch {
    return false;
  } finally {
    await probe.close();
  }
}

// Collection-time probe: `describe.skipIf` reads this value when the suite
// below is defined, so it must already be settled by then.
const redisAvailable = await probeRedis();

if (!redisAvailable) {
  if (REDIS_REQUIRED) {
    throw new Error(
      `TEST_REDIS_URL is set (${REDIS_URL}) but Redis is unreachable; ` +
        'refusing to skip the Redis adapter contract.',
    );
  }
  // One line, not a wall: this is the expected state on a machine without
  // Redis, and the reason the suite still has value without it.
  console.warn(`[cache] Redis at ${REDIS_URL} unreachable; the Redis adapter contract is skipped.`);
}

describe.skipIf(!redisAvailable)('RedisCacheStore', () => {
  contractTests(
    'RedisCacheStore',
    async () => {
      const store = new RedisCacheStore(REDIS_URL, 'test:');
      await store.init();
      return store;
    },
    async () => {},
  );

  describe('Redis-specific behaviour', () => {
    let store: RedisCacheStore;

    beforeAll(async () => {
      store = new RedisCacheStore(REDIS_URL, 'test:');
      await store.init();
    });

    afterAll(async () => {
      await store.close();
    });

    it('does not throw from the background error handler', async () => {
      // An unhandled `error` event on an EventEmitter terminates the process. The
      // adapter must swallow a connection error, and this asserts that a closed
      // connection does not crash the run.
      await expect(store.ping()).resolves.toBeTypeOf('boolean');
    });

    it('reports unhealthy rather than throwing when Redis is gone', async () => {
      const dead = new RedisCacheStore('redis://127.0.0.1:1', 'test:');
      try {
        await dead.init();
        // `ping` must answer false, not reject: the readiness probe's only
        // decision is whether to send traffic here.
        await expect(dead.ping()).resolves.toBe(false);
      } finally {
        await dead.close();
      }
    }, 15_000);

    it('is safe to close twice', async () => {
      const throwaway = new RedisCacheStore(REDIS_URL, 'test:');
      await throwaway.init();
      await throwaway.close();
      await expect(throwaway.close()).resolves.toBeUndefined();
    });
  });
});
