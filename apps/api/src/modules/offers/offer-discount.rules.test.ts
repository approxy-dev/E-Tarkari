import { describe, expect, it } from 'vitest';
import {
  bestAutoOffer,
  eligibleSubtotalPaisa,
  evaluateOffer,
  goodsDiscountPaisa,
  type DiscountContext,
  type DiscountLine,
  type OfferCandidate,
} from './offer-discount.rules.js';

/**
 * Discount computation matrix (T4.05): percentage/fixed/free
 * delivery, caps, targeted eligible subtotal (G9), minimums,
 * window, limits, first-order, scope — and the rejection
 * precedence when several rules fail at once. The arithmetic
 * cases are the database's: `round(eligible * value / 100, 2)`
 * half-up, fixed clamped to eligible, free delivery the whole
 * fee or not applicable.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_STORE_ID = '44444444-4444-4444-8444-444444444445';
const TOMATO = '55555555-5555-4555-8555-555555555555';
const POTATO = '55555555-5555-4555-8555-555555555556';
const VEG = '33333333-3333-4333-8333-333333333333';
const LEAFY = '33333333-3333-4333-8333-333333333334';
const NOW = new Date('2026-12-14T06:00:00.000Z');

/** Tomato Rs 200 in leafy→veg, potato Rs 100 uncategorized. Subtotal Rs 300. */
const LINES: DiscountLine[] = [
  { productId: TOMATO, categoryAncestorIds: [LEAFY, VEG], lineTotalPaisa: 20000n },
  { productId: POTATO, categoryAncestorIds: [], lineTotalPaisa: 10000n },
];

function offer(overrides: Partial<OfferCandidate> = {}): OfferCandidate {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    scope: 'store',
    storeId: STORE_ID,
    code: 'FEST50',
    titleEn: 'Festival',
    titleNe: 'चाड',
    discountType: 'percentage',
    discountValue: '10.00',
    maxDiscountAmount: null,
    minOrderAmount: '0.00',
    appliesTo: 'all_products',
    targetProductIds: [],
    targetCategoryIds: [],
    startsAt: new Date(NOW.getTime() - 3600_000),
    endsAt: new Date(NOW.getTime() + 3600_000),
    usageLimitTotal: null,
    usageLimitPerUser: 1,
    usedCount: 0,
    firstOrderOnly: false,
    approval: 'approved',
    isActive: true,
    userRedemptionCount: 0,
    ...overrides,
  };
}

function context(overrides: Partial<DiscountContext> = {}): DiscountContext {
  return {
    storeId: STORE_ID,
    lines: LINES,
    subtotalPaisa: 30000n,
    deliveryFeePaisa: 5000n,
    thresholdCoversDelivery: false,
    hasPriorOrder: false,
    now: NOW,
    ...overrides,
  };
}

describe('eligible subtotal (G9)', () => {
  it('all_products is the whole subtotal', () => {
    expect(eligibleSubtotalPaisa(offer(), LINES, 30000n)).toBe(30000n);
  });

  it('products targets only those lines', () => {
    const targeted = offer({ appliesTo: 'products', targetProductIds: [TOMATO] });
    expect(eligibleSubtotalPaisa(targeted, LINES, 30000n)).toBe(20000n);
  });

  it('categories targets match the category or any ancestor', () => {
    const parent = offer({ appliesTo: 'categories', targetCategoryIds: [VEG] });
    const leaf = offer({ appliesTo: 'categories', targetCategoryIds: [LEAFY] });
    const other = offer({
      appliesTo: 'categories',
      targetCategoryIds: ['33333333-3333-4333-8333-333333333335'],
    });
    expect(eligibleSubtotalPaisa(parent, LINES, 30000n)).toBe(20000n);
    expect(eligibleSubtotalPaisa(leaf, LINES, 30000n)).toBe(20000n);
    expect(eligibleSubtotalPaisa(other, LINES, 30000n)).toBe(0n);
  });
});

