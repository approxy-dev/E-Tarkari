import { addDays, isCalendarDate, kathmanduDate } from '../batches/batch-rules.js';

/**
 * Date-range rules for `GET /admin/reports/payments` (T5.09),
 * as pure functions.
 *
 * The range is whole **Asia/Kathmandu calendar days**, inclusive
 * at both ends — the boundary T7.08's reports will share, so the
 * payments report does not invent a UTC one a phase earlier.
 * Both bounds are optional: `to` defaults to today in Kathmandu
 * and `from` to {@link DEFAULT_REPORT_DAYS} days ending at `to`,
 * so the bare route answers "the last thirty days" and a single
 * bound still resolves against the other. The span is capped at
 * {@link MAX_REPORT_DAYS} days: the aggregates scan payments,
 * refunds and the wallet ledger, and an unbounded range is a
 * slow query an admin can fire by accident (roadmap §3 rule 9's
 * spirit, applied to reads).
 *
 * Shape (real calendar dates) is the Zod schema's job; ordering
 * and span are judged here on the *resolved* range, because a
 * lone `from` in the future is only invalid once `to` defaults
 * to today. The schema repeats the same checks when both bounds
 * are present so the refusal names the fields either way.
 */

/** Days in the default range when `from` is omitted (inclusive). */
export const DEFAULT_REPORT_DAYS = 30;

/** Longest allowed range, inclusive days (a leap year). */
export const MAX_REPORT_DAYS = 366;

/** A resolved, inclusive Kathmandu date range. */
export interface ReportDateRange {
  from: string;
  to: string;
}

/** Why a range was refused, as validation field rules. */
export type ReportRangeRefusal = 'range_inverted' | 'range_too_long';

/** Whole days from `from` to `to` inclusive; negative when inverted. */
export function reportRangeDays(range: ReportDateRange): number {
  const start = Date.parse(`${range.from}T00:00:00.000Z`);
  const end = Date.parse(`${range.to}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

/**
 * Resolves optional bounds against `now`, or returns the refusal
 * rule. Callers pass schema-validated dates; anything that is
 * not a real calendar date is refused as inverted rather than
 * trusted, so this function is safe on its own.
 */
export function resolveReportRange(
  query: { from?: string; to?: string },
  now: Date,
): { range: ReportDateRange } | { refusal: ReportRangeRefusal } {
  const to = query.to ?? kathmanduDate(now);
  const from = query.from ?? addDays(to, -(DEFAULT_REPORT_DAYS - 1));
  if (!isCalendarDate(from) || !isCalendarDate(to)) return { refusal: 'range_inverted' };
  const days = reportRangeDays({ from, to });
  if (days < 1) return { refusal: 'range_inverted' };
  if (days > MAX_REPORT_DAYS) return { refusal: 'range_too_long' };
  return { range: { from, to } };
}
