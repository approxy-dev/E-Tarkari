import { describe, expect, it } from 'vitest';
import { AppError } from '../../common/errors/app-error.js';
import { encodeCursor } from '../../common/pagination/pagination.js';
import {
  assertScheduledWindow,
  canCustomerCancel,
  decodeOrdersCursor,
  deliveryCodeHash,
  isOrderIdShape,
  fingerprintItems,
  ifNoneMatchMatches,
  normalizeInstructions,
  orderDetailEtag,
  normalizeOfferCode,
  parseIdempotencyKey,
  paymentSummary,
  sameFingerprint,
  type OrderFingerprint,
} from './orders.rules.js';

/**
 * Placement decisions against the pure rules (T4.07): the
 * idempotency key's shape, the scheduled window, the semantic
 * replay fingerprint and the delivery-code hash. The service and
 * e2e suites prove the same rules wired to the database.
 */

function fieldsOf(fn: () => unknown): Array<{ field: string; rule: string }> {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppError) {
      expect(error.code).toBe('VALIDATION_ERROR');
      return error.params?.fields as Array<{ field: string; rule: string }>;
    }
    throw error;
  }
  throw new Error('expected a validation error');
}

describe('parseIdempotencyKey', () => {
  it('accepts a UUID and a prefixed client key', () => {
    expect(parseIdempotencyKey('123e4567-e89b-42d3-a456-426614174000')).toBe(
      '123e4567-e89b-42d3-a456-426614174000',
    );
    expect(parseIdempotencyKey('checkout_ABC-123.xyz~1')).toBe('checkout_ABC-123.xyz~1');
    expect(parseIdempotencyKey('a'.repeat(100))).toBe('a'.repeat(100));
  });

  it('refuses a missing or blank key as required', () => {
    for (const header of [undefined, '', '   ']) {
      expect(fieldsOf(() => parseIdempotencyKey(header))).toEqual([
        { field: 'Idempotency-Key', rule: 'idempotency_key_required' },
      ]);
    }
  });

  it('refuses short, long, spaced and repeated keys as invalid', () => {
    for (const header of ['short', 'a'.repeat(101), 'has a space in it', 'key/with/slashes']) {
      expect(fieldsOf(() => parseIdempotencyKey(header))).toEqual([
        { field: 'Idempotency-Key', rule: 'idempotency_key_invalid' },
      ]);
    }
    expect(fieldsOf(() => parseIdempotencyKey(['key-one-123', 'key-two-123']))).toEqual([
      { field: 'Idempotency-Key', rule: 'idempotency_key_invalid' },
    ]);
  });
});

describe('assertScheduledWindow', () => {
  const now = new Date('2026-12-14T00:00:00.000Z');

  it('accepts 30 minutes to 7 days ahead, boundaries included', () => {
    expect(() => assertScheduledWindow(new Date(now.getTime() + 30 * 60_000), now)).not.toThrow();
    expect(() =>
      assertScheduledWindow(new Date(now.getTime() + 7 * 24 * 60 * 60_000), now),
    ).not.toThrow();
  });

  it('refuses the past and inside the lead as too soon', () => {
    for (const offsetMs of [-60_000, 0, 29 * 60_000]) {
      expect(
        fieldsOf(() => assertScheduledWindow(new Date(now.getTime() + offsetMs), now)),
      ).toEqual([{ field: 'scheduledFor', rule: 'scheduled_for_too_soon' }]);
    }
  });

  it('refuses beyond the horizon as too far', () => {
    expect(
      fieldsOf(() =>
        assertScheduledWindow(new Date(now.getTime() + 7 * 24 * 60 * 60_000 + 1), now),
      ),
    ).toEqual([{ field: 'scheduledFor', rule: 'scheduled_for_too_far' }]);
  });
});

function fingerprint(overrides: Partial<OrderFingerprint> = {}): OrderFingerprint {
  return {
    storeId: 'store-1',
    addressId: 'address-1',
    paymentMethod: 'cod',
    scheduledForMs: null,
    deliveryInstructions: null,
    offerCode: null,
    items: fingerprintItems([{ variantId: 'variant-1', quantity: '2' }]),
    ...overrides,
  };
}

