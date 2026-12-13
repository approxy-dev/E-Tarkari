import { describe, expect, it } from 'vitest';
import { startOfLocalDay, secondsUntilLocalMidnight } from './otp.service.js';

/**
 * The day-boundary arithmetic.
 *
 * Nepal is UTC+05:45 — a deliberately awkward offset that catches any code that
 * assumes whole hours. `startOfLocalDay` exists because `Intl` has no "start of
 * day" and `current_date` in the database depends on the session timezone.
 */
describe('startOfLocalDay', () => {
  it('returns the local midnight that precedes the instant', () => {
    // 10:00Z on the 13th is 15:45 local on the 13th; the day began at 18:15Z
    // on the 12th.
    const start = startOfLocalDay(new Date('2026-12-13T10:00:00Z'), 'Asia/Kathmandu');
    expect(start.toISOString()).toBe('2026-12-12T18:15:00.000Z');
  });

  it('rolls over at 18:15Z, which is local midnight', () => {
    // One millisecond before local midnight.
    const before = startOfLocalDay(new Date('2026-12-13T18:14:59.999Z'), 'Asia/Kathmandu');
    expect(before.toISOString()).toBe('2026-12-12T18:15:00.000Z');

    // Exactly local midnight.
    const at = startOfLocalDay(new Date('2026-12-13T18:15:00.000Z'), 'Asia/Kathmandu');
    expect(at.toISOString()).toBe('2026-12-13T18:15:00.000Z');
  });

  it('handles a whole-hour offset', () => {
    expect(startOfLocalDay(new Date('2026-12-13T10:00:00Z'), 'UTC').toISOString()).toBe(
      '2026-12-13T00:00:00.000Z',
    );
  });

  it('returns an instant at or before the input, never after', () => {
    for (const iso of [
      '2026-12-13T00:00:00Z',
      '2026-12-13T18:15:00Z',
      '2026-06-01T12:34:56Z',
      '2026-01-01T00:00:01Z',
    ]) {
      const now = new Date(iso);
      const start = startOfLocalDay(now, 'Asia/Kathmandu');
      expect(start.getTime(), iso).toBeLessThanOrEqual(now.getTime());
      // And within one day of it.
      expect(now.getTime() - start.getTime(), iso).toBeLessThan(24 * 60 * 60 * 1000);
    }
  });

  it('agrees with the en-CA date of the same instant', () => {
    // The independent cross-check: the day the counter is filed under and the
    // day the midnight falls in must be the same day.
    for (const iso of ['2026-12-13T18:20:00Z', '2026-12-13T18:10:00Z', '2026-07-04T05:00:00Z']) {
      const now = new Date(iso);
      const start = startOfLocalDay(now, 'Asia/Kathmandu');
      const label = (d: Date) =>
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kathmandu',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      expect(label(start), iso).toBe(label(now));
    }
  });
});

describe('secondsUntilLocalMidnight', () => {
  it('reports the seconds left in the local day', () => {
    // 23:45 local = 18:00Z. Fifteen minutes left.
    const remaining = secondsUntilLocalMidnight(new Date('2026-12-13T18:00:00Z'), 'Asia/Kathmandu');
    expect(remaining).toBe(15 * 60);
  });

  it('is at most one day and never zero', () => {
    for (const iso of [
      '2026-12-13T18:15:00Z', // exactly local midnight
      '2026-12-13T18:15:01Z',
      '2026-12-13T09:00:00Z',
      '2026-12-13T23:59:59Z',
    ]) {
      const value = secondsUntilLocalMidnight(new Date(iso), 'Asia/Kathmandu');
      // A `Retry-After` of 0 tells a client to retry immediately against a
      // limit that has not reset, so the floor is 60.
      expect(value, iso).toBeGreaterThanOrEqual(60);
      expect(value, iso).toBeLessThanOrEqual(24 * 60 * 60);
    }
  });

  it('decreases as the day advances', () => {
    const morning = secondsUntilLocalMidnight(new Date('2026-12-13T02:00:00Z'), 'Asia/Kathmandu');
    const evening = secondsUntilLocalMidnight(new Date('2026-12-13T15:00:00Z'), 'Asia/Kathmandu');
    expect(evening).toBeLessThan(morning);
  });

  it('stays inside a day for a whole-hour zone too', () => {
    const value = secondsUntilLocalMidnight(new Date('2026-12-13T03:00:00Z'), 'UTC');
    expect(value).toBe(21 * 60 * 60);
  });
});
