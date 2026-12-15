import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { CheckoutQuoteRequest } from '../../openapi/schemas/checkout.schema.js';
import type { OfferDiscountService } from '../offers/offer-discount.service.js';
import type { OfferEvaluation } from '../offers/offer-discount.rules.js';
import type { CheckoutRepository, QuoteLineRow, StoreQuoteRow } from './checkout.repository.js';
import { CheckoutService } from './checkout.service.js';
import { lineIssues, orderVerdicts } from './checkout.rules.js';

/**
 * Quote decisions against fakes (T4.05): verdicts instead of
 * errors for state, hard errors only for incoherence, totals in
 * placement arithmetic, threshold stacking, unpriced points. The
 * e2e suite proves the same against real PostgreSQL, including
 * quote total == placed total via direct order inserts.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_STORE_ID = '44444444-4444-4444-8444-444444444445';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const CART_ID = '77777777-7777-4777-8777-777777777777';
const ADDRESS_ID = '88888888-8888-4888-8888-888888888888';

const ITEMS_BODY: CheckoutQuoteRequest = {
  storeId: STORE_ID,
  items: [{ variantId: VARIANT_ID, quantity: '2' }],
  latitude: 28.687,
  longitude: 80.589,
};

function storeRow(overrides: Partial<StoreQuoteRow> = {}): StoreQuoteRow {
  return {
    store_id: STORE_ID,
    open_now: true,
    free_delivery_above: null,
    serviceable: true,
    distance_m: '812.4',
    fee: '50.00',
    min_order: '200.00',
    reason: null,
    zone_covers: false,
    ...overrides,
  };
}

function lineRow(overrides: Partial<QuoteLineRow> = {}): QuoteLineRow {
  return {
    variant_id: VARIANT_ID,
    product_id: '55555555-5555-4555-8555-555555555555',
    store_id: STORE_ID,
    product_name_en: 'Tomato',
    product_name_ne: 'गोलभेडा',
    variant_name_en: 'Per kg',
    variant_name_ne: 'प्रति केजी',
    unit: 'kg',
    price: '100.00',
    deal_id: null,
    deal_price: null,
    deal_ends_at: null,
    deal_remaining: null,
    quantity: null,
    is_live: true,
    allow_fractional: true,
    min_order_qty: '0.500',
    qty_step: '0.250',
    max_order_qty: null,
    available_units: '10.25',
    category_ancestor_ids: [],
    ...overrides,
  };
}

function evaluation(overrides: Partial<OfferEvaluation> = {}): OfferEvaluation {
  return {
    offer: {
      id: '99999999-9999-4999-8999-999999999999',
      scope: 'store',
      storeId: STORE_ID,
      code: 'FEST50',
      titleEn: 'Festival',
      titleNe: 'चाड',
      discountType: 'fixed_amount',
      discountValue: '50.00',
      maxDiscountAmount: null,
      minOrderAmount: '0.00',
      appliesTo: 'all_products',
      targetProductIds: [],
      targetCategoryIds: [],
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 3600_000),
      usageLimitTotal: null,
      usageLimitPerUser: 1,
      usedCount: 0,
      firstOrderOnly: false,
      approval: 'approved',
      isActive: true,
      userRedemptionCount: 0,
    },
    applied: true,
    rejectionCode: null,
    generic: false,
    eligibleSubtotalPaisa: 20000n,
    discountPaisa: 5000n,
    deliveryDiscountPaisa: 0n,
    ...overrides,
  };
}

function build(
  options: {
    store?: StoreQuoteRow | null;
    lines?: QuoteLineRow[];
    cart?: { store_id: string; status: string } | null;
    address?: { latitude: number; longitude: number } | null;
    outcome?: { evaluation: OfferEvaluation | null; requestedCode: string | null };
  } = {},
) {
  const repo = {
    findAddressPoint: vi.fn(async () =>
      options.address === undefined ? { latitude: 28.687, longitude: 80.589 } : options.address,
    ),
    storeQuote: vi.fn(async () => (options.store === undefined ? storeRow() : options.store)),
    findOwnedCart: vi.fn(async () =>
      options.cart === undefined ? { store_id: STORE_ID, status: 'active' } : options.cart,
    ),
    cartLines: vi.fn(async () =>
      (options.lines ?? [lineRow()]).map((row) => ({ ...row, quantity: '2.000' })),
    ),
    variantLines: vi.fn(async () => options.lines ?? [lineRow()]),
  };
  const discounts = {
    evaluate: vi.fn(async () => options.outcome ?? { evaluation: null, requestedCode: null }),
  };
  const service = new CheckoutService(
    repo as unknown as CheckoutRepository,
    discounts as unknown as OfferDiscountService,
  );
  return { service, repo, discounts };
}

async function codeOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the quote to throw');
}

describe('checkout quote totals', () => {
  it('itemises subtotal, fee and total in placement arithmetic', async () => {
    const { service } = build();
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.subtotal).toBe('200.00');
    expect(quote.discount).toBe('0.00');
    expect(quote.deliveryFee).toBe('50.00');
    expect(quote.deliveryDiscount).toBe('0.00');
    expect(quote.taxTotal).toBe('0.00');
    expect(quote.packagingFee).toBe('0.00');
    expect(quote.total).toBe('250.00');
    expect(quote.minOrderAmount).toBe('200.00');
    expect(quote.minOrderMet).toBe(true);
    expect(quote.serviceable).toBe(true);
    expect(quote.storeOpen).toBe(true);
    expect(quote.reason).toBeNull();
    expect(quote.distanceM).toBe(812);
    expect(quote.feeSource).toBe('tier');
    expect(quote.offer).toBeNull();
    expect(quote.verdicts).toEqual([]);
    expect(quote.placeable).toBe(true);
    expect(quote.lines[0]).toMatchObject({
      variantId: VARIANT_ID,
      quantity: '2.000',
      unitPrice: '100.00',
      lineTotal: '200.00',
      available: true,
      stockSufficient: true,
      issues: [],
    });
  });

  it('an applied coupon discounts goods; the threshold still waives delivery (G10)', async () => {
    const { service } = build({
      store: storeRow({ free_delivery_above: '200.00' }),
      outcome: { evaluation: evaluation(), requestedCode: 'FEST50' },
    });
    const quote = await service.quote(CUSTOMER, { ...ITEMS_BODY, offerCode: 'FEST50' });
    expect(quote.discount).toBe('50.00');
    expect(quote.deliveryDiscount).toBe('50.00');
    expect(quote.total).toBe('150.00');
    expect(quote.offer).toMatchObject({
      applied: true,
      code: 'FEST50',
      discount: '50.00',
      deliveryDiscount: '0.00',
      eligibleSubtotal: '200.00',
      rejectionCode: null,
    });
    expect(quote.verdicts).toEqual([]);
  });

  it('an applied free-delivery offer waives the fee as its own discount', async () => {
    const free = evaluation({
      discountPaisa: 0n,
      deliveryDiscountPaisa: 5000n,
    });
    free.offer = { ...free.offer, discountType: 'free_delivery', code: null };
    const { service } = build({ outcome: { evaluation: free, requestedCode: null } });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.discount).toBe('0.00');
    expect(quote.deliveryDiscount).toBe('50.00');
    expect(quote.total).toBe('200.00');
    expect(quote.offer).toMatchObject({ applied: true, code: null, deliveryDiscount: '50.00' });
  });
});

describe('checkout quote verdicts', () => {
  it('closed store still prices, with STORE_CLOSED and reason store_closed', async () => {
    const { service } = build({ store: storeRow({ open_now: false }) });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.storeOpen).toBe(false);
    expect(quote.serviceable).toBe(false);
    expect(quote.reason).toBe('store_closed');
    expect(quote.deliveryFee).toBe('50.00');
    expect(quote.total).toBe('250.00');
    expect(quote.verdicts).toEqual(['STORE_CLOSED']);
    expect(quote.placeable).toBe(false);
  });

  it('out of range is unpriced: null fee, minimum and total, no minimum verdict', async () => {
    const { service } = build({
      store: storeRow({
        serviceable: false,
        fee: null,
        min_order: null,
        reason: 'out_of_range',
        distance_m: '9000',
      }),
    });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.deliveryFee).toBeNull();
    expect(quote.minOrderAmount).toBeNull();
    expect(quote.minOrderMet).toBe(false);
    expect(quote.total).toBeNull();
    expect(quote.feeSource).toBeNull();
    expect(quote.verdicts).toEqual(['OUT_OF_RANGE']);
  });

  it('no fee tier is DELIVERY_UNAVAILABLE; geography beats closed in reason', async () => {
    const { service } = build({
      store: storeRow({
        open_now: false,
        serviceable: false,
        fee: null,
        min_order: null,
        reason: 'no_fee_tier',
      }),
    });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.reason).toBe('no_fee_tier');
    expect(quote.verdicts).toEqual(['STORE_CLOSED', 'DELIVERY_UNAVAILABLE']);
  });

  it('below the minimum is MIN_ORDER_NOT_MET with totals still itemised', async () => {
    const { service } = build({ store: storeRow({ min_order: '500.00' }) });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    expect(quote.minOrderMet).toBe(false);
    expect(quote.total).toBe('250.00');
    expect(quote.verdicts).toEqual(['MIN_ORDER_NOT_MET']);
  });

  it('short, unavailable and mis-quantitied lines carry issues and verdicts', async () => {
    const short = build({ lines: [lineRow({ available_units: '1.5' })] });
    const shortQuote = await short.service.quote(CUSTOMER, ITEMS_BODY);
    expect(shortQuote.lines[0]?.issues).toEqual(['OUT_OF_STOCK']);
    expect(shortQuote.lines[0]?.stockSufficient).toBe(false);
    expect(shortQuote.verdicts).toEqual(['OUT_OF_STOCK']);

    const gone = build({
      lines: [lineRow({ is_live: false, available_units: '0' })],
    });
    const goneQuote = await gone.service.quote(CUSTOMER, ITEMS_BODY);
    expect(goneQuote.lines[0]?.available).toBe(false);
    expect(goneQuote.lines[0]?.issues).toEqual(['ITEM_UNAVAILABLE']);
    expect(goneQuote.verdicts).toEqual(['ITEM_UNAVAILABLE']);

    const qty = build();
    const qtyQuote = await qty.service.quote(CUSTOMER, {
      ...ITEMS_BODY,
      items: [{ variantId: VARIANT_ID, quantity: '0.250' }],
    });
    expect(qtyQuote.lines[0]?.issues).toEqual(['QTY_MIN_INVALID']);
    expect(qtyQuote.verdicts).toContain('QTY_MIN_INVALID');
  });

  it('a rejected code answers totals without it; generic reveals nothing', async () => {
    const expired = build({
      outcome: {
        evaluation: evaluation({
          applied: false,
          rejectionCode: 'COUPON_EXPIRED',
          discountPaisa: 0n,
        }),
        requestedCode: 'FEST50',
      },
    });
    const expiredQuote = await expired.service.quote(CUSTOMER, {
      ...ITEMS_BODY,
      offerCode: 'FEST50',
    });
    expect(expiredQuote.discount).toBe('0.00');
    expect(expiredQuote.total).toBe('250.00');
    expect(expiredQuote.offer).toMatchObject({
      applied: false,
      code: 'FEST50',
      titleEn: 'Festival',
      rejectionCode: 'COUPON_EXPIRED',
    });
    expect(expiredQuote.verdicts).toEqual(['COUPON_EXPIRED']);

    const unknown = build({
      outcome: { evaluation: null, requestedCode: 'NOPE' },
    });
    const unknownQuote = await unknown.service.quote(CUSTOMER, {
      ...ITEMS_BODY,
      offerCode: 'NOPE',
    });
    expect(unknownQuote.offer).toEqual({
      applied: false,
      offerId: null,
      code: 'NOPE',
      titleEn: null,
      titleNe: null,
      scope: null,
      discountType: null,
      discount: '0.00',
      deliveryDiscount: '0.00',
      eligibleSubtotal: null,
      minOrderAmount: null,
      rejectionCode: 'COUPON_INVALID',
    });
    expect(unknownQuote.verdicts).toEqual(['COUPON_INVALID']);
  });
});

describe('checkout quote hard errors', () => {
  it('rider is 403, past scheduledFor is a 422 field error', async () => {
    const { service } = build();
    expect((await codeOf(service.quote({ ...CUSTOMER, role: 'rider' }, ITEMS_BODY))).code).toBe(
      'FORBIDDEN',
    );
    const past = await codeOf(
      service.quote(CUSTOMER, {
        ...ITEMS_BODY,
        scheduledFor: new Date(Date.now() - 3600_000).toISOString(),
      }),
    );
    expect(past.code).toBe('VALIDATION_ERROR');
    expect(past.params).toEqual({
      fields: [{ field: 'scheduledFor', rule: 'scheduled_for_past' }],
    });
  });

  it('missing store, foreign address and missing variant are 404', async () => {
    const noStore = build({ store: null });
    expect((await codeOf(noStore.service.quote(CUSTOMER, ITEMS_BODY))).code).toBe('NOT_FOUND');

    const noAddress = build({ address: null });
    const addressError = await codeOf(
      noAddress.service.quote(CUSTOMER, {
        storeId: STORE_ID,
        items: ITEMS_BODY.items,
        addressId: ADDRESS_ID,
      }),
    );
    expect(addressError.code).toBe('NOT_FOUND');
    expect(addressError.params).toEqual({ entity: 'address' });

    const noVariant = build({ lines: [] });
    expect((await codeOf(noVariant.service.quote(CUSTOMER, ITEMS_BODY))).params).toEqual({
      entity: 'variant',
    });
  });

  it('another store’s variant is a 422 mismatch, live or not', async () => {
    for (const row of [
      lineRow({ store_id: OTHER_STORE_ID }),
      lineRow({ store_id: OTHER_STORE_ID, is_live: false }),
    ]) {
      const { service } = build({ lines: [row] });
      const error = await codeOf(service.quote(CUSTOMER, ITEMS_BODY));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.params).toEqual({
        fields: [{ field: 'items', rule: 'variant_store_mismatch' }],
      });
    }
  });

  it('cart ownership/status are 404; another store’s cart and empty cart are 422', async () => {
    const cartBody: CheckoutQuoteRequest = {
      storeId: STORE_ID,
      cartId: CART_ID,
      latitude: 28.687,
      longitude: 80.589,
    };
    const foreign = build({ cart: null });
    expect((await codeOf(foreign.service.quote(CUSTOMER, cartBody))).params).toEqual({
      entity: 'cart',
    });
    const abandoned = build({ cart: { store_id: STORE_ID, status: 'abandoned' } });
    expect((await codeOf(abandoned.service.quote(CUSTOMER, cartBody))).code).toBe('NOT_FOUND');
    const mismatch = build({ cart: { store_id: OTHER_STORE_ID, status: 'active' } });
    expect((await codeOf(mismatch.service.quote(CUSTOMER, cartBody))).params).toEqual({
      fields: [{ field: 'cartId', rule: 'cart_store_mismatch' }],
    });
    const empty = build({ lines: [] });
    expect((await codeOf(empty.service.quote(CUSTOMER, cartBody))).params).toEqual({
      fields: [{ field: 'cartId', rule: 'cart_empty' }],
    });

    const happy = build();
    const quote = await happy.service.quote(CUSTOMER, cartBody);
    expect(quote.cartId).toBe(CART_ID);
    expect(quote.total).toBe('250.00');
  });
});

describe('line issues and verdict order', () => {
  const rules = {
    allow_fractional: false,
    min_order_qty: '1.000',
    qty_step: '1.000',
    max_order_qty: '5.000',
  };

  it('names every broken quantity rule at once', () => {
    expect(lineIssues(6500n, rules, true, '10')).toEqual(['QTY_MAX_INVALID', 'QTY_STEP_INVALID']);
    expect(lineIssues(0n, rules, true, '10')).toEqual(['QTY_MIN_INVALID']);
    expect(lineIssues(2000n, rules, true, '1')).toEqual(['OUT_OF_STOCK']);
    expect(lineIssues(2000n, rules, false, '0')).toEqual(['ITEM_UNAVAILABLE']);
    expect(lineIssues(2000n, rules, true, '2')).toEqual([]);
  });

  it('verdicts dedupe into the fixed order', () => {
    expect(
      orderVerdicts(['COUPON_EXPIRED', 'OUT_OF_STOCK', 'STORE_CLOSED', 'OUT_OF_STOCK']),
    ).toEqual(['STORE_CLOSED', 'OUT_OF_STOCK', 'COUPON_EXPIRED']);
  });
});

describe('flash-deal quote pricing (0032)', () => {
  it('charges Rs79 inside the cap and blends regular beyond it', async () => {
    const deal = {
      deal_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      deal_price: '79.00',
      deal_ends_at: new Date('2026-12-18T00:00:00.000Z'),
      deal_remaining: '1',
    };
    const { service } = build({ lines: [lineRow(deal)] });
    const quote = await service.quote(CUSTOMER, ITEMS_BODY);
    // 2 kg: 1 kg at Rs79 + 1 kg at Rs100.
    expect(quote.lines[0]).toMatchObject({
      unitPrice: '79.00',
      regularUnitPrice: '100.00',
      lineTotal: '179.00',
      flashDeal: {
        dealPrice: '79.00',
        regularPrice: '100.00',
        discountPct: 21,
        stockRemaining: '1',
      },
    });
    expect(quote.subtotal).toBe('179.00');
  });
});
