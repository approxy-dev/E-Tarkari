import { describe, expect, it } from 'vitest';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  canReturnTransition,
  claimedShareAmount,
  claimedSharePaisa,
  decodeReturnsCursor,
  resolutionAdmitted,
  returnAccessDecision,
  returnActionAccess,
} from './returns.rules.js';

/**
 * Return rules (T5.06): the claimed-share arithmetic (coupon
 * allocation, floor), the status walk, the staff/manager split,
 * resolution-vs-policy admission, and the list cursor.
 */
describe('claimedSharePaisa', () => {
  it('takes the claimed fraction of the line total', () => {
    // 1 of 2 kg at NPR 100/kg: half of the 200.00 line.
    expect(
      claimedShareAmount({
        lineTotal: '200.00',
        subtotal: '240.00',
        discountTotal: '0.00',
        claimedQuantity: '1.000',
        fulfilledQuantity: '2.000',
      }),
    ).toBe('100.00');
  });

  it('allocates the order coupon pro-rata by line total', () => {
    // Subtotal 240, coupon 24 (10%): the 200 line's effective
    // value is 180, so claiming half refunds 90 — not 100 of
    // money the customer never paid for this line.
    expect(
      claimedShareAmount({
        lineTotal: '200.00',
        subtotal: '240.00',
        discountTotal: '24.00',
        claimedQuantity: '1.000',
        fulfilledQuantity: '2.000',
      }),
    ).toBe('90.00');
    // The other line: 40 effective 36, claimed in full.
    expect(
      claimedShareAmount({
        lineTotal: '40.00',
        subtotal: '240.00',
        discountTotal: '24.00',
        claimedQuantity: '1.000',
        fulfilledQuantity: '1.000',
      }),
    ).toBe('36.00');
  });

  it('floors to the paisa so cumulative claims never exceed the line', () => {
    // 100.00 over 3 units: each single-unit claim is 33.33
    // floored (33.333…), and three of them sum to 99.99 — never
    // 100.01 against the refund cap.
    const one = claimedSharePaisa({
      lineTotal: '100.00',
      subtotal: '100.00',
      discountTotal: '0.00',
      claimedQuantity: '1.000',
      fulfilledQuantity: '3.000',
    });
    expect(one).toBe(3333n);
    expect(one * 3n).toBeLessThanOrEqual(10000n);
  });

  it('judges the share against the fulfilled quantity, not the ordered', () => {
    // Ordered 2, weighed 1.5, line total 150: claiming 0.5 is a
    // third of what arrived.
    expect(
      claimedShareAmount({
        lineTotal: '150.00',
        subtotal: '150.00',
        discountTotal: '0.00',
        claimedQuantity: '0.500',
        fulfilledQuantity: '1.500',
      }),
    ).toBe('50.00');
  });

  it('is zero for a free line, a zero subtotal, or nothing fulfilled', () => {
    const base = { subtotal: '100.00', discountTotal: '0.00', claimedQuantity: '1.000' };
    expect(claimedShareAmount({ ...base, lineTotal: '0.00', fulfilledQuantity: '1.000' })).toBe(
      '0.00',
    );
    expect(
      claimedShareAmount({
        lineTotal: '100.00',
        subtotal: '0.00',
        discountTotal: '0.00',
        claimedQuantity: '1.000',
        fulfilledQuantity: '1.000',
      }),
    ).toBe('0.00');
    expect(claimedShareAmount({ ...base, lineTotal: '100.00', fulfilledQuantity: '0.000' })).toBe(
      '0.00',
    );
    // A coupon covering the whole subtotal leaves nothing paid.
    expect(
      claimedShareAmount({
        lineTotal: '100.00',
        subtotal: '100.00',
        discountTotal: '100.00',
        claimedQuantity: '1.000',
        fulfilledQuantity: '1.000',
      }),
    ).toBe('0.00');
  });
});