describe('sameFingerprint', () => {
  it('matches semantically: quantity spelling and item order do not matter', () => {
    const a = fingerprint({
      items: fingerprintItems([
        { variantId: 'variant-1', quantity: '2' },
        { variantId: 'variant-2', quantity: '0.500' },
      ]),
    });
    const b = fingerprint({
      items: fingerprintItems([
        { variantId: 'variant-2', quantity: '0.5' },
        { variantId: 'variant-1', quantity: '2.000' },
      ]),
    });
    expect(sameFingerprint(a, b)).toBe(true);
  });

  it('differs on every order-defining field', () => {
    const base = fingerprint();
    const variants: Array<Partial<OrderFingerprint>> = [
      { storeId: 'store-2' },
      { addressId: 'address-2' },
      { addressId: null },
      { paymentMethod: 'wallet' },
      { scheduledForMs: 1_700_000_000_000 },
      { deliveryInstructions: 'Ring twice' },
      { offerCode: 'FEST50' },
      { items: fingerprintItems([{ variantId: 'variant-1', quantity: '3' }]) },
      { items: fingerprintItems([{ variantId: 'variant-2', quantity: '2' }]) },
      { items: new Map() },
    ];
    for (const variant of variants) {
      expect(sameFingerprint(base, fingerprint(variant))).toBe(false);
    }
  });

  it('normalises instructions and offer codes for comparison', () => {
    expect(normalizeInstructions('  Ring twice  ')).toBe('Ring twice');
    expect(normalizeInstructions('   ')).toBeNull();
    expect(normalizeInstructions(undefined)).toBeNull();
    expect(normalizeOfferCode(' fest50 ')).toBe('FEST50');
    expect(normalizeOfferCode('')).toBeNull();
    expect(normalizeOfferCode(null)).toBeNull();
  });
});

describe('deliveryCodeHash', () => {
  it('binds the code to the order and the key', () => {
    const hash = deliveryCodeHash('hmac-key', 'order-1', '1234');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(deliveryCodeHash('hmac-key', 'order-1', '1234')).toBe(hash);
    // Same code, another order or another key: a different hash, so
    // a leaked hash matches nothing else.
    expect(deliveryCodeHash('hmac-key', 'order-2', '1234')).not.toBe(hash);
    expect(deliveryCodeHash('other-key', 'order-1', '1234')).not.toBe(hash);
    expect(deliveryCodeHash('hmac-key', 'order-1', '1235')).not.toBe(hash);
  });
});

describe('customer cancel + list cursor (T4.08)', () => {
  it('allows pending/accepted/preparing only — narrower than the DB table', () => {
    for (const status of ['pending', 'accepted', 'preparing']) {
      expect(canCustomerCancel(status)).toBe(true);
    }
    // The DB also permits cancelling these (store/rider/failed
    // delivery); the customer may not, and a repeat cancel is out.
    for (const status of [
      'ready_for_pickup',
      'rider_assigned',
      'picked_up',
      'delivered',
      'cancelled',
      'rejected',
    ]) {
      expect(canCustomerCancel(status)).toBe(false);
    }
  });

  it('round-trips the microsecond cursor and refuses foreign shapes', () => {
    const id = '99999999-9999-4999-8999-999999999999';
    const cursor = encodeCursor({ t: '2026-12-14T00:00:00.123456Z', id });
    expect(decodeOrdersCursor(cursor)).toEqual({ t: '2026-12-14T00:00:00.123456Z', id });
    // Millisecond precision, a non-uuid id and garbage are 422s.
    for (const raw of [
      encodeCursor({ t: '2026-12-14T00:00:00.123Z', id }),
      encodeCursor({ t: '2026-12-14T00:00:00.123456Z', id: 'nope' }),
      encodeCursor({ k: 1, id }),
      'not-a-cursor!!',
    ]) {
      expect(fieldsOf(() => decodeOrdersCursor(raw))).toEqual([
        { field: 'cursor', rule: 'cursor_invalid' },
      ]);
    }
  });

  it('recognises order id shape for the ownership 404', () => {
    expect(isOrderIdShape('99999999-9999-4999-8999-999999999999')).toBe(true);
    expect(isOrderIdShape('not-a-uuid')).toBe(false);
    expect(isOrderIdShape('')).toBe(false);
  });
});

describe('order detail ETag polling (T4.10)', () => {
  const detail = { id: 'o1', status: 'pending', updatedAt: '2026-12-14T00:00:00.000Z' };

  it('is a weak tag, stable for the same representation', () => {
    expect(orderDetailEtag(detail)).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(orderDetailEtag({ ...detail })).toBe(orderDetailEtag(detail));
  });

  it('changes when the representation changes even if updatedAt does not', () => {
    // The weigh-to-exactly-ordered case: quantityFulfilled moves,
    // the orders row (and updatedAt) does not.
    const weighed = { ...detail, items: [{ quantityFulfilled: '2.000' }] };
    expect(orderDetailEtag(weighed)).not.toBe(orderDetailEtag(detail));
    expect(orderDetailEtag({ ...detail, status: 'accepted' })).not.toBe(orderDetailEtag(detail));
  });

  it('matches by weak comparison: exact, list, star, strong spelling', () => {
    const etag = orderDetailEtag(detail);
    expect(ifNoneMatchMatches(etag, etag)).toBe(true);
    expect(ifNoneMatchMatches(`"other", ${etag}`, etag)).toBe(true);
    expect(ifNoneMatchMatches('*', etag)).toBe(true);
    expect(ifNoneMatchMatches(etag.replace('W/', ''), etag)).toBe(true);
    expect(ifNoneMatchMatches([etag], etag)).toBe(true);
  });

  it('does not match a stale tag, garbage, or a missing header', () => {
    const etag = orderDetailEtag(detail);
    expect(ifNoneMatchMatches('"stale"', etag)).toBe(false);
    expect(ifNoneMatchMatches('not-a-tag', etag)).toBe(false);
    expect(ifNoneMatchMatches(undefined, etag)).toBe(false);
    expect(ifNoneMatchMatches('', etag)).toBe(false);
  });
});

