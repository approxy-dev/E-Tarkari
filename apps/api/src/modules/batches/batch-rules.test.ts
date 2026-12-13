import { describe, expect, it } from 'vitest';
import {
  addDays,
  batchRuleViolations,
  isCalendarDate,
  isLegalTransition,
  kathmanduDate,
  type BatchRuleState,
} from './batch-rules.js';

/**
 * The batch rules (T3.09) as pure functions: the transition table,
 * the merged-state coherence rules, the Kathmandu day boundary and
 * calendar-date honesty. The service suite proves they are applied
 * (and refused before any write); the e2e suite proves them over
 * HTTP against the real CHECKs.
 */

const TODAY = '2026-12-14';

function state(overrides: Partial<BatchRuleState> = {}): BatchRuleState {
  return {
    quantity: '10.000',
    remainingQty: '10.000',
    status: 'available',
    harvestDate: '2026-12-13',
    expiryDate: '2026-12-20',
    ...overrides,
  };
}

describe('isLegalTransition', () => {
  it('allows the lifecycle moves and same-status edits', () => {
    for (const to of ['depleted', 'expired', 'discarded', 'available'] as const) {
      expect(isLegalTransition('available', to), `available->${to}`).toBe(true);
    }
    expect(isLegalTransition('depleted', 'available')).toBe(true);
    expect(isLegalTransition('depleted', 'discarded')).toBe(true);
    expect(isLegalTransition('expired', 'available')).toBe(true);
    expect(isLegalTransition('expired', 'discarded')).toBe(true);
    expect(isLegalTransition('discarded', 'discarded')).toBe(true);
  });

  it('refuses moves that would rewrite history', () => {
    // Discarded is terminal; depleted/expired do not become each other.
    expect(isLegalTransition('discarded', 'available')).toBe(false);
    expect(isLegalTransition('discarded', 'expired')).toBe(false);
    expect(isLegalTransition('discarded', 'depleted')).toBe(false);
    expect(isLegalTransition('depleted', 'expired')).toBe(false);
    expect(isLegalTransition('expired', 'depleted')).toBe(false);
  });
});

describe('batchRuleViolations', () => {
  it('accepts a coherent available batch, expiry today included', () => {
    expect(batchRuleViolations(state(), TODAY)).toEqual([]);
    // Expiring today is sellable through today; the job flips it tomorrow.
    expect(batchRuleViolations(state({ expiryDate: TODAY }), TODAY)).toEqual([]);
    expect(batchRuleViolations(state({ harvestDate: null, expiryDate: null }), TODAY)).toEqual([]);
  });

  it('refuses non-positive quantity and remainder above quantity', () => {
    expect(batchRuleViolations(state({ quantity: '0', remainingQty: '0' }), TODAY)).toContainEqual({
      field: 'quantity',
      rule: 'must_be_positive',
    });
    expect(batchRuleViolations(state({ remainingQty: '10.001' }), TODAY)).toEqual([
      { field: 'remainingQty', rule: 'remaining_exceeds_quantity' },
    ]);
  });

  it('refuses expiry before harvest', () => {
    expect(
      batchRuleViolations(state({ harvestDate: '2026-12-15', expiryDate: '2026-12-14' }), TODAY),
    ).toContainEqual({ field: 'expiryDate', rule: 'expiry_before_harvest' });
    // Same-day harvest and expiry is coherent.
    expect(batchRuleViolations(state({ harvestDate: TODAY, expiryDate: TODAY }), TODAY)).toEqual(
      [],
    );
  });

  it('refuses an available batch already past expiry, but allows recording it expired', () => {
    expect(batchRuleViolations(state({ expiryDate: '2026-12-13' }), TODAY)).toEqual([
      { field: 'expiryDate', rule: 'expiry_in_past' },
    ]);
    expect(
      batchRuleViolations(state({ expiryDate: '2026-12-13', status: 'expired' }), TODAY),
    ).toEqual([]);
    expect(
      batchRuleViolations(state({ expiryDate: '2026-12-13', status: 'discarded' }), TODAY),
    ).toEqual([]);
  });

  it('keeps status and remainder in agreement', () => {
    expect(batchRuleViolations(state({ remainingQty: '0' }), TODAY)).toEqual([
      { field: 'remainingQty', rule: 'remaining_must_be_positive_when_available' },
    ]);
    expect(batchRuleViolations(state({ status: 'depleted' }), TODAY)).toEqual([
      { field: 'remainingQty', rule: 'remaining_must_be_zero_when_depleted' },
    ]);
    expect(
      batchRuleViolations(state({ status: 'depleted', remainingQty: '0.000' }), TODAY),
    ).toEqual([]);
    // Expired/discarded keep the leftover as the waste record.
    expect(batchRuleViolations(state({ status: 'expired', remainingQty: '3.500' }), TODAY)).toEqual(
      [],
    );
    expect(batchRuleViolations(state({ status: 'discarded', remainingQty: '0' }), TODAY)).toEqual(
      [],
    );
  });
});

describe('calendar dates', () => {
  it('accepts real dates and refuses impossible ones', () => {
    expect(isCalendarDate('2026-12-14')).toBe(true);
    expect(isCalendarDate('2024-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-29')).toBe(false);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-13-01')).toBe(false);
    expect(isCalendarDate('14-12-2026')).toBe(false);
    expect(isCalendarDate('2026-12-14T00:00:00Z')).toBe(false);
  });

  it('judges today in Kathmandu, not UTC', () => {
    // 18:14:59Z is 23:59:59 in Kathmandu; one second later is tomorrow there.
    expect(kathmanduDate(new Date('2026-12-13T18:14:59Z'))).toBe('2026-12-13');
    expect(kathmanduDate(new Date('2026-12-13T18:15:00Z'))).toBe('2026-12-14');
    expect(kathmanduDate(new Date('2026-12-13T10:00:00Z'))).toBe('2026-12-13');
  });

  it('adds calendar days across month and year boundaries', () => {
    expect(addDays('2026-12-14', 7)).toBe('2026-12-21');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-14', 0)).toBe('2026-12-14');
  });
});
