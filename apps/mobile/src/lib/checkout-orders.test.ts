import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it, vi } from 'vitest';
import {
  addressFormValues,
  addressSummary,
  attemptFor,
  cartBadgeCount,
  cartLineStep,
  cartLineWarning,
  defaultAddressId,
  defaultPaymentMethod,
  displayedQuote,
  emptyAddressForm,
  freeDeliveryShortfall,
  isValidIdempotencyKey,
  judgeAddressForm,
  combineScheduleValue,
  formatScheduleInput,
  judgeSchedule,
  scheduleDayOptions,
  schedulePresets,
  scheduleTimeOptions,
  linesFingerprint,
  mergeCartResponse,
  minOrderShortfall,
  mintIdempotencyKey,
  moneyCovers,
  moneyShortfall,
  nonEmptyCarts,
  normalizeOfferCode,
  orderFingerprint,
  parseAttempt,
  placeBlockers,
  priceChangeFingerprint,
  priceChangePending,
  quoteInputsKey,
  quoteIsFresh,
  quoteSummaryRows,
  randomUuid,
  rotateAttempt,
  selectCart,
  serializeAttempt,
  sumLineTotals,
  type Address,
  type AppConfig,
  type CartLine,
  type CartListItem,
  type CheckoutQuote,
  type QuoteInputs,
  type QuoteState,
} from './checkout';
import { ExpoPhotoPicker, loadExpoImagePickerModule } from './expo-photo-picker';
import type { Translator } from './i18n';
import {
  admittedResolutions,
  buildOrdersQuery,
  canCancel,
  claimedByItem,
  formatCoordinate,
  formatOrderDate,
  isActiveStatus,
  judgeCancelReason,
  judgeReturnForm,
  judgeReturnPhotos,
  judgeReview,
  mapsUrl,
  mergeOrdersPage,
  paidByMethodRows,
  parseQuantityInput,
  pollDelayMs,
  returnEligibility,
  reviewForOrder,
  shouldPoll,
  timelineSteps,
  uploadPutTarget,
  type CustomerOrderSummary,
  type OrderDetail,
  type OrderDetailItem,
  type ReturnDetail,
  type Review,
} from './orders';
import { photoSignature } from './photo-picker';
import { uploadReturnPhotoWith } from './return-photo-upload';

/**
 * T10.04 cart/checkout/orders logic, tested without a device (no
 * emulator in this environment): cart line stepper grid and
 * warnings, price-change acknowledgement, quote freshness/display
 * and place blockers, the idempotency-key lifecycle, address form
 * validation, order timeline/polling decisions, and
 * cancel/review/return validation mirroring the API — plus the
 * photo-picker seam against a fake module and the upload grant
 * flow against fakes.
 */

const tEn = createTranslator('en') as Translator;
const tNe = createTranslator('ne') as Translator;

function line(partial: Partial<CartLine>): CartLine {
  return {
    id: 'line-1',
    variantId: 'variant-1',
    productId: 'product-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेँडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    unit: 'kg',
    allowFractional: true,
    quantity: '1.000',
    minOrderQty: '0.250',
    qtyStep: '0.250',
    maxOrderQty: null,
    availableUnits: '10',
    inStock: true,
    stockSufficient: true,
    currentUnitPrice: '120.00',
    regularUnitPrice: '120.00',
    flashDeal: null,
    currentMrp: null,
    unitPriceAtAdd: '120.00',
    priceChanged: false,
    lineTotal: '120.00',
    imageUrl: null,
    addedAt: '2026-12-14T00:00:00.000Z',
    ...partial,
  };
}

function cart(partial: Partial<CartListItem>): CartListItem {
  const items = partial.items ?? [line({})];
  return {
    cart: {
      id: 'cart-1',
      storeId: 'store-1',
      status: 'active',
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    },
    storeId: 'store-1',
    store: {
      id: 'store-1',
      slug: 'store-one',
      nameEn: 'Store One',
      nameNe: 'पसल एक',
      logoUrl: null,
      openNow: true,
      status: 'approved',
    },
    items,
    itemCount: items.length,
    subtotal: '120.00',
    ...partial,
  };
}

function quote(partial: Partial<CheckoutQuote>): CheckoutQuote {
  return {
    storeId: 'store-1',
    cartId: 'cart-1',
    addressId: 'address-1',
    lines: [],
    subtotal: '240.00',
    discount: '0.00',
    deliveryFee: '50.00',
    deliveryDiscount: '0.00',
    packagingFee: '0.00',
    taxTotal: '0.00',
    total: '290.00',
    distanceM: 1200,
    feeSource: 'tier',
    freeDeliveryAbove: '500.00',
    minOrderAmount: '200.00',
    minOrderMet: true,
    offer: null,
    serviceable: true,
    storeOpen: true,
    reason: null,
    placeable: true,
    verdicts: [],
    ...partial,
  };
}

function config(partial: Partial<AppConfig>): AppConfig {
  return {
    minAppVersion: { android: '1.0.0', ios: '1.0.0' },
    maintenance: false,
    maintenanceMode: false,
    supportPhone: '',
    defaultLanguage: 'ne',
    codEnabled: true,
    emailVerificationEnabled: true,
    smsVerificationEnabled: false,
    whatsappVerificationEnabled: false,
    esewaEnabled: false,
    khaltiEnabled: false,
    ...partial,
  } as AppConfig;
}