describe('payment summary (T5.07)', () => {
  const amounts = (overrides: Record<string, unknown> = {}) => ({
    paidAmount: '0.00',
    refundedAmount: '0.00',
    pendingRefundAmount: '0.00',
    paidByMethod: { cod: '0.00', wallet: '0.00', esewa: '0.00', khalti: '0.00' },
    ...overrides,
  });

  it('an unpaid COD order owes its total; a zero-total replacement owes nothing', () => {
    expect(
      paymentSummary({
        method: 'cod',
        status: 'pending',
        orderStatus: 'pending',
        total: '250.00',
        amounts: amounts(),
      }),
    ).toMatchObject({ netPaidAmount: '0.00', amountDue: '250.00' });
    expect(
      paymentSummary({
        method: 'cod',
        status: 'pending',
        orderStatus: 'pending',
        total: '0.00',
        amounts: amounts(),
      }).amountDue,
    ).toBe('0.00');
  });

  it('wallet paid then partially refunded: net is what stayed paid, due floors at zero', () => {
    // Weight adjustment: paid 250, total fell to 200, 50 refunded.
    const summary = paymentSummary({
      method: 'wallet',
      status: 'partially_refunded',
      orderStatus: 'delivered',
      total: '200.00',
      amounts: amounts({
        paidAmount: '250.00',
        refundedAmount: '50.00',
        paidByMethod: { cod: '0.00', wallet: '250.00', esewa: '0.00', khalti: '0.00' },
      }),
    });
    expect(summary).toMatchObject({
      paidAmount: '250.00',
      refundedAmount: '50.00',
      netPaidAmount: '200.00',
      amountDue: '0.00',
    });
    // Refund still pending: net still counts the capture, due is
    // zero rather than negative, pending carries the story.
    expect(
      paymentSummary({
        method: 'wallet',
        status: 'paid',
        orderStatus: 'ready_for_pickup',
        total: '200.00',
        amounts: amounts({ paidAmount: '250.00', pendingRefundAmount: '50.00' }),
      }),
    ).toMatchObject({ netPaidAmount: '250.00', amountDue: '0.00', pendingRefundAmount: '50.00' });
  });

  it('a cancelled/rejected order owes nothing, refunded or not', () => {
    for (const orderStatus of ['cancelled', 'rejected']) {
      expect(
        paymentSummary({
          method: 'wallet',
          status: 'refunded',
          orderStatus,
          total: '250.00',
          amounts: amounts({ paidAmount: '250.00', refundedAmount: '250.00' }),
        }),
      ).toMatchObject({ netPaidAmount: '0.00', amountDue: '0.00' });
      // Refund not yet processed: still no obligation to pay again.
      expect(
        paymentSummary({
          method: 'wallet',
          status: 'paid',
          orderStatus,
          total: '250.00',
          amounts: amounts({ paidAmount: '250.00', pendingRefundAmount: '250.00' }),
        }).amountDue,
      ).toBe('0.00');
    }
  });

  it('a return refund after delivery does not re-open a debt', () => {
    // Total stands at what was charged; 50 came back for returned
    // goods. Net fell, but nothing is owed again.
    expect(
      paymentSummary({
        method: 'wallet',
        status: 'partially_refunded',
        orderStatus: 'delivered',
        total: '250.00',
        amounts: amounts({ paidAmount: '250.00', refundedAmount: '50.00' }),
      }),
    ).toMatchObject({ netPaidAmount: '200.00', amountDue: '0.00' });
  });

  it('a part-paid order owes the remainder', () => {
    expect(
      paymentSummary({
        method: 'esewa',
        status: 'pending',
        orderStatus: 'pending',
        total: '250.00',
        amounts: amounts({ paidAmount: '100.00' }),
      }).amountDue,
    ).toBe('150.00');
  });
});