describe('goods discount arithmetic', () => {
  it('percentage rounds half-up to the paisa, as PostgreSQL round(numeric, 2)', () => {
    // 10% of Rs 333.33 = Rs 33.333 -> 33.33; 10% of Rs 0.05 = half a paisa -> 0.01.
    expect(goodsDiscountPaisa(offer(), 33333n)).toBe(3333n);
    expect(goodsDiscountPaisa(offer(), 5n)).toBe(1n);
    // 12.50% of Rs 200 = Rs 25 exactly.
    expect(goodsDiscountPaisa(offer({ discountValue: '12.50' }), 20000n)).toBe(2500n);
    // 100% is the eligible subtotal, never more.
    expect(goodsDiscountPaisa(offer({ discountValue: '100.00' }), 20000n)).toBe(20000n);
  });

  it('max_discount_amount caps percentage and fixed alike', () => {
    expect(goodsDiscountPaisa(offer({ maxDiscountAmount: '15.00' }), 30000n)).toBe(1500n);
    const fixed = offer({
      discountType: 'fixed_amount',
      discountValue: '50.00',
      maxDiscountAmount: '20.00',
    });
    expect(goodsDiscountPaisa(fixed, 30000n)).toBe(2000n);
  });

  it('fixed clamps to the eligible subtotal, not the whole subtotal', () => {
    const fixed = offer({ discountType: 'fixed_amount', discountValue: '500.00' });
    expect(goodsDiscountPaisa(fixed, 20000n)).toBe(20000n);
  });

  it('free delivery has no goods discount and ignores the cap', () => {
    const free = offer({
      discountType: 'free_delivery',
      discountValue: '0.00',
      maxDiscountAmount: '10.00',
    });
    expect(goodsDiscountPaisa(free, 30000n)).toBe(0n);
  });
});