describe('cart list', () => {
  it('filters empty carts, counts lines for the badge, selects requested then first', () => {
    const empty = cart({ storeId: 'store-2', items: [], itemCount: 0, subtotal: '0.00' });
    const first = cart({});
    const second = cart({
      storeId: 'store-3',
      items: [line({}), line({ id: 'line-2' })],
      itemCount: 2,
    });
    expect(nonEmptyCarts([empty, first])).toEqual([first]);
    expect(cartBadgeCount([first, second, empty])).toBe(3);
    expect(selectCart([first, second], 'store-3')).toBe(second);
    expect(selectCart([first, second], 'missing')).toBe(first);
    expect(selectCart([empty], null)).toBeNull();
  });

  it('merges mutation envelopes, drops cleared carts, signals unknown stores', () => {
    const existing = cart({});
    const updated = mergeCartResponse([existing], {
      cart: existing.cart,
      storeId: 'store-1',
      items: [line({ quantity: '2.000', lineTotal: '240.00' })],
      itemCount: 1,
      subtotal: '240.00',
    });
    expect(updated?.[0]?.subtotal).toBe('240.00');
    expect(updated?.[0]?.store).toBe(existing.store);
    expect(
      mergeCartResponse([existing], {
        cart: null,
        storeId: 'store-1',
        items: [],
        itemCount: 0,
        subtotal: '0.00',
      }),
    ).toEqual([]);
    expect(
      mergeCartResponse([existing], {
        cart: { ...existing.cart!, id: 'cart-9', storeId: 'store-9' },
        storeId: 'store-9',
        items: [line({})],
        itemCount: 1,
        subtotal: '120.00',
      }),
    ).toBeNull();
  });

  it('sums server line totals as a cross-check with BigInt paisa', () => {
    const c = cart({
      items: [line({ lineTotal: '33.33' }), line({ id: 'l2', lineTotal: '66.67' })],
      subtotal: '100.00',
    });
    expect(sumLineTotals(c)).toBe('100.00');
    expect(sumLineTotals(cart({ items: [line({ lineTotal: 'x' })] }))).toBeNull();
  });
});

describe('cart line stepper grid', () => {
  it('steps on the min/step grid within stock', () => {
    expect(cartLineStep(line({ quantity: '1.000' }))).toEqual({
      decreaseTo: '0.75',
      increaseTo: '1.25',
    });
    expect(cartLineStep(line({ quantity: '0.250' })).decreaseTo).toBeNull();
  });

  it('caps increase at max and at available stock, floored to the grid', () => {
    expect(cartLineStep(line({ quantity: '1.000', maxOrderQty: '1.100' })).increaseTo).toBeNull();
    expect(cartLineStep(line({ quantity: '0.750', availableUnits: '0.9' })).increaseTo).toBeNull();
    expect(cartLineStep(line({ quantity: '0.500', availableUnits: '0.9' })).increaseTo).toBe(
      '0.75',
    );
  });

  it('jumps a below-minimum line to the minimum and drops an over-stock line to the cap', () => {
    expect(cartLineStep(line({ quantity: '0.100' })).increaseTo).toBe('0.25');
    expect(
      cartLineStep(line({ quantity: '2.000', availableUnits: '0.9', stockSufficient: false })),
    ).toEqual({ decreaseTo: '0.75', increaseTo: null });
  });

  it('offers no decrease when stock covers less than the minimum (removal is the way out)', () => {
    expect(
      cartLineStep(line({ quantity: '1.000', availableUnits: '0.1', stockSufficient: false }))
        .decreaseTo,
    ).toBeNull();
    expect(cartLineStep(line({ quantity: '1.000', availableUnits: '0', inStock: false }))).toEqual({
      decreaseTo: null,
      increaseTo: null,
    });
  });

  it('classifies server warnings: unavailable beats stock beats price', () => {
    expect(cartLineWarning(line({}))).toBeNull();
    expect(cartLineWarning(line({ priceChanged: true }))).toBe('price-changed');
    expect(cartLineWarning(line({ stockSufficient: false, priceChanged: true }))).toBe(
      'stock-insufficient',
    );
    expect(cartLineWarning(line({ inStock: false, stockSufficient: false }))).toBe('unavailable');
  });
});

describe('price-change acknowledgement', () => {
  it('fingerprints moved lines and re-asks when a price moves again', () => {
    const changed = cart({
      items: [line({ priceChanged: true, unitPriceAtAdd: '100.00', currentUnitPrice: '120.00' })],
    });
    const fingerprint = priceChangeFingerprint(changed);
    expect(fingerprint).toBe('line-1:100.00->120.00');
    expect(priceChangePending(changed, new Set())).toBe(true);
    expect(priceChangePending(changed, new Set([fingerprint]))).toBe(false);
    const movedAgain = cart({
      items: [line({ priceChanged: true, unitPriceAtAdd: '100.00', currentUnitPrice: '130.00' })],
    });
    expect(priceChangePending(movedAgain, new Set([fingerprint]))).toBe(true);
    expect(priceChangePending(cart({}), new Set())).toBe(false);
  });
});

describe('money comparison', () => {
  it('covers/shortfall on decimal strings, never floats', () => {
    expect(moneyCovers('290.00', '290.00')).toBe(true);
    expect(moneyCovers('289.99', '290.00')).toBe(false);
    expect(moneyCovers('x', '1.00')).toBe(false);
    expect(moneyShortfall('500.00', '240.00')).toBe('260.00');
    expect(moneyShortfall('240.00', '500.00')).toBe('0.00');
    expect(moneyShortfall('x', '1.00')).toBeNull();
  });
});

