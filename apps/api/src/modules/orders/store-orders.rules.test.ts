import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  canStoreTransition,
  decodeStoreOrdersCursor,
  exceedsWeighingTolerance,
  storeOrderAccessDecision,
  tolerancePctToMilli,
} from './store-orders.rules.js';

/**
 * Store-order pure decisions (T4.09): the one-transition table,
 * the staff-operate / manager-reject split, exact tolerance
 * arithmetic, the setting mirror, and the queue cursor.
 */

describe('store order transitions', () => {
  it('each action is exactly one transition from exactly one status', () => {
    expect(canStoreTransition('accept', 'pending')).toBe(true);
    expect(canStoreTransition('reject', 'pending')).toBe(true);
    expect(canStoreTransition('preparing', 'accepted')).toBe(true);
    expect(canStoreTransition('ready', 'preparing')).toBe(true);
    // No skips, no repeats, no un-accept.
    expect(canStoreTransition('preparing', 'pending')).toBe(false);
    expect(canStoreTransition('ready', 'accepted')).toBe(false);
    expect(canStoreTransition('accept', 'accepted')).toBe(false);
    expect(canStoreTransition('reject', 'accepted')).toBe(false);
    expect(canStoreTransition('ready', 'ready_for_pickup')).toBe(false);
    expect(canStoreTransition('accept', 'cancelled')).toBe(false);
  });
});

describe('store order access', () => {
  const plainStaff = { isAdmin: false, isOwner: false, staffRole: 'staff' as const };
  const manager = { isAdmin: false, isOwner: false, staffRole: 'manager' as const };
  const owner = { isAdmin: false, isOwner: true, staffRole: null };
  const admin = { isAdmin: true, isOwner: false, staffRole: null };
  const stranger = { isAdmin: false, isOwner: false, staffRole: null };

  it('plain staff read and operate but do not reject', () => {
    expect(storeOrderAccessDecision(plainStaff, 'read')).toBe('allow');
    expect(storeOrderAccessDecision(plainStaff, 'operate')).toBe('allow');
    expect(storeOrderAccessDecision(plainStaff, 'reject')).toBe('forbidden');
  });

  it('manager, owner and admin do everything; a stranger is the 404', () => {
    for (const actor of [manager, owner, admin]) {
      expect(storeOrderAccessDecision(actor, 'read')).toBe('allow');
      expect(storeOrderAccessDecision(actor, 'operate')).toBe('allow');
      expect(storeOrderAccessDecision(actor, 'reject')).toBe('allow');
    }
    expect(storeOrderAccessDecision(stranger, 'read')).toBe('not_found');
    expect(storeOrderAccessDecision(stranger, 'operate')).toBe('not_found');
    expect(storeOrderAccessDecision(stranger, 'reject')).toBe('not_found');
  });
});

describe('weighing tolerance', () => {
  it('COD 5%: exactly at the bound passes, a gram over fails', () => {
    // Ordered 2.000, tolerance 5% → 2.100 is the ceiling.
    expect(exceedsWeighingTolerance(2100n, 2000n, 5000n)).toBe(false);
    expect(exceedsWeighingTolerance(2101n, 2000n, 5000n)).toBe(true);
    expect(exceedsWeighingTolerance(2000n, 2000n, 5000n)).toBe(false);
  });

  it('prepaid 0%: any excess fails, under never does', () => {
    expect(exceedsWeighingTolerance(2001n, 2000n, 0n)).toBe(true);
    expect(exceedsWeighingTolerance(2000n, 2000n, 0n)).toBe(false);
    expect(exceedsWeighingTolerance(0n, 2000n, 0n)).toBe(false);
    expect(exceedsWeighingTolerance(1500n, 2000n, 5000n)).toBe(false);
  });

  it('fractional percents stay exact', () => {
    // Ordered 1.000 at 2.5% → ceiling 1.025.
    expect(exceedsWeighingTolerance(1025n, 1000n, 2500n)).toBe(false);
    expect(exceedsWeighingTolerance(1026n, 1000n, 2500n)).toBe(true);
  });

  it('the setting mirror defaults malformed values to the seeded 5', () => {
    expect(tolerancePctToMilli(5)).toBe(5000n);
    expect(tolerancePctToMilli('2.5')).toBe(2500n);
    expect(tolerancePctToMilli(0)).toBe(0n);
    expect(tolerancePctToMilli(null)).toBe(5000n);
    expect(tolerancePctToMilli(undefined)).toBe(5000n);
    expect(tolerancePctToMilli('wide')).toBe(5000n);
    expect(tolerancePctToMilli(-3)).toBe(5000n);
    expect(tolerancePctToMilli({ pct: 50 })).toBe(5000n);
  });
});

describe('store queue cursor', () => {
  const ID = '99999999-9999-4999-8999-999999999999';

  it('round-trips the priority band, microsecond time and id', () => {
    const raw = encodeCursor({ p: 0, t: '2026-12-14T01:02:03.123456Z', id: ID });
    expect(decodeStoreOrdersCursor(raw)).toEqual({
      p: 0,
      t: '2026-12-14T01:02:03.123456Z',
      id: ID,
    });
  });

  it('refuses foreign shapes', () => {
    const foreign = [
      encodeCursor({ t: '2026-12-14T01:02:03.123456Z', id: ID }), // customer cursor
      encodeCursor({ p: 2, t: '2026-12-14T01:02:03.123456Z', id: ID }),
      encodeCursor({ p: 0, t: '2026-12-14T01:02:03.123Z', id: ID }), // ms, not µs
      encodeCursor({ p: 0, t: '2026-12-14T01:02:03.123456Z', id: 'nope' }),
      'not-a-cursor',
    ];
    for (const raw of foreign) {
      expect(() => decodeStoreOrdersCursor(raw)).toThrowError(
        expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      );
    }
  });
});
