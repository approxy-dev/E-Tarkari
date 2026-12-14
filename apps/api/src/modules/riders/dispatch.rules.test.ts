import { describe, expect, it } from 'vitest';
import {
  DISPATCH_RADIUS_DEFAULT_M,
  MAX_OPEN_OFFERS_PER_ORDER,
  MAX_TOTAL_OFFERS_PER_ORDER,
  offersToMake,
  parseDispatchRadiusM,
} from './dispatch.rules.js';

/**
 * Dispatch policy bounds (T6.04): the radius setting is judged
 * on every dispatch, and the offer caps bound the re-dispatch
 * loop. The e2e suite proves the same against real PostgreSQL.
 */

describe('parseDispatchRadiusM', () => {
  it('accepts an integer inside the bounds, number or numeric string', () => {
    expect(parseDispatchRadiusM(5000)).toBe(5000);
    expect(parseDispatchRadiusM(100)).toBe(100);
    expect(parseDispatchRadiusM(50_000)).toBe(50_000);
    expect(parseDispatchRadiusM('7500')).toBe(7500);
  });

  it('falls back to the seeded default for anything malformed', () => {
    for (const value of [
      null,
      undefined,
      '',
      'nearby',
      0,
      99,
      50_001,
      5000.5,
      Number.NaN,
      true,
      {},
      [],
    ]) {
      expect(parseDispatchRadiusM(value), String(value)).toBe(DISPATCH_RADIUS_DEFAULT_M);
    }
  });
});

describe('offersToMake', () => {
  it('offers a full round first, then tops back up', () => {
    expect(offersToMake(0, 0)).toBe(MAX_OPEN_OFFERS_PER_ORDER);
    expect(offersToMake(4, 5)).toBe(1);
    expect(offersToMake(0, 5)).toBe(MAX_OPEN_OFFERS_PER_ORDER);
    expect(offersToMake(5, 5)).toBe(0);
  });

  it('stops at the total cap even with open slots', () => {
    expect(offersToMake(0, MAX_TOTAL_OFFERS_PER_ORDER - 2)).toBe(2);
    expect(offersToMake(0, MAX_TOTAL_OFFERS_PER_ORDER)).toBe(0);
    expect(offersToMake(3, MAX_TOTAL_OFFERS_PER_ORDER + 4)).toBe(0);
  });
});