describe('quote freshness and display', () => {
  const inputs: QuoteInputs = {
    storeId: 'store-1',
    cartId: 'cart-1',
    linesFingerprint: linesFingerprint(cart({})),
    addressId: 'address-1',
    offerCode: null,
    scheduledFor: null,
  };

  it('fingerprints lines by variant, quantity and current price', () => {
    expect(inputs.linesFingerprint).toBe('variant-1:1.000@120.00');
    const repriced = cart({ items: [line({ currentUnitPrice: '121.00' })] });
    expect(linesFingerprint(repriced)).not.toBe(inputs.linesFingerprint);
  });

  it('is fresh only for the exact inputs; previous shows while refreshing', () => {
    const ready: QuoteState = { status: 'ready', key: quoteInputsKey(inputs), quote: quote({}) };
    expect(quoteIsFresh(ready, inputs)).toBe(true);
    expect(quoteIsFresh(ready, { ...inputs, offerCode: 'SAVE10' })).toBe(false);
    expect(quoteIsFresh({ status: 'idle' }, inputs)).toBe(false);
    const loading: QuoteState = { status: 'loading', key: 'k', previous: quote({}) };
    expect(displayedQuote(loading)?.total).toBe('290.00');
    expect(displayedQuote({ status: 'idle' })).toBeNull();
  });

  it('normalizes offer codes', () => {
    expect(normalizeOfferCode(' save10 ')).toBe('SAVE10');
    expect(normalizeOfferCode('')).toBeNull();
    expect(normalizeOfferCode('   ')).toBeNull();
  });

  it('builds summary rows from server figures only', () => {
    const rows = quoteSummaryRows(quote({}), 'en', tEn);
    expect(rows.map((row) => row.key)).toEqual(['subtotal', 'deliveryFee', 'total']);
    expect(rows[2]?.emphasis).toBe(true);

    const discounted = quoteSummaryRows(
      quote({ discount: '24.00', deliveryDiscount: '50.00', total: '216.00' }),
      'en',
      tEn,
    );
    expect(discounted.map((row) => row.key)).toEqual([
      'subtotal',
      'discount',
      'deliveryFee',
      'deliveryDiscount',
      'total',
    ]);
    expect(discounted[2]?.value).toBe(tEn('web.checkout.freeDelivery'));

    const unpriced = quoteSummaryRows(
      quote({ deliveryFee: null, total: null, placeable: false }),
      'en',
      tEn,
    );
    expect(unpriced.map((row) => row.key)).toEqual(['subtotal']);

    const nepali = quoteSummaryRows(quote({}), 'ne', tNe);
    expect(nepali[0]?.label).toBe(tNe('order.subtotal'));
  });

  it('computes free-delivery and minimum-order gaps', () => {
    expect(freeDeliveryShortfall(quote({}))).toBe('260.00');
    expect(freeDeliveryShortfall(quote({ deliveryDiscount: '50.00' }))).toBeNull();
    expect(freeDeliveryShortfall(quote({ freeDeliveryAbove: null }))).toBeNull();
    expect(minOrderShortfall(quote({}))).toBeNull();
    expect(minOrderShortfall(quote({ minOrderMet: false, subtotal: '150.00' }))).toBe('50.00');
  });
});

describe('schedule (web parity)', () => {
  const now = new Date('2026-12-26T10:00:00');
  it('ASAP is null; later must be 30 minutes to 7 days ahead', () => {
    expect(judgeSchedule('asap', '', now)).toEqual({ ok: true, scheduledFor: null });
    expect(judgeSchedule('later', '', now)).toEqual({ ok: false, reason: 'invalid' });
    expect(judgeSchedule('later', '2026-12-26 10:15', now)).toEqual({
      ok: false,
      reason: 'too-soon',
    });
    expect(judgeSchedule('later', '2027-01-05 10:00', now)).toEqual({
      ok: false,
      reason: 'too-far',
    });
    const ok = judgeSchedule('later', '2026-12-26 12:00', now);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.scheduledFor).toBe(new Date('2026-12-26T12:00').toISOString());
  });
  it('presets all land inside the window', () => {
    for (const preset of schedulePresets(now)) {
      expect(judgeSchedule('later', preset.value, now).ok).toBe(true);
    }
    expect(schedulePresets(now).map((preset) => preset.key)).toEqual([
      'inOneHour',
      'inThreeHours',
      'tomorrowMorning',
      'tomorrowEvening',
    ]);
  });
  it('picker days run today to +6 and slots respect the window', () => {
    const days = scheduleDayOptions(now);
    expect(days).toHaveLength(7);
    expect(days[0]?.getDate()).toBe(26);
    expect(days[6]?.getDate()).toBe(1);
    // 10:00 now: today's 07/09 slots are past; 11:00 is 60 min ahead.
    expect(scheduleTimeOptions(days[0]!, now)).toEqual([
      '11:00',
      '13:00',
      '15:00',
      '17:00',
      '19:00',
      '21:00',
    ]);
    expect(scheduleTimeOptions(days[1]!, now)).toHaveLength(8);
    expect(combineScheduleValue(days[1]!, '09:00')).toBe('2026-12-27T09:00');
    for (const day of days) {
      for (const slot of scheduleTimeOptions(day, now)) {
        expect(judgeSchedule('later', combineScheduleValue(day, slot), now).ok).toBe(true);
      }
    }
  });
  it('custom field auto-formats typed digits into the judged shape', () => {
    expect(formatScheduleInput('')).toBe('');
    expect(formatScheduleInput('2026')).toBe('2026');
    expect(formatScheduleInput('20261226')).toBe('2026-12-26');
    expect(formatScheduleInput('202612261830')).toBe('2026-12-26 18:30');
    expect(formatScheduleInput('2026-12-26 18:30')).toBe('2026-12-26 18:30');
    expect(formatScheduleInput('20261226183099')).toBe('2026-12-26 18:30');
    expect(formatScheduleInput('२०२६१२२६१८३०')).toBe('2026-12-26 18:30');
  });
});

