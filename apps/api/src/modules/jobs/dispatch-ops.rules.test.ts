import { describe, expect, it } from 'vitest';
import {
  RIDER_LOCATION_STALE_MINUTES,
  STALE_READY_ORDER_ALERT_DEFAULT_MINUTES,
  isRiderLocationStale,
  parseStaleReadyOrderAlertMinutes,
} from './dispatch-ops.rules.js';

/**
 * The dispatch-ops thresholds (T6.10): the stale-ready setting
 * is judged like the order-expiry timeout (malformed falls back
 * to the seeded default, never clamps), and rider location
 * staleness is strictly past ten silent minutes.
 */

describe('parseStaleReadyOrderAlertMinutes', () => {
  it('accepts integers inside the bounds, as number or numeric string', () => {
    expect(parseStaleReadyOrderAlertMinutes(15)).toBe(15);
    expect(parseStaleReadyOrderAlertMinutes('20')).toBe(20);
    expect(parseStaleReadyOrderAlertMinutes(5)).toBe(5);
    expect(parseStaleReadyOrderAlertMinutes(240)).toBe(240);
  });

  it('falls back to the seeded 15 for anything malformed or out of bounds', () => {
    for (const value of [undefined, null, true, {}, [], '', 'soon', 0, -5, 4, 241, 1440, 15.5]) {
      expect(parseStaleReadyOrderAlertMinutes(value)).toBe(STALE_READY_ORDER_ALERT_DEFAULT_MINUTES);
    }
  });
});

describe('isRiderLocationStale', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

  it('is stale only strictly past the threshold', () => {
    expect(RIDER_LOCATION_STALE_MINUTES).toBe(10);
    expect(isRiderLocationStale(minutesAgo(9), now)).toBe(false);
    expect(isRiderLocationStale(minutesAgo(10), now)).toBe(false);
    expect(isRiderLocationStale(new Date(minutesAgo(10).getTime() - 1), now)).toBe(true);
    expect(isRiderLocationStale(minutesAgo(60), now)).toBe(true);
  });

  it('treats a never-recorded update as stale, a future one as fresh', () => {
    expect(isRiderLocationStale(null, now)).toBe(true);
    // Clock skew between app and DB must not force a rider offline.
    expect(isRiderLocationStale(minutesAgo(-2), now)).toBe(false);
  });
});
