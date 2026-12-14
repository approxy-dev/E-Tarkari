import { describe, expect, it } from 'vitest';
import { MemoryCacheStore } from './memory.store.js';
import { RateLimiterService } from './rate-limiter.service.js';

/**
 * The limiter runs on the memory adapter, which is what the spec requires: it
 * is the adapter that runs in development and in every CI job without Redis.
 * The behaviours tested here are the ones a rate limit is either right or
 * wrong about — the boundary, the retry hint, and what happens when the store
 * is unreachable.
 */

function fakeClock(start = 1_700_000_000_000) {
  let now = start;
  return {
    now: () => now,
    advanceSeconds(seconds: number) {
      now += seconds * 1000;
    },
  };
}

/** A limiter over a memory store with a controllable clock. */
async function setup() {
  const clock = fakeClock();
  const store = new MemoryCacheStore(clock.now);
  const limiter = new RateLimiterService(store);
  return { clock, store, limiter };
}

describe('RateLimiterService', () => {
  it('allows requests up to the limit and blocks the next one', async () => {
    const { limiter } = await setup();
    const rule = { limit: 3, windowSeconds: 60 };

    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(true);
    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(true);
    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(true);
    // The fourth is over, and this is the boundary that matters: an off-by-one
    // here either leaks one extra request or blocks a legitimate one.
    expect((await limiter.hit('ip:1.2.3.4', rule)).allowed).toBe(false);
  });

  it('reports the remaining allowance, counting down to zero', async () => {
    const { limiter } = await setup();
    const rule = { limit: 3, windowSeconds: 60 };
    expect((await limiter.hit('k', rule)).remaining).toBe(2);
    expect((await limiter.hit('k', rule)).remaining).toBe(1);
    expect((await limiter.hit('k', rule)).remaining).toBe(0);
    expect((await limiter.hit('k', rule)).remaining).toBe(0);
  });

  it('never reports a negative remaining', async () => {
    const { limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };
    await limiter.hit('k', rule);
    const blocked = await limiter.hit('k', rule);
    expect(blocked.remaining).toBe(0);
  });

  it('reports a retry hint that matches the real window', async () => {
    const { clock, limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };

    await limiter.hit('k', rule);
    clock.advanceSeconds(20);
    const blocked = await limiter.hit('k', rule);

    // 40 seconds remain, and telling the client "60" would make it wait longer
    // than necessary; telling it "1" would make it retry into a block.
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(40);
  });

  it('allows again after the window closes', async () => {
    const { clock, limiter } = await setup();
    const rule = { limit: 2, windowSeconds: 60 };

    await limiter.hit('k', rule);
    await limiter.hit('k', rule);
    expect((await limiter.hit('k', rule)).allowed).toBe(false);

    clock.advanceSeconds(61);
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
  });

  it('counts each key separately', async () => {
    const { limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };
    expect((await limiter.hit('ip:1.1.1.1', rule)).allowed).toBe(true);
    // A different caller must not be affected by the first one's usage.
    expect((await limiter.hit('ip:2.2.2.2', rule)).allowed).toBe(true);
    expect((await limiter.hit('ip:1.1.1.1', rule)).allowed).toBe(false);
  });

  it('keeps counting a rejected request, so a flood stays blocked', async () => {
    const { clock, store, limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };
    await limiter.hit('k', rule);

    for (let i = 0; i < 5; i += 1) await limiter.hit('k', rule);
    // Six hits total: the counter is at 6, not stuck at the limit. This matters
    // because the counter is also the evidence an operator reads later.
    expect(await store.get('rl:k')).toBe('6');

    // And the window still ends on time, not 6 × 60 seconds later.
    clock.advanceSeconds(61);
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
  });

  it('is atomic: concurrent hits cannot both pass a limit of 1', async () => {
    const { limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };

    const results = await Promise.all(Array.from({ length: 10 }, () => limiter.hit('k', rule)));
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
  });

  it('fails open when the cache is unreachable', async () => {
    // A cache outage must not become an API outage. Rate limiting is a defence
    // against overload, not the authorisation decision; the OTP limits are also
    // enforced in the database, which is authoritative.
    const broken = {
      get: async () => {
        throw new Error('down');
      },
      set: async () => {},
      del: async () => {},
      mget: async () => [],
      incrWithTtl: async () => {
        throw new Error('down');
      },
      ping: async () => false,
      ttl: async () => -2,
      close: async () => {},
    };
    const limiter = new RateLimiterService(broken);

    const result = await limiter.hit('k', { limit: 1, windowSeconds: 60 });
    expect(result.allowed).toBe(true);

    // Credential-guessing limits fail closed instead: unbounded TOTP
    // guessing during a cache outage is worse than a brief refusal.
    const closed = await limiter.hit('k', { limit: 5, windowSeconds: 300, failClosed: true });
    expect(closed.allowed).toBe(false);
    expect(closed.retryAfterSeconds).toBeGreaterThan(0);
    expect(result.remaining).toBe(1);
  });

  it('peeks without consuming', async () => {
    const { limiter } = await setup();
    const rule = { limit: 2, windowSeconds: 60 };
    await limiter.hit('k', rule);

    expect((await limiter.peek('k', rule)).remaining).toBe(1);
    // Peeking twice must not have spent the last slot.
    expect((await limiter.peek('k', rule)).remaining).toBe(1);
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
  });

  it('peeks a key that was never used as fully available', async () => {
    const { limiter } = await setup();
    const peeked = await limiter.peek('fresh', { limit: 5, windowSeconds: 60 });
    expect(peeked).toMatchObject({ allowed: true, remaining: 5, retryAfterSeconds: 0 });
  });

  it('resets a window', async () => {
    const { limiter } = await setup();
    const rule = { limit: 1, windowSeconds: 60 };
    await limiter.hit('k', rule);
    expect((await limiter.hit('k', rule)).allowed).toBe(false);

    await limiter.reset('k');
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
  });

  it('rejects a nonsensical rule instead of silently limiting to zero', async () => {
    const { limiter } = await setup();
    await expect(limiter.hit('k', { limit: 0, windowSeconds: 60 })).rejects.toThrow(/positive/);
    await expect(limiter.hit('k', { limit: 1, windowSeconds: 0 })).rejects.toThrow(/positive/);
    await expect(limiter.hit('k', { limit: 1.5, windowSeconds: 60 })).rejects.toThrow(/integer/);
  });

  it('namespaces its keys under rl:', async () => {
    // The cache-key convention in §7.2 is `rl:ip:{ip}`. A key without the
    // prefix would collide with token deny-lists and OTP counters.
    const { store, limiter } = await setup();
    await limiter.hit('ip:1.2.3.4', { limit: 1, windowSeconds: 60 });
    expect(await store.get('rl:ip:1.2.3.4')).toBe('1');
  });
});
