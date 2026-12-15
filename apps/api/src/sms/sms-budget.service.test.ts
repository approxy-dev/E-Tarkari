import { describe, expect, it } from 'vitest';
import { MemoryCacheStore } from '../cache/memory.store.js';
import type { AppConfig } from '../config/config.module.js';
import { SMS_BUDGET_KEY_PREFIX, SmsBudgetService, budgetDate } from './sms-budget.service.js';

/**
 * A config stub with only the keys the budget reads.
 *
 * `SmsBudgetService` takes `AppConfig` for two values, so the double is a cast
 * rather than a full `AppConfig`: constructing the real one would need a whole
 * validated environment, and the budget has no opinion on any other key.
 */
function configStub(overrides: { budget?: number; tz?: string } = {}): AppConfig {
  return {
    SMS_DAILY_BUDGET: overrides.budget ?? 5,
    TZ: overrides.tz ?? 'Asia/Kathmandu',
  } as AppConfig;
}

/** A cache whose clock the test controls, so a day boundary is a step, not a sleep. */
function clockedCache(start: Date) {
  let now = start.getTime();
  const cache = new MemoryCacheStore(() => now);
  return {
    cache,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('budgetDate', () => {
  it('formats an ISO date in the given zone', () => {
    expect(budgetDate(new Date('2026-12-13T10:00:00Z'), 'Asia/Kathmandu')).toBe('2026-12-13');
  });

  it('moves the date when the Kathmandu day rolls over at 18:15 UTC', () => {
    // Nepal is UTC+05:45, so 18:14:59Z is 23:59:59 local and 18:15:00Z is the
    // next day. A UTC formatter would say 12-13 for both.
    expect(budgetDate(new Date('2026-12-13T18:14:59Z'), 'Asia/Kathmandu')).toBe('2026-12-13');
    expect(budgetDate(new Date('2026-12-13T18:15:00Z'), 'Asia/Kathmandu')).toBe('2026-12-14');
  });

  it('disagrees with a UTC date for most of the Nepali evening', () => {
    const evening = new Date('2026-12-13T20:00:00Z');
    expect(budgetDate(evening, 'Asia/Kathmandu')).toBe('2026-12-14');
    expect(budgetDate(evening, 'UTC')).toBe('2026-12-13');
  });
});

describe('SmsBudgetService', () => {
  it('counts each message and allows up to the limit', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 3 }));

    expect(await budget.charge()).toMatchObject({ allowed: true, used: 1, limit: 3 });
    expect(await budget.charge()).toMatchObject({ allowed: true, used: 2, limit: 3 });
    expect(await budget.charge()).toMatchObject({ allowed: true, used: 3, limit: 3 });
  });

  it('refuses once the limit is passed', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 2 }));

    await budget.charge();
    await budget.charge();
    const third = await budget.charge();

    expect(third.allowed).toBe(false);
    // `used` reports the count *before* this rejected attempt, so an operator
    // sees 2 of 2 rather than an off-by-one.
    expect(third.used).toBe(2);
  });

  it('keeps counting while refusing, so retrying does not walk past the cap', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 1 }));

    // Explicit instant: charge() defaults to the real clock, so after
    // Kathmandu midnight the budget day no longer matches the fake cache
    // clock and the stored key below is a different day's.
    const at = new Date('2026-12-13T10:00:00Z');
    await budget.charge(at);
    for (let i = 0; i < 10; i += 1) await budget.charge(at);

    const stored = await cache.get(`${SMS_BUDGET_KEY_PREFIX}2026-12-13`);
    expect(Number(stored)).toBe(11);
  });

  it('resets on the next Kathmandu day, not the next UTC day', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T18:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 1 }));

    // 23:45 local on the 13th.
    expect((await budget.charge(new Date('2026-12-13T18:00:00Z'))).allowed).toBe(true);
    expect((await budget.charge(new Date('2026-12-13T18:10:00Z'))).allowed).toBe(false);

    // 00:05 local on the 14th — 20 minutes later, a different budget day.
    const afterMidnight = await budget.charge(new Date('2026-12-13T18:20:00Z'));
    expect(afterMidnight.allowed).toBe(true);
    expect(afterMidnight.used).toBe(1);
  });

  it('sets a 26-hour TTL so the counter outlives its own day', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 5 }));

    await budget.charge(new Date('2026-12-13T10:00:00Z'));
    const ttl = await cache.ttl(`${SMS_BUDGET_KEY_PREFIX}2026-12-13`);
    expect(ttl).toBeGreaterThan(24 * 60 * 60);
  });

  it('refuses the send when the cache itself fails (fail-closed, fix 7)', async () => {
    // SMS is the money path: an unreachable budget counter must not
    // become an unbounded bill. The OTP response stays uniform, so
    // suppression leaks nothing to callers.
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    cache.incrWithTtl = () => Promise.reject(new Error('cache down'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 5 }));

    const decision = await budget.charge();
    expect(decision.allowed).toBe(false);
  });

  it('reports the count without charging one', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 5 }));

    expect(await budget.used()).toBe(0);
    await budget.charge();
    await budget.charge();
    expect(await budget.used()).toBe(2);
    // Reading did not change it.
    expect(await budget.used()).toBe(2);
  });

  it('treats a corrupt counter value as zero rather than NaN', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    await cache.set(`${SMS_BUDGET_KEY_PREFIX}2026-12-13`, 'not-a-number', 60);
    const budget = new SmsBudgetService(cache, configStub({ budget: 5 }));

    expect(await budget.used()).toBe(0);
  });

  it('is keyed by date, so two calls on different days never share a counter', async () => {
    const { cache } = clockedCache(new Date('2026-12-13T10:00:00Z'));
    const budget = new SmsBudgetService(cache, configStub({ budget: 1 }));

    const day1 = await budget.charge(new Date('2026-12-13T10:00:00Z'));
    const day2 = await budget.charge(new Date('2026-12-15T10:00:00Z'));

    expect(day1.allowed).toBe(true);
    expect(day2.allowed).toBe(true);
    expect(await cache.get(`${SMS_BUDGET_KEY_PREFIX}2026-12-13`)).toBe('1');
    expect(await cache.get(`${SMS_BUDGET_KEY_PREFIX}2026-12-15`)).toBe('1');
  });
});
