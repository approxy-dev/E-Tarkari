import { describe, expect, it } from 'vitest';
import { MemoryCacheStore } from './memory.store.js';

/**
 * The memory adapter is what runs in development, in the whole test suite, and
 * on any deployment that has not been given a Redis URL yet. The spec requires
 * the limiter suite to pass on it, so it is tested directly rather than only
 * through the limiter.
 *
 * Time is injected so expiry can be tested without sleeping: a suite that waits
 * 60 real seconds for a window to close is a suite people disable.
 */

/** A clock a test can advance. */
function fakeClock(start = 1_700_000_000_000) {
  let now = start;
  return {
    now: () => now,
    advanceSeconds(seconds: number) {
      now += seconds * 1000;
    },
  };
}

describe('MemoryCacheStore', () => {
  it('stores and reads a value', async () => {
    const store = new MemoryCacheStore();
    await store.set('k', 'v', 60);
    expect(await store.get('k')).toBe('v');
    await store.close();
  });

  it('returns null for a missing key', async () => {
    const store = new MemoryCacheStore();
    expect(await store.get('absent')).toBeNull();
    await store.close();
  });

  it('expires a key after its ttl', async () => {
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.set('k', 'v', 10);

    clock.advanceSeconds(9);
    expect(await store.get('k')).toBe('v');

    clock.advanceSeconds(2);
    expect(await store.get('k')).toBeNull();
    await store.close();
  });

  it('deletes a key, and deleting a missing key is not an error', async () => {
    const store = new MemoryCacheStore();
    await store.set('k', 'v', 60);
    await store.del('k');
    expect(await store.get('k')).toBeNull();
    await expect(store.del('never-existed')).resolves.toBeUndefined();
    await store.close();
  });

  it('reads many keys in the order asked, with nulls for misses', async () => {
    const store = new MemoryCacheStore();
    await store.set('a', '1', 60);
    await store.set('c', '3', 60);
    expect(await store.mget(['a', 'b', 'c'])).toEqual(['1', null, '3']);
    await store.close();
  });

  it('returns an empty array for an empty mget', async () => {
    const store = new MemoryCacheStore();
    expect(await store.mget([])).toEqual([]);
    await store.close();
  });

  it('increments from 1 and keeps counting', async () => {
    const store = new MemoryCacheStore();
    expect(await store.incrWithTtl('n', 60)).toBe(1);
    expect(await store.incrWithTtl('n', 60)).toBe(2);
    expect(await store.incrWithTtl('n', 60)).toBe(3);
    await store.close();
  });

  it('does NOT extend the window on later increments', async () => {
    // This is the difference between a fixed window and a sliding one. If the
    // TTL were refreshed on every hit, a client sending one request every 9
    // seconds against a 10-second window would never be reset.
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.incrWithTtl('n', 10);
    clock.advanceSeconds(9);
    expect(await store.incrWithTtl('n', 10)).toBe(2);
    clock.advanceSeconds(2);
    // Past the window: the counter restarts from 1 with a fresh window.
    expect(await store.incrWithTtl('n', 10)).toBe(1);
    await store.close();
  });

  it('treats an increment after expiry as a new window', async () => {
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.incrWithTtl('n', 10);
    await store.incrWithTtl('n', 10);
    clock.advanceSeconds(11);
    expect(await store.incrWithTtl('n', 10)).toBe(1);
    await store.close();
  });

  it('is atomic under concurrent increments', async () => {
    // `incrWithTtl` has no `await` in its body, so 100 callers in a tick must
    // still see exactly 100 distinct values. A read-then-write would collide.
    const store = new MemoryCacheStore();
    const results = await Promise.all(
      Array.from({ length: 100 }, () => store.incrWithTtl('hot', 60)),
    );
    expect(new Set(results).size).toBe(100);
    expect(Math.max(...results)).toBe(100);
    await store.close();
  });

  it('reports the remaining ttl in whole seconds, rounded up', async () => {
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.set('k', 'v', 10);

    clock.advanceSeconds(3.5);
    // 6.5 seconds left: a client told "6" would retry before the window closed.
    expect(await store.ttl('k')).toBe(7);
    await store.close();
  });

  it('reports -2 for a key that does not exist', async () => {
    const store = new MemoryCacheStore();
    expect(await store.ttl('absent')).toBe(-2);
    await store.close();
  });

  it('refuses a ttl of zero or less', () => {
    // A key with no TTL is a leak: nothing would ever remove it. The check runs
    // before the promise is created, so it throws synchronously — fail fast at
    // the call site rather than a rejection nobody awaited.
    const store = new MemoryCacheStore();
    expect(() => store.set('k', 'v', 0)).toThrow(/positive/);
    expect(() => store.set('k', 'v', -1)).toThrow(/positive/);
    expect(() => store.incrWithTtl('k', 0)).toThrow(/positive/);
    expect(() => store.set('k', 'v', Number.NaN)).toThrow(/positive/);
    void store.close();
  });

  it('reports healthy', async () => {
    const store = new MemoryCacheStore();
    expect(await store.ping()).toBe(true);
    await store.close();
  });

  it('clears everything on close and is safe to close twice', async () => {
    const store = new MemoryCacheStore();
    await store.set('k', 'v', 60);
    await store.close();
    expect(await store.get('k')).toBeNull();
    await expect(store.close()).resolves.toBeUndefined();
  });

  it('does not keep the process alive', async () => {
    // The sweep interval is unref'd. If it were not, importing this class in a
    // test would hang the run, so the assertion is that the handle is unref'd.
    const store = new MemoryCacheStore();
    const handle = (store as unknown as { sweeper: { hasRef?: () => boolean } }).sweeper;
    expect(handle.hasRef?.()).toBe(false);
    await store.close();
  });

  it('drops a key on read as soon as it has expired, without waiting for a sweep', async () => {
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.set('k', 'v', 5);
    clock.advanceSeconds(6);
    expect(await store.get('k')).toBeNull();
    // Lazy deletion means the entry is gone, not merely ignored.
    expect(store.size).toBe(0);
    await store.close();
  });

  it('sweeps expired entries', async () => {
    const clock = fakeClock();
    const store = new MemoryCacheStore(clock.now);
    await store.set('a', '1', 5);
    await store.set('b', '2', 100);
    clock.advanceSeconds(10);

    // The interval was created in the constructor, before any test could install
    // fake timers, so the sweep is invoked directly rather than by advancing a
    // clock that handle was never registered with.
    (store as unknown as { sweep: () => void }).sweep();

    expect(store.size).toBe(1);
    expect(await store.get('b')).toBe('2');
    await store.close();
  });
});