describe('evaluateOffer', () => {
  it('applies a percentage code on the eligible lines only', () => {
    const targeted = offer({
      discountValue: '20.00',
      appliesTo: 'categories',
      targetCategoryIds: [VEG],
    });
    const result = evaluateOffer(targeted, context());
    expect(result.applied).toBe(true);
    expect(result.eligibleSubtotalPaisa).toBe(20000n);
    expect(result.discountPaisa).toBe(4000n);
    expect(result.deliveryDiscountPaisa).toBe(0n);
  });

  it('applies a platform offer at any store', () => {
    const platform = offer({ scope: 'platform', storeId: null });
    expect(evaluateOffer(platform, context()).applied).toBe(true);
  });

  it('another store’s code, inactive, unapproved and not-yet-started are generic', () => {
    for (const candidate of [
      offer({ storeId: OTHER_STORE_ID }),
      offer({ isActive: false }),
      offer({ approval: 'pending' }),
      offer({ approval: 'rejected' }),
      offer({ startsAt: new Date(NOW.getTime() + 3600_000) }),
    ]) {
      const result = evaluateOffer(candidate, context());
      expect(result.applied).toBe(false);
      expect(result.rejectionCode).toBe('COUPON_INVALID');
      expect(result.generic).toBe(true);
    }
  });

  it('the window is the redemption guard’s: inclusive at both ends', () => {
    expect(evaluateOffer(offer({ startsAt: NOW }), context()).applied).toBe(true);
    expect(evaluateOffer(offer({ endsAt: NOW }), context()).applied).toBe(true);
    const expired = evaluateOffer(offer({ endsAt: new Date(NOW.getTime() - 1) }), context());
    expect(expired.rejectionCode).toBe('COUPON_EXPIRED');
    expect(expired.generic).toBe(false);
  });

  it('total and per-user limits read their own counts', () => {
    const total = evaluateOffer(offer({ usageLimitTotal: 5, usedCount: 5 }), context());
    expect(total.rejectionCode).toBe('COUPON_LIMIT_REACHED');
    const perUser = evaluateOffer(
      offer({ usageLimitPerUser: 2, userRedemptionCount: 2 }),
      context(),
    );
    expect(perUser.rejectionCode).toBe('COUPON_LIMIT_REACHED');
    // One below each limit still applies; null limits are unlimited.
    expect(evaluateOffer(offer({ usageLimitTotal: 5, usedCount: 4 }), context()).applied).toBe(
      true,
    );
    expect(
      evaluateOffer(offer({ usageLimitPerUser: null, userRedemptionCount: 99 }), context()).applied,
    ).toBe(true);
  });

  it('first-order-only refuses after a prior order', () => {
    const first = offer({ firstOrderOnly: true });
    expect(evaluateOffer(first, context()).applied).toBe(true);
    expect(evaluateOffer(first, context({ hasPriorOrder: true })).rejectionCode).toBe(
      'COUPON_FIRST_ORDER_ONLY',
    );
  });

  it('the offer minimum compares the whole subtotal, not the eligible part', () => {
    // Eligible Rs 200, subtotal Rs 300, minimum Rs 250: applies,
    // because orders_validate_money compares the whole subtotal.
    const targeted = offer({
      appliesTo: 'products',
      targetProductIds: [TOMATO],
      minOrderAmount: '250.00',
    });
    expect(evaluateOffer(targeted, context()).applied).toBe(true);
    const tooHigh = offer({ minOrderAmount: '300.01' });
    expect(evaluateOffer(tooHigh, context()).rejectionCode).toBe('COUPON_MIN_ORDER_NOT_MET');
    // Exactly at the minimum applies.
    expect(evaluateOffer(offer({ minOrderAmount: '300.00' }), context()).applied).toBe(true);
  });

  it('no eligible lines is COUPON_NOT_APPLICABLE', () => {
    const targeted = offer({
      appliesTo: 'products',
      targetProductIds: ['55555555-5555-4555-8555-555555555557'],
    });
    expect(evaluateOffer(targeted, context()).rejectionCode).toBe('COUPON_NOT_APPLICABLE');
  });

  it('a discount rounding to zero is not applicable, not applied for nothing', () => {
    // 1% of Rs 0.40 rounds to Rs 0.00.
    const tiny = offer({ discountValue: '1.00' });
    const result = evaluateOffer(
      tiny,
      context({
        lines: [{ productId: TOMATO, categoryAncestorIds: [], lineTotalPaisa: 40n }],
        subtotalPaisa: 40n,
      }),
    );
    expect(result.rejectionCode).toBe('COUPON_NOT_APPLICABLE');
  });

  it('free delivery waives the whole fee', () => {
    const free = offer({ discountType: 'free_delivery', discountValue: '0.00' });
    const result = evaluateOffer(free, context());
    expect(result.applied).toBe(true);
    expect(result.discountPaisa).toBe(0n);
    expect(result.deliveryDiscountPaisa).toBe(5000n);
  });

  it('free delivery with no fee left to waive is not applicable', () => {
    const free = offer({ discountType: 'free_delivery', discountValue: '0.00' });
    for (const ctx of [
      context({ deliveryFeePaisa: null }),
      context({ deliveryFeePaisa: 0n }),
      context({ thresholdCoversDelivery: true }),
    ]) {
      expect(evaluateOffer(free, ctx).rejectionCode).toBe('COUPON_NOT_APPLICABLE');
    }
  });

  it('targeted free delivery still needs an eligible line', () => {
    const free = offer({
      discountType: 'free_delivery',
      discountValue: '0.00',
      appliesTo: 'products',
      targetProductIds: ['55555555-5555-4555-8555-555555555557'],
    });
    expect(evaluateOffer(free, context()).rejectionCode).toBe('COUPON_NOT_APPLICABLE');
  });

  it('rejection precedence is fixed when several rules fail', () => {
    // Expired beats limit; limit beats first-order; first-order
    // beats minimum; minimum beats not-applicable; generic beats all.
    const expiredAndLimited = offer({
      endsAt: new Date(NOW.getTime() - 1000),
      usageLimitTotal: 1,
      usedCount: 1,
    });
    expect(evaluateOffer(expiredAndLimited, context()).rejectionCode).toBe('COUPON_EXPIRED');
    const limitedAndFirst = offer({
      usageLimitTotal: 1,
      usedCount: 1,
      firstOrderOnly: true,
    });
    expect(evaluateOffer(limitedAndFirst, context({ hasPriorOrder: true })).rejectionCode).toBe(
      'COUPON_LIMIT_REACHED',
    );
    const firstAndMinimum = offer({ firstOrderOnly: true, minOrderAmount: '999.00' });
    expect(evaluateOffer(firstAndMinimum, context({ hasPriorOrder: true })).rejectionCode).toBe(
      'COUPON_FIRST_ORDER_ONLY',
    );
    const minimumAndTargeted = offer({
      minOrderAmount: '999.00',
      appliesTo: 'products',
      targetProductIds: ['55555555-5555-4555-8555-555555555557'],
    });
    expect(evaluateOffer(minimumAndTargeted, context()).rejectionCode).toBe(
      'COUPON_MIN_ORDER_NOT_MET',
    );
    const genericAndExpired = offer({
      isActive: false,
      endsAt: new Date(NOW.getTime() - 1000),
    });
    expect(evaluateOffer(genericAndExpired, context()).rejectionCode).toBe('COUPON_INVALID');
  });
});