describe('place blockers', () => {
  const inputs: QuoteInputs = {
    storeId: 'store-1',
    cartId: 'cart-1',
    linesFingerprint: 'variant-1:1.000@120.00',
    addressId: 'address-1',
    offerCode: null,
    scheduledFor: null,
  };
  const ready: QuoteState = { status: 'ready', key: quoteInputsKey(inputs), quote: quote({}) };
  const base = {
    config: config({}),
    addressId: 'address-1',
    quoteState: ready,
    quoteInputs: inputs,
    priceChangePending: false,
    paymentMethod: 'cod' as const,
    walletBalance: '0.00',
    scheduleValid: true,
  };

  it('allows placing when fresh, placeable and funded', () => {
    expect(placeBlockers(base)).toEqual([]);
    expect(placeBlockers({ ...base, paymentMethod: 'wallet', walletBalance: '290.00' })).toEqual(
      [],
    );
  });

  it('names every refusal in display order', () => {
    expect(
      placeBlockers({
        ...base,
        config: config({ maintenance: true, codEnabled: false }),
        addressId: null,
        quoteState: { status: 'idle' },
        priceChangePending: true,
      }),
    ).toEqual(['maintenance', 'no-address', 'price-changed', 'quote-not-fresh', 'cod-unavailable']);
    expect(placeBlockers({ ...base, config: null })).toEqual(['config-unknown']);
    expect(
      placeBlockers({
        ...base,
        quoteState: {
          status: 'ready',
          key: quoteInputsKey(inputs),
          quote: quote({ placeable: false, verdicts: ['STORE_CLOSED'] }),
        },
      }),
    ).toEqual(['quote-verdicts']);
    expect(placeBlockers({ ...base, paymentMethod: 'wallet', walletBalance: '100.00' })).toEqual([
      'wallet-insufficient',
    ]);
    expect(placeBlockers({ ...base, paymentMethod: 'wallet', walletBalance: null })).toEqual([
      'wallet-unknown',
    ]);
  });

  it('eSewa never blocks; Khalti blocks while its config flag is off', () => {
    // eSewa is selectable like COD even before it is configured:
    // placing answers with the not-configured message instead of
    // a blocker (placeEsewaCheckout), so the button stays live.
    expect(placeBlockers({ ...base, paymentMethod: 'esewa' })).toEqual([]);
    expect(placeBlockers({ ...base, paymentMethod: 'khalti' })).toEqual(['online-unavailable']);
    expect(
      placeBlockers({ ...base, config: config({ esewaEnabled: true }), paymentMethod: 'esewa' }),
    ).toEqual([]);
    expect(
      placeBlockers({ ...base, config: config({ esewaEnabled: true }), paymentMethod: 'khalti' }),
    ).toEqual(['online-unavailable']);
    expect(
      placeBlockers({
        ...base,
        config: config({ esewaEnabled: true, khaltiEnabled: true }),
        paymentMethod: 'khalti',
      }),
    ).toEqual([]);
  });

  it('defaults to COD unless config disables it', () => {
    expect(defaultPaymentMethod(null)).toBe('cod');
    expect(defaultPaymentMethod(config({}))).toBe('cod');
    expect(defaultPaymentMethod(config({ codEnabled: false }))).toBe('wallet');
  });
});

