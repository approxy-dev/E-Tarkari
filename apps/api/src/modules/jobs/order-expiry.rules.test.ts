import { describe, expect, it } from 'vitest';
import {
  ORDER_ACCEPT_TIMEOUT_DEFAULT_MINUTES,
  orderAcceptDeadline,
  parseOrderAcceptTimeoutMinutes,
} from './order-expiry.rules.js';

/**
 * The setting read and the deadline arithmetic (T4.10), pure: the
 * job's SQL mirrors `orderAcceptDeadline`, and the integration
 * suite proves the mirror against real rows.
 */

const PLACED = new Date('2026-12-14T00:00:00.000Z');
const at = (minutes: number) => new Date(PLACED.getTime() + minutes * 60_000);

describe('parseOrderAcceptTimeoutMinutes', () => {
  it('accepts the seeded number and a numeric string inside the bounds', () => {
    expect(parseOrderAcceptTimeoutMinutes(30)).toBe(30);
    expect(parseOrderAcceptTimeoutMinutes('45')).toBe(45);
    expect(parseOrderAcceptTimeoutMinutes(5)).toBe(5);
    expect(parseOrderAcceptTimeoutMinutes(1440)).toBe(1440);
  });

  it('falls back to the default for anything malformed or out of bounds', () => {
    for (const value of [
      undefined,
      null,
      true,
      {},
      [],
      '',
      'soon',
      0,
      -30,
      4,
      1441,
      3000,
      30.5,
      Number.NaN,
    ]) {
      expect(parseOrderAcceptTimeoutMinutes(value)).toBe(ORDER_ACCEPT_TIMEOUT_DEFAULT_MINUTES);
    }
  });
});

describe('orderAcceptDeadline', () => {
  it('immediate orders get placed + timeout', () => {
    expect(orderAcceptDeadline(PLACED, null, 30)).toEqual(at(30));
  });

  it('scheduled orders are decided a timeout before the scheduled time', () => {
    // Scheduled two hours out, 30-minute timeout: deadline +90m,
    // not +30m (which would defeat scheduling) and not +120m
    // (which is packing time, too late to cancel honestly).
    expect(orderAcceptDeadline(PLACED, at(120), 30)).toEqual(at(90));
  });

  it('the store always gets the full timeout from placement', () => {
    // Scheduled 45 minutes out: scheduled - timeout is +15m, but
    // the store still gets its 30 minutes from placement.
    expect(orderAcceptDeadline(PLACED, at(45), 30)).toEqual(at(30));
    // A timeout longer than the lead lands on the scheduled time.
    expect(orderAcceptDeadline(PLACED, at(120), 180)).toEqual(at(180));
  });

  it('far-future scheduled orders are capped at a day of waiting', () => {
    expect(orderAcceptDeadline(PLACED, at(7 * 24 * 60), 30)).toEqual(at(24 * 60));
  });
});