describe('return status walk', () => {
  it('walks requested to completed through the optional pickup steps', () => {
    expect(canReturnTransition('approve', 'requested')).toBe(true);
    expect(canReturnTransition('schedule-pickup', 'approved')).toBe(true);
    expect(canReturnTransition('receive', 'pickup_scheduled')).toBe(true);
    expect(canReturnTransition('receive', 'approved')).toBe(true);
    expect(canReturnTransition('complete', 'received')).toBe(true);
    // Completion also settles straight from approved: spoiled
    // produce verified by photo is never physically returned.
    expect(canReturnTransition('complete', 'approved')).toBe(true);
    expect(canReturnTransition('complete', 'pickup_scheduled')).toBe(true);
  });

  it('rejects from requested/approved/pickup_scheduled, never received or terminal', () => {
    expect(canReturnTransition('reject', 'requested')).toBe(true);
    expect(canReturnTransition('reject', 'approved')).toBe(true);
    expect(canReturnTransition('reject', 'pickup_scheduled')).toBe(true);
    expect(canReturnTransition('reject', 'received')).toBe(false);
    expect(canReturnTransition('reject', 'completed')).toBe(false);
    expect(canReturnTransition('reject', 'rejected')).toBe(false);
  });

  it('refuses repeats and skips', () => {
    expect(canReturnTransition('approve', 'approved')).toBe(false);
    expect(canReturnTransition('complete', 'requested')).toBe(false);
    expect(canReturnTransition('complete', 'completed')).toBe(false);
    expect(canReturnTransition('schedule-pickup', 'requested')).toBe(false);
    expect(canReturnTransition('receive', 'requested')).toBe(false);
    expect(canReturnTransition('approve', 'cancelled')).toBe(false);
  });
});

describe('return access', () => {
  const admin = { isAdmin: true, isOwner: false, staffRole: null };
  const owner = { isAdmin: false, isOwner: true, staffRole: null };
  const manager = { isAdmin: false, isOwner: false, staffRole: 'manager' as const };
  const staff = { isAdmin: false, isOwner: false, staffRole: 'staff' as const };
  const stranger = { isAdmin: false, isOwner: false, staffRole: null };

  it('admin/owner/manager do everything', () => {
    for (const actor of [admin, owner, manager]) {
      expect(returnAccessDecision(actor, 'read')).toBe('allow');
      expect(returnAccessDecision(actor, 'operate')).toBe('allow');
      expect(returnAccessDecision(actor, 'decide')).toBe('allow');
    }
  });

  it('plain staff read and work the physical walk, never decide money', () => {
    expect(returnAccessDecision(staff, 'read')).toBe('allow');
    expect(returnAccessDecision(staff, 'operate')).toBe('allow');
    expect(returnAccessDecision(staff, 'decide')).toBe('forbidden');
    expect(returnActionAccess('schedule-pickup')).toBe('operate');
    expect(returnActionAccess('receive')).toBe('operate');
    expect(returnActionAccess('approve')).toBe('decide');
    expect(returnActionAccess('reject')).toBe('decide');
    expect(returnActionAccess('complete')).toBe('decide');
  });

  it('anyone else is the ownership 404', () => {
    expect(returnAccessDecision(stranger, 'read')).toBe('not_found');
    expect(returnAccessDecision(stranger, 'decide')).toBe('not_found');
  });
});

describe('resolutionAdmitted', () => {
  it('money resolutions need is_refundable, replacement needs is_returnable', () => {
    const both = { is_returnable: true, is_refundable: true };
    const returnOnly = { is_returnable: true, is_refundable: false };
    const refundOnly = { is_returnable: false, is_refundable: true };
    const neither = { is_returnable: false, is_refundable: false };
    expect(resolutionAdmitted('refund', both)).toBe(true);
    expect(resolutionAdmitted('store_credit', refundOnly)).toBe(true);
    expect(resolutionAdmitted('replacement', returnOnly)).toBe(true);
    expect(resolutionAdmitted('refund', returnOnly)).toBe(false);
    expect(resolutionAdmitted('replacement', refundOnly)).toBe(false);
    expect(resolutionAdmitted('refund', neither)).toBe(false);
    expect(resolutionAdmitted('replacement', neither)).toBe(false);
  });
});

describe('decodeReturnsCursor', () => {
  it('round-trips a minted cursor and refuses forged shapes', () => {
    const raw = encodeCursor({
      c: '2026-12-14T00:00:00.123456Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(decodeReturnsCursor(raw)).toEqual({
      c: '2026-12-14T00:00:00.123456Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(() => decodeReturnsCursor('not-a-cursor')).toThrow();
    expect(() => decodeReturnsCursor(encodeCursor({ c: 'yesterday', id: 'x' }))).toThrow();
  });
});