describe('idempotency-key lifecycle', () => {
  const fingerprint = orderFingerprint({
    storeId: 'store-1',
    cartId: 'cart-1',
    lines: [{ variantId: 'variant-1', quantity: '1.000' }],
    addressId: 'address-1',
    offerCode: null,
    paymentMethod: 'cod',
    scheduledFor: null,
    deliveryInstructions: '  ring twice  ',
  });

  it('fingerprints the semantic order fields, instructions trimmed', () => {
    const same = orderFingerprint({
      storeId: 'store-1',
      cartId: 'cart-1',
      lines: [{ variantId: 'variant-1', quantity: '1.000' }],
      addressId: 'address-1',
      offerCode: null,
      paymentMethod: 'cod',
      scheduledFor: null,
      deliveryInstructions: 'ring twice',
    });
    expect(same).toBe(fingerprint);
    const different = orderFingerprint({
      storeId: 'store-1',
      cartId: 'cart-1',
      lines: [{ variantId: 'variant-1', quantity: '1.000' }],
      addressId: 'address-1',
      offerCode: null,
      paymentMethod: 'wallet',
      scheduledFor: null,
      deliveryInstructions: 'ring twice',
    });
    expect(different).not.toBe(fingerprint);
  });

  it('mints mobile- keys in the API shape; randomUuid is v4-shaped', () => {
    const key = mintIdempotencyKey(() => '123e4567-e89b-42d3-a456-426614174000');
    expect(key).toBe('mobile-123e4567-e89b-42d3-a456-426614174000');
    expect(isValidIdempotencyKey(key)).toBe(true);
    expect(isValidIdempotencyKey('short')).toBe(false);
    expect(isValidIdempotencyKey('has spaces in it......')).toBe(false);
    expect(randomUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(randomUuid()).not.toBe(randomUuid());
  });

  it('reuses the attempt for the same fingerprint, re-mints on change, rotates on conflict', () => {
    let minted = 0;
    const mint = () => `mobile-key-${++minted}-abcdefgh`;
    const first = attemptFor(null, fingerprint, mint);
    expect(attemptFor(first, fingerprint, mint)).toBe(first);
    const changed = attemptFor(first, `${fingerprint}-x`, mint);
    expect(changed.key).not.toBe(first.key);
    expect(rotateAttempt(fingerprint, mint).key).not.toBe(first.key);
    // A malformed stored key never rides again.
    expect(attemptFor({ key: 'bad', fingerprint }, fingerprint, mint).key).not.toBe('bad');
  });

  it('serializes and parses stored attempts, rejecting malformed shapes', () => {
    const attempt = { key: 'mobile-123e4567-e89b-42d3-a456-426614174000', fingerprint };
    expect(parseAttempt(serializeAttempt(attempt))).toEqual(attempt);
    expect(parseAttempt(null)).toBeNull();
    expect(parseAttempt('not json')).toBeNull();
    expect(parseAttempt('{"key":"short","fingerprint":"x"}')).toBeNull();
    expect(parseAttempt('{"key":"mobile-abcdefgh","fingerprint":""}')).toBeNull();
  });
});

describe('address form', () => {
  it('builds a create body with pin, normalized phone and null optionals', () => {
    const judgement = judgeAddressForm({
      ...emptyAddressForm,
      label: 'Home',
      addressText: '  Main road  ',
      recipientPhone: '9812345678',
      latitude: '28.6833',
      longitude: '80.6',
      wardNo: '५',
      isDefault: true,
    });
    expect(judgement.errors).toEqual([]);
    expect(judgement.body).toMatchObject({
      addressText: 'Main road',
      latitude: 28.6833,
      longitude: 80.6,
      recipientPhone: '+9779812345678',
      wardNo: 5,
      landmark: null,
      isDefault: true,
    });
  });

  it('names field errors: text, pin outside Nepal, phone, ward', () => {
    const judgement = judgeAddressForm({
      ...emptyAddressForm,
      recipientPhone: '123',
      latitude: '10',
      longitude: '80.6',
      wardNo: '99',
    });
    expect(judgement.body).toBeNull();
    expect(judgement.errors).toEqual(['addressText', 'pin', 'recipientPhone', 'wardNo']);
  });

  it('round-trips a saved address into form values and summarizes it', () => {
    const address: Address = {
      id: 'address-1',
      label: 'Home',
      recipientName: 'Asha',
      recipientPhone: '+9779812345678',
      addressText: 'Main road',
      landmark: 'Near school',
      municipality: 'Kathmandu',
      district: 'Kathmandu',
      tole: 'Hasanpur',
      wardNo: 5,
      latitude: 28.6833,
      longitude: 80.6,
      isDefault: true,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    };
    const values = addressFormValues(address);
    expect(values.wardNo).toBe('5');
    expect(judgeAddressForm(values).body).toMatchObject({ addressText: 'Main road' });
    expect(addressSummary(address)).toBe('Main road, Hasanpur, Kathmandu, Kathmandu');
    expect(defaultAddressId([address])).toBe('address-1');
    expect(defaultAddressId([])).toBeNull();
  });
});

// ---- orders ---------------------------------------------------------------------------------

function orderItem(partial: Partial<OrderDetailItem>): OrderDetailItem {
  return {
    id: 'item-1',
    variantId: 'variant-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेँडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    unit: 'kg',
    quantity: '2.000',
    quantityFulfilled: '2.000',
    unitPrice: '120.00',
    originalUnitPrice: null,
    flashDealId: null,
    flashDealQty: null,
    discountAmount: '0.00',
    lineTotal: '240.00',
    isReturnable: true,
    isRefundable: true,
    returnWindowHours: 48,
    ...partial,
  };
}

function orderDetail(partial: Partial<OrderDetail>): OrderDetail {
  return {
    id: 'order-1',
    orderNumber: '1001',
    status: 'pending',
    store: {
      id: 'store-1',
      slug: 'store-one',
      nameEn: 'Store One',
      nameNe: 'पसल एक',
      logoUrl: null,
      phone: '+9779800000000',
    },
    items: [orderItem({})],
    subtotal: '240.00',
    discount: '0.00',
    deliveryFee: '50.00',
    deliveryDiscount: '0.00',
    packagingFee: '0.00',
    taxTotal: '0.00',
    total: '290.00',
    offerId: null,
    offerCode: null,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    paymentSummary: {
      method: 'cod',
      status: 'pending',
      total: '290.00',
      paidAmount: '0.00',
      refundedAmount: '0.00',
      pendingRefundAmount: '0.00',
      netPaidAmount: '0.00',
      amountDue: '290.00',
      paidByMethod: { cod: '0.00', esewa: '0.00', khalti: '0.00', wallet: '0.00' },
    },
    delivery: {
      addressId: 'address-1',
      recipientName: 'Asha',
      recipientPhone: '+9779812345678',
      addressText: 'Main road',
      latitude: 28.6833,
      longitude: 80.6,
      distanceM: 1200,
      instructions: null,
    },
    scheduledFor: null,
    placedAt: '2026-12-14T04:00:00.000Z',
    acceptedAt: null,
    readyAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
    statusHistory: [{ fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' }],
    refunds: [],
    updatedAt: '2026-12-14T04:00:00.000Z',
    ...partial,
  };
}

describe('order list and status', () => {
  it('builds queries and merges pages without duplicates', () => {
    expect(buildOrdersQuery('all', null)).toEqual({ limit: 20 });
    expect(buildOrdersQuery('delivered', 'cursor-1', 10)).toEqual({
      status: 'delivered',
      cursor: 'cursor-1',
      limit: 10,
    });
    const summary = (id: string): CustomerOrderSummary => ({ id }) as CustomerOrderSummary;
    expect(mergeOrdersPage([summary('a')], [summary('a'), summary('b')]).map((o) => o.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('classifies active/terminal and cancel windows', () => {
    expect(isActiveStatus('picked_up')).toBe(true);
    expect(isActiveStatus('delivered')).toBe(false);
    expect(isActiveStatus('cancelled')).toBe(false);
    expect(canCancel('pending')).toBe(true);
    expect(canCancel('preparing')).toBe(true);
    expect(canCancel('ready_for_pickup')).toBe(false);
    expect(canCancel('delivered')).toBe(false);
  });

  it('formats dates in Kathmandu time and builds maps links', () => {
    expect(formatOrderDate('not-a-date', 'en')).toBe('not-a-date');
    expect(formatOrderDate('2026-12-14T04:00:00.000Z', 'en')).toContain('2026');
    expect(formatCoordinate(28.683333, 'en')).toBe('28.68333');
    expect(mapsUrl(28.6833, 80.6)).toBe(
      'https://www.google.com/maps/search/?api=1&query=28.683300,80.600000',
    );
  });
});

describe('order timeline', () => {
  it('projects upcoming steps after the current status', () => {
    const steps = timelineSteps(
      orderDetail({
        status: 'accepted',
        statusHistory: [
          { fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' },
          { fromStatus: 'pending', toStatus: 'accepted', at: '2026-12-14T04:05:00.000Z' },
        ],
      }),
    );
    expect(steps.map((s) => `${s.status}:${s.state}`)).toEqual([
      'pending:done',
      'accepted:current',
      'preparing:upcoming',
      'ready_for_pickup:upcoming',
      'rider_assigned:upcoming',
      'picked_up:upcoming',
      'delivered:upcoming',
    ]);
  });

  it('keeps repeats (dropped rider) and marks terminal states', () => {
    const steps = timelineSteps(
      orderDetail({
        status: 'delivered',
        statusHistory: [
          { fromStatus: null, toStatus: 'pending', at: '2026-12-14T04:00:00.000Z' },
          {
            fromStatus: 'ready_for_pickup',
            toStatus: 'rider_assigned',
            at: '2026-12-14T04:30:00.000Z',
          },
          {
            fromStatus: 'rider_assigned',
            toStatus: 'ready_for_pickup',
            at: '2026-12-14T04:40:00.000Z',
          },
          { fromStatus: 'picked_up', toStatus: 'delivered', at: '2026-12-14T05:00:00.000Z' },
        ],
      }),
    );
    expect(steps).toHaveLength(4);
    expect(steps[3]?.state).toBe('terminal');
    expect(timelineSteps(orderDetail({ status: 'cancelled', statusHistory: [] }))).toEqual([
      { status: 'cancelled', at: null, state: 'terminal' },
    ]);
  });
});

describe('tracking poll decision', () => {
  it('cadence: 20s early, 10s with a rider, backoff capped, Retry-After floor', () => {
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 0 })).toBe(20_000);
    expect(pollDelayMs({ status: 'picked_up', consecutiveFailures: 0 })).toBe(10_000);
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 2 })).toBe(80_000);
    expect(pollDelayMs({ status: 'pending', consecutiveFailures: 10 })).toBe(120_000);
    expect(
      pollDelayMs({ status: 'picked_up', consecutiveFailures: 0, retryAfterSeconds: 45 }),
    ).toBe(45_000);
    expect(pollDelayMs({ status: 'delivered', consecutiveFailures: 0 })).toBeNull();
    expect(pollDelayMs({ status: 'cancelled', consecutiveFailures: 0 })).toBeNull();
  });

  it('pauses in background, runs in foreground, never for terminal', () => {
    expect(shouldPoll('pending', 'active')).toBe(true);
    expect(shouldPoll('pending', 'background')).toBe(false);
    expect(shouldPoll('pending', 'inactive')).toBe(false);
    expect(shouldPoll('delivered', 'active')).toBe(false);
  });
});

describe('cancel and review validation', () => {
  it('judges cancel reasons: canned label, free text, caps', () => {
    const labelFor = (key: string) => `label-${key}`;
    expect(judgeCancelReason(null, '', labelFor)).toBeNull();
    expect(judgeCancelReason('changedMind', '', labelFor)).toBe('label-changedMind');
    expect(judgeCancelReason('other', '  wrong house  ', labelFor)).toBe('wrong house');
    expect(judgeCancelReason('other', '   ', labelFor)).toBeNull();
    expect(judgeCancelReason('other', 'x'.repeat(501), labelFor)).toBeNull();
  });

  it('judges reviews: store stars required, rider optional, comment cap', () => {
    expect(judgeReview({ storeRating: null, riderRating: null, comment: '' }).ok).toBe(false);
    expect(judgeReview({ storeRating: 6, riderRating: null, comment: '' }).ok).toBe(false);
    expect(judgeReview({ storeRating: 5, riderRating: 0, comment: '' }).ok).toBe(false);
    expect(
      judgeReview({ storeRating: 5, riderRating: null, comment: 'x'.repeat(1001) }).errorKey,
    ).toBe('reviewCommentTooLong');
    expect(judgeReview({ storeRating: 4, riderRating: 5, comment: '  fresh  ' }).body).toEqual({
      storeRating: 4,
      riderRating: 5,
      comment: 'fresh',
    });
    expect(
      judgeReview({ storeRating: 4, riderRating: null, comment: ' ' }).body?.comment,
    ).toBeNull();
  });

  it('finds the caller review for an order', () => {
    const reviews = [{ orderId: 'order-2' }, { orderId: 'order-1' }] as Review[];
    expect(reviewForOrder(reviews, 'order-1')?.orderId).toBe('order-1');
    expect(reviewForOrder(reviews, 'order-9')).toBeNull();
  });
});

describe('return validation', () => {
  const deliveredAt = '2026-12-14T05:00:00.000Z';
  const delivered = orderDetail({ status: 'delivered', deliveredAt });

  function returnDetail(partial: Partial<ReturnDetail>): ReturnDetail {
    return {
      id: 'return-1',
      orderId: 'order-1',
      orderNumber: '1001',
      storeId: 'store-1',
      customer: { id: 'user-1', fullName: 'Asha', phone: '+9779812345678' },
      status: 'requested',
      reason: 'damaged',
      resolution: 'refund',
      description: null,
      amount: '120.00',
      items: [
        {
          orderItemId: 'item-1',
          variantId: 'variant-1',
          productNameEn: 'Tomato',
          productNameNe: 'गोलभेँडा',
          variantNameEn: 'Per kg',
          variantNameNe: 'प्रति केजी',
          unit: 'kg',
          quantity: '1.000',
          quantityFulfilled: '2.000',
          unitPrice: '120.00',
          lineTotal: '240.00',
          amount: '120.00',
        },
      ],
      photos: [],
      refundId: null,
      replacementOrderId: null,
      replacementOrderNumber: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: deliveredAt,
      updatedAt: deliveredAt,
      ...partial,
    };
  }

  it('eligibility: window, policy, prior claims (rejected frees quantity)', () => {
    const now = new Date('2026-12-14T06:00:00.000Z');
    const [entry] = returnEligibility(delivered, [], now);
    expect(entry?.eligible).toBe(true);
    expect(entry?.remaining).toBe('2');
    expect(entry?.windowEndsAt).toBe('2026-12-16T05:00:00.000Z');

    const afterClaim = returnEligibility(delivered, [returnDetail({})], now);
    expect(afterClaim[0]?.remaining).toBe('1');
    const rejected = returnEligibility(delivered, [returnDetail({ status: 'rejected' })], now);
    expect(rejected[0]?.remaining).toBe('2');
    expect(claimedByItem([returnDetail({})]).get('item-1')).toBe(1000n);

    const late = returnEligibility(delivered, [], new Date('2026-12-17T05:00:00.000Z'));
    expect(late[0]?.ineligibleReason).toBe('window_closed');
    const policy = returnEligibility(
      orderDetail({
        status: 'delivered',
        deliveredAt,
        items: [orderItem({ isReturnable: false, isRefundable: false })],
      }),
      [],
      now,
    );
    expect(policy[0]?.ineligibleReason).toBe('policy');
    const notDelivered = returnEligibility(orderDetail({}), [], now);
    expect(notDelivered[0]?.ineligibleReason).toBe('not_delivered');
  });

  it('admits resolutions by frozen policy', () => {
    expect(admittedResolutions([orderItem({})])).toEqual(['refund', 'store_credit', 'replacement']);
    expect(admittedResolutions([orderItem({ isReturnable: false })])).toEqual([
      'refund',
      'store_credit',
    ]);
    expect(admittedResolutions([orderItem({ isRefundable: false })])).toEqual(['replacement']);
    expect(admittedResolutions([])).toEqual([]);
  });

  it('judges the form: selection, quantities (Devanagari ok), resolution, description', () => {
    const eligibility = returnEligibility(delivered, [], new Date('2026-12-14T06:00:00.000Z'));
    expect(
      judgeReturnForm({
        eligibility,
        selected: new Map(),
        resolution: 'refund',
        description: '',
      }).errorKey,
    ).toBe('returnNoItems');
    expect(
      judgeReturnForm({
        eligibility,
        selected: new Map([['item-1', '३']]),
        resolution: 'refund',
        description: '',
      }).errorKey,
    ).toBe('returnQuantityInvalid');
    expect(
      judgeReturnForm({
        eligibility,
        selected: new Map([['item-1', '0']]),
        resolution: 'refund',
        description: '',
      }).errorKey,
    ).toBe('returnQuantityInvalid');
    const ok = judgeReturnForm({
      eligibility,
      selected: new Map([['item-1', '१.५']]),
      resolution: 'replacement',
      description: '  squashed  ',
    });
    expect(ok.ok).toBe(true);
    expect(ok.items).toEqual([{ orderItemId: 'item-1', quantity: '1.5' }]);
    expect(parseQuantityInput('1.2345')).toBeNull();
    expect(parseQuantityInput('-1')).toBeNull();
  });

  it('judges photos: count, type, size, unknown metadata refused', () => {
    expect(judgeReturnPhotos([])).toBe(true);
    expect(judgeReturnPhotos([{ type: 'image/jpeg', size: 1024 }])).toBe(true);
    expect(judgeReturnPhotos([{ type: 'image/gif', size: 1024 }])).toBe(false);
    expect(judgeReturnPhotos([{ type: null, size: 1024 }])).toBe(false);
    expect(judgeReturnPhotos([{ type: 'image/png', size: null }])).toBe(false);
    expect(judgeReturnPhotos([{ type: 'image/png', size: 6 * 1024 * 1024 }])).toBe(false);
    expect(
      judgeReturnPhotos(Array.from({ length: 6 }, () => ({ type: 'image/png', size: 10 }))),
    ).toBe(false);
  });

  it('upload target: API-relative and same-origin keep session, presigned does not', () => {
    expect(
      uploadPutTarget({ uploadUrl: '/api/v1/me/uploads/x/content' }, 'http://localhost:4000'),
    ).toEqual({
      url: 'http://localhost:4000/api/v1/me/uploads/x/content',
      withSession: true,
    });
    expect(
      uploadPutTarget({ uploadUrl: 'https://s3.example.com/key?sig=1' }, 'http://localhost:4000')
        .withSession,
    ).toBe(false);
    expect(
      uploadPutTarget(
        { uploadUrl: 'http://localhost:4000/api/v1/me/uploads/x/content' },
        'http://localhost:4000/',
      ).withSession,
    ).toBe(true);
  });

  it('payment summary rows skip zero methods', () => {
    const summary = orderDetail({}).paymentSummary;
    expect(paidByMethodRows(summary)).toEqual([]);
    expect(
      paidByMethodRows({
        ...summary,
        paidByMethod: { cod: '290.00', esewa: '0.00', khalti: '0.00', wallet: '10.00' },
      }),
    ).toEqual([
      { method: 'cod', amount: '290.00' },
      { method: 'wallet', amount: '10.00' },
    ]);
  });
});

describe('photo picker seam', () => {
  it('reports unavailable without the package and never invents a photo', async () => {
    const picker = new ExpoPhotoPicker({ imagePicker: null });
    expect(picker.available).toBe(false);
    expect(await picker.pickFromLibrary(5)).toEqual({
      kind: 'unavailable',
      reason: 'module-missing',
    });
    expect(await picker.takePhoto()).toEqual({ kind: 'unavailable', reason: 'module-missing' });
    // The guarded require resolves to null in this environment.
    expect(loadExpoImagePickerModule()).toBeNull();
  });

  it('asks permission only inside pick calls; denial and cancel are values', async () => {
    const denied = new ExpoPhotoPicker({
      imagePicker: {
        requestMediaLibraryPermissionsAsync: vi.fn(async () => ({
          status: 'denied' as const,
          canAskAgain: false,
        })),
        requestCameraPermissionsAsync: vi.fn(async () => ({
          status: 'denied' as const,
          canAskAgain: false,
        })),
        launchImageLibraryAsync: vi.fn(async () => ({ canceled: true, assets: null })),
        launchCameraAsync: vi.fn(async () => ({ canceled: true, assets: null })),
      },
    });
    expect(await denied.pickFromLibrary(3)).toEqual({ kind: 'permission-denied' });
    expect(await denied.takePhoto()).toEqual({ kind: 'permission-denied' });

    const launch = vi.fn(async () => ({
      canceled: false,
      assets: [
        { uri: 'file:///tmp/a.jpg', mimeType: 'image/jpeg', fileSize: 2048, fileName: 'a.jpg' },
        { uri: 'file:///tmp/b.png', mimeType: null, fileSize: null, fileName: null },
      ],
    }));
    const picker = new ExpoPhotoPicker({
      imagePicker: {
        requestMediaLibraryPermissionsAsync: vi.fn(async () => ({
          status: 'granted' as const,
          canAskAgain: true,
        })),
        requestCameraPermissionsAsync: vi.fn(async () => ({
          status: 'granted' as const,
          canAskAgain: true,
        })),
        launchImageLibraryAsync: launch,
        launchCameraAsync: vi.fn(async () => ({ canceled: true, assets: null })),
      },
    });
    expect(picker.available).toBe(true);
    const outcome = await picker.pickFromLibrary(5);
    expect(outcome.kind).toBe('picked');
    if (outcome.kind === 'picked') {
      expect(outcome.photos[0]).toEqual({
        uri: 'file:///tmp/a.jpg',
        type: 'image/jpeg',
        size: 2048,
        fileName: 'a.jpg',
      });
      expect(outcome.photos[1]?.type).toBeNull();
      expect(photoSignature(outcome.photos[0]!)).toContain('file:///tmp/a.jpg');
    }
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: ['images'], selectionLimit: 5 }),
    );
    expect(await picker.takePhoto()).toEqual({ kind: 'cancelled' });
  });

  it('provider errors are values, not exceptions', async () => {
    const picker = new ExpoPhotoPicker({
      imagePicker: {
        requestMediaLibraryPermissionsAsync: vi.fn(async () => {
          throw new Error('boom');
        }),
        requestCameraPermissionsAsync: vi.fn(async () => ({
          status: 'granted' as const,
          canAskAgain: true,
        })),
        launchImageLibraryAsync: vi.fn(async () => ({ canceled: true, assets: null })),
        launchCameraAsync: vi.fn(async () => {
          throw new Error('boom');
        }),
      },
    });
    expect(await picker.pickFromLibrary(1)).toEqual({
      kind: 'unavailable',
      reason: 'provider-error',
    });
    expect(await picker.takePhoto()).toEqual({ kind: 'unavailable', reason: 'provider-error' });
  });
});