describe('bestAutoOffer', () => {
  const auto = (overrides: Partial<OfferCandidate> = {}) => offer({ code: null, ...overrides });

  it('picks the greatest benefit across types', () => {
    const percent = auto({
      id: '99999999-9999-4999-8999-999999999991',
      discountValue: '10.00',
    }); // Rs 30
    const fixed = auto({
      id: '99999999-9999-4999-8999-999999999992',
      discountType: 'fixed_amount',
      discountValue: '40.00',
    }); // Rs 40
    const free = auto({
      id: '99999999-9999-4999-8999-999999999993',
      discountType: 'free_delivery',
      discountValue: '0.00',
    }); // Rs 50 fee
    expect(bestAutoOffer([percent, fixed, free], context())?.offer.id).toBe(free.id);
    expect(bestAutoOffer([percent, fixed], context())?.offer.id).toBe(fixed.id);
  });

  it('ties break to the soonest ending, then id', () => {
    const later = auto({
      id: '99999999-9999-4999-8999-999999999991',
      endsAt: new Date(NOW.getTime() + 7200_000),
    });
    const sooner = auto({
      id: '99999999-9999-4999-8999-999999999992',
      endsAt: new Date(NOW.getTime() + 3600_000),
    });
    expect(bestAutoOffer([later, sooner], context())?.offer.id).toBe(sooner.id);
    const sameEndLowerId = auto({ id: '99999999-9999-4999-8999-999999999990' });
    expect(bestAutoOffer([sooner, sameEndLowerId], context())?.offer.id).toBe(sameEndLowerId.id);
  });

  it('rejected and zero-benefit candidates never win', () => {
    const expired = auto({ endsAt: new Date(NOW.getTime() - 1000) });
    const minimum = auto({ minOrderAmount: '999.00' });
    expect(bestAutoOffer([expired, minimum], context())).toBeNull();
    expect(bestAutoOffer([], context())).toBeNull();
  });

  it('a free-delivery auto offer loses its benefit when the threshold covers', () => {
    const free = auto({ discountType: 'free_delivery', discountValue: '0.00' });
    const percent = auto({
      id: '99999999-9999-4999-8999-999999999994',
      discountValue: '10.00',
    });
    const result = bestAutoOffer([free, percent], context({ thresholdCoversDelivery: true }));
    expect(result?.offer.id).toBe(percent.id);
  });
});
