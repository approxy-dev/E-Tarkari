import { describe, expect, it } from 'vitest';
import { reportRangeDays, resolveReportRange } from './payments-report.rules.js';

/**
 * Payments-report date range (T5.09): Kathmandu-day defaults,
 * the 366-day cap, and refusals judged on the resolved range.
 */

// 2026-12-14T00:30Z is 06:15 in Kathmandu — same calendar day.
// 2026-12-13T19:00Z is 2026-12-14 00:45 in Kathmandu: the UTC
// date lags, which is exactly the boundary that must not drift.
const NOW = new Date('2026-12-13T19:00:00.000Z');

describe('resolveReportRange', () => {
  it('defaults to the last 30 Kathmandu days ending today', () => {
    expect(resolveReportRange({}, NOW)).toEqual({
      range: { from: '2026-11-15', to: '2026-12-14' },
    });
  });

  it('a lone `to` resolves `from` 30 days back; a lone `from` ends today', () => {
    expect(resolveReportRange({ to: '2026-06-30' }, NOW)).toEqual({
      range: { from: '2026-06-01', to: '2026-06-30' },
    });
    expect(resolveReportRange({ from: '2026-12-01' }, NOW)).toEqual({
      range: { from: '2026-12-01', to: '2026-12-14' },
    });
  });

  it('accepts a single day and a leap-year span, refuses 367 days', () => {
    expect(resolveReportRange({ from: '2026-12-14', to: '2026-12-14' }, NOW)).toEqual({
      range: { from: '2026-12-14', to: '2026-12-14' },
    });
    expect(resolveReportRange({ from: '2024-01-01', to: '2024-12-31' }, NOW)).toEqual({
      range: { from: '2024-01-01', to: '2024-12-31' },
    });
    expect(resolveReportRange({ from: '2024-01-01', to: '2025-01-01' }, NOW)).toEqual({
      refusal: 'range_too_long',
    });
  });

  it('refuses inverted ranges, including a lone future `from`', () => {
    expect(resolveReportRange({ from: '2026-12-15', to: '2026-12-14' }, NOW)).toEqual({
      refusal: 'range_inverted',
    });
    expect(resolveReportRange({ from: '2027-01-01' }, NOW)).toEqual({
      refusal: 'range_inverted',
    });
    expect(resolveReportRange({ from: '2026-02-30', to: '2026-03-01' }, NOW)).toEqual({
      refusal: 'range_inverted',
    });
  });

  it('counts inclusive days', () => {
    expect(reportRangeDays({ from: '2026-12-14', to: '2026-12-14' })).toBe(1);
    expect(reportRangeDays({ from: '2026-11-15', to: '2026-12-14' })).toBe(30);
  });
});