describe('return photo upload flow', () => {
  const photo = {
    uri: 'file:///tmp/a.jpg',
    type: 'image/jpeg' as const,
    size: 2048,
    fileName: 'a.jpg',
  };

  it('grant → PUT with bearer to the API target → confirm', async () => {
    const putBytes = vi.fn(async () => undefined);
    const uploadId = await uploadReturnPhotoWith(photo, {
      createUpload: vi.fn(async (body) => {
        expect(body).toEqual({
          purpose: 'return_photo',
          contentType: 'image/jpeg',
          sizeBytes: 2048,
        });
        return {
          uploadId: 'upload-1',
          uploadUrl: '/api/v1/me/uploads/upload-1/content',
          method: 'PUT' as const,
          headers: { 'Content-Type': 'image/jpeg' },
          purpose: 'return_photo' as const,
          contentType: 'image/jpeg' as const,
          sizeBytes: 2048,
          status: 'pending' as const,
          fileKey: 'return_photo/x.jpg',
          expiresAt: '2026-12-14T06:00:00.000Z',
        };
      }),
      confirmUpload: vi.fn(async (id) => ({ uploadId: id })),
      putBytes,
      apiBaseUrl: 'http://localhost:4000',
      getAccessToken: () => 'token-1',
    });
    expect(uploadId).toBe('upload-1');
    expect(putBytes).toHaveBeenCalledWith({
      url: 'http://localhost:4000/api/v1/me/uploads/upload-1/content',
      headers: { 'Content-Type': 'image/jpeg', Authorization: 'Bearer token-1' },
      photoUri: 'file:///tmp/a.jpg',
    });
  });

  it('presigned target gets no Authorization header', async () => {
    const putBytes = vi.fn(async () => undefined);
    await uploadReturnPhotoWith(photo, {
      createUpload: vi.fn(async () => ({
        uploadId: 'upload-2',
        uploadUrl: 'https://s3.example.com/key?sig=1',
        method: 'PUT' as const,
        headers: { 'Content-Type': 'image/jpeg' },
        purpose: 'return_photo' as const,
        contentType: 'image/jpeg' as const,
        sizeBytes: 2048,
        status: 'pending' as const,
        fileKey: 'return_photo/x.jpg',
        expiresAt: '2026-12-14T06:00:00.000Z',
      })),
      confirmUpload: vi.fn(async (id) => ({ uploadId: id })),
      putBytes,
      apiBaseUrl: 'http://localhost:4000',
      getAccessToken: () => 'token-1',
    });
    expect(putBytes).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'Content-Type': 'image/jpeg' } }),
    );
  });
});
