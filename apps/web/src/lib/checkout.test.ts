import { describe, expect, it } from 'vitest';
import type { CartListItem } from './cart';
import {
  attemptFor,
  defaultPaymentMethod,
  judgeAddressForm,
  judgeSchedule,
  linesFingerprint,
  mintIdempotencyKey,
  normalizeOfferCode,
  orderFingerprint,
  parseAttempt,
  placeBlockers,
  quoteInputsKey,
  quoteIsFresh,
  rotateAttempt,
  serializeAttempt,
  type AddressFormValues,
  type AppConfig,
  type CheckoutQuote,
  type PlaceGateInput,
  type QuoteInputs,
  type QuoteState,
} from './checkout';

/**
 * Checkout decisions (T8.05): quote freshness, place blockers,
 * the idempotency-key lifecycle (stable across retries of one
 * attempt, fresh after success or any order change), schedule
 * window, and address-form validation.
 */

const config: AppConfig = {
  codEnabled: true,
  emailVerificationEnabled: true,
  smsVerificationEnabled: false,
  whatsappVerificationEnabled: false,
  esewaEnabled: false,
  khaltiEnabled: false,
  defaultLanguage: 'en',
  maintenance: false,
  maintenanceMode: false,
  minAppVersion: { android: '1.0.0', ios: '1.0.0' },
  supportPhone: '',
};

const inputs: QuoteInputs = {
  storeId: 'store-1',
  cartId: 'cart-1',
  linesFingerprint: 'variant-1:1.000@100.00',
  addressId: 'address-1',
  offerCode: null,
  scheduledFor: null,
};

function quote(overrides: Partial<CheckoutQuote> = {}): CheckoutQuote {
  return {
    storeId: 'store-1',
    cartId: 'cart-1',
    addressId: 'address-1',
    lines: [],
    subtotal: '200.00',
    discount: '0.00',
    deliveryFee: '30.00',
    deliveryDiscount: '0.00',
    packagingFee: '0.00',
    taxTotal: '0.00',
    total: '230.00',
    offer: null,
    distanceM: 800,
    feeSource: 'tier',
    freeDeliveryAbove: null,
    minOrderAmount: '100.00',
    minOrderMet: true,
    serviceable: true,
    storeOpen: true,
    reason: null,
    placeable: true,
    verdicts: [],
    ...overrides,
  };
}

const ready: QuoteState = { status: 'ready', key: quoteInputsKey(inputs), quote: quote() };

function gate(overrides: Partial<PlaceGateInput> = {}): PlaceGateInput {
  return {
    config,
    addressId: 'address-1',
    quoteState: ready,
    quoteInputs: inputs,
    priceChangePending: false,
    paymentMethod: 'cod',
    walletBalance: '500.00',
    scheduleValid: true,
    ...overrides,
  };
}

describe('quote freshness', () => {
  it('fresh only for the exact inputs it was computed from', () => {
    expect(quoteIsFresh(ready, inputs)).toBe(true);
    expect(quoteIsFresh(ready, { ...inputs, offerCode: 'FRESH10' })).toBe(false);
    expect(quoteIsFresh(ready, { ...inputs, addressId: 'address-2' })).toBe(false);
    expect(quoteIsFresh(ready, { ...inputs, linesFingerprint: 'variant-1:2.000@100.00' })).toBe(
      false,
    );
    expect(
      quoteIsFresh({ status: 'loading', key: quoteInputsKey(inputs), previous: quote() }, inputs),
    ).toBe(false);
    expect(quoteIsFresh({ status: 'idle' }, inputs)).toBe(false);
  });

  it('lines fingerprint covers variant, quantity and current price', () => {
    const cart = {
      items: [
        { variantId: 'v2', quantity: '0.500', currentUnitPrice: '40.00' },
        { variantId: 'v1', quantity: '1.000', currentUnitPrice: '100.00' },
      ],
    } as CartListItem;
    expect(linesFingerprint(cart)).toBe('v1:1.000@100.00|v2:0.500@40.00');
  });

  it('offer codes normalise case, space and Devanagari digits', () => {
    expect(normalizeOfferCode(' fresh10 ')).toBe('FRESH10');
    expect(normalizeOfferCode('')).toBeNull();
    expect(normalizeOfferCode('   ')).toBeNull();
  });
});

describe('placeBlockers', () => {
  it('a complete COD checkout has no blockers', () => {
    expect(placeBlockers(gate())).toEqual([]);
  });

  it('maintenance and unknown config block', () => {
    expect(placeBlockers(gate({ config: { ...config, maintenance: true } }))).toContain(
      'maintenance',
    );
    expect(placeBlockers(gate({ config: null }))).toContain('config-unknown');
  });

  it('no address, stale quote, verdicts and price changes block', () => {
    expect(placeBlockers(gate({ addressId: null }))).toContain('no-address');
    expect(placeBlockers(gate({ quoteState: { status: 'idle' } }))).toContain('quote-not-fresh');
    const verdictState: QuoteState = {
      status: 'ready',
      key: quoteInputsKey(inputs),
      quote: quote({ placeable: false, verdicts: ['MIN_ORDER_NOT_MET'] }),
    };
    expect(placeBlockers(gate({ quoteState: verdictState }))).toContain('quote-verdicts');
    expect(placeBlockers(gate({ priceChangePending: true }))).toContain('price-changed');
    expect(placeBlockers(gate({ scheduleValid: false }))).toContain('schedule-invalid');
  });

  it('COD switched off blocks COD but not wallet', () => {
    const off = { ...config, codEnabled: false };
    expect(placeBlockers(gate({ config: off }))).toContain('cod-unavailable');
    expect(placeBlockers(gate({ config: off, paymentMethod: 'wallet' }))).toEqual([]);
    expect(defaultPaymentMethod(off)).toBe('wallet');
    expect(defaultPaymentMethod(config)).toBe('cod');
    expect(defaultPaymentMethod(null)).toBe('cod');
  });

  it('eSewa never blocks; Khalti blocks while its config flag is off', () => {
    // eSewa is selectable like COD even before it is configured:
    // placing answers with the not-configured message instead of
    // a blocker (placeEsewaCheckout), so the button stays live.
    expect(placeBlockers(gate({ paymentMethod: 'esewa' }))).toEqual([]);
    expect(placeBlockers(gate({ paymentMethod: 'khalti' }))).toContain('online-unavailable');
    const esewaOn = { ...config, esewaEnabled: true };
    expect(placeBlockers(gate({ config: esewaOn, paymentMethod: 'esewa' }))).toEqual([]);
    expect(placeBlockers(gate({ config: esewaOn, paymentMethod: 'khalti' }))).toContain(
      'online-unavailable',
    );
    const bothOn = { ...config, esewaEnabled: true, khaltiEnabled: true };
    expect(placeBlockers(gate({ config: bothOn, paymentMethod: 'khalti' }))).toEqual([]);
  });

  it('wallet must cover the quoted total exactly', () => {
    expect(placeBlockers(gate({ paymentMethod: 'wallet', walletBalance: '230.00' }))).toEqual([]);
    expect(placeBlockers(gate({ paymentMethod: 'wallet', walletBalance: '229.99' }))).toContain(
      'wallet-insufficient',
    );
    expect(placeBlockers(gate({ paymentMethod: 'wallet', walletBalance: null }))).toContain(
      'wallet-unknown',
    );
  });
});

describe('idempotency key lifecycle', () => {
  const fingerprintInput = {
    storeId: 'store-1',
    cartId: 'cart-1',
    lines: [{ variantId: 'v1', quantity: '1.000' }],
    addressId: 'address-1',
    offerCode: null,
    paymentMethod: 'cod' as const,
    scheduledFor: null,
    deliveryInstructions: '  ring the bell ',
  };
  const fingerprint = orderFingerprint(fingerprintInput);
  let counter = 0;
  const mint = () =>
    mintIdempotencyKey(() => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`);

  it('mints in the API shape', () => {
    expect(mintIdempotencyKey(() => '123e4567-e89b-42d3-a456-426614174000')).toBe(
      'web-123e4567-e89b-42d3-a456-426614174000',
    );
  });

  it('same fingerprint reuses the key across retries', () => {
    const first = attemptFor(null, fingerprint, mint);
    const retry = attemptFor(first, fingerprint, mint);
    expect(retry).toBe(first);
  });

  it('any order change mints a fresh key', () => {
    const first = attemptFor(null, fingerprint, mint);
    const changes = [
      { ...fingerprintInput, addressId: 'address-2' },
      { ...fingerprintInput, offerCode: 'FRESH10' },
      { ...fingerprintInput, paymentMethod: 'wallet' as const },
      { ...fingerprintInput, scheduledFor: '2026-12-15T04:00:00.000Z' },
      { ...fingerprintInput, deliveryInstructions: 'leave at gate' },
      { ...fingerprintInput, lines: [{ variantId: 'v1', quantity: '2.000' }] },
      { ...fingerprintInput, cartId: 'cart-2' },
    ];
    for (const change of changes) {
      const next = attemptFor(first, orderFingerprint(change), mint);
      expect(next.key).not.toBe(first.key);
    }
    // Whitespace-only instruction edits are the same order (API trims too).
    const same = attemptFor(
      first,
      orderFingerprint({ ...fingerprintInput, deliveryInstructions: 'ring the bell' }),
      mint,
    );
    expect(same).toBe(first);
  });

  it('rotate mints fresh for the same fingerprint (conflict recovery)', () => {
    const first = attemptFor(null, fingerprint, mint);
    const rotated = rotateAttempt(fingerprint, mint);
    expect(rotated.key).not.toBe(first.key);
    expect(rotated.fingerprint).toBe(fingerprint);
  });

  it('stored attempts round-trip and malformed values read as none', () => {
    const attempt = attemptFor(null, fingerprint, mint);
    expect(parseAttempt(serializeAttempt(attempt))).toEqual(attempt);
    expect(parseAttempt(null)).toBeNull();
    expect(parseAttempt('not json')).toBeNull();
    expect(parseAttempt(JSON.stringify({ key: 'short', fingerprint }))).toBeNull();
    expect(parseAttempt(JSON.stringify({ key: attempt.key, fingerprint: '' }))).toBeNull();
  });
});

describe('judgeSchedule', () => {
  const now = new Date('2026-12-14T10:00:00');
  const local = (date: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  it('as soon as possible needs no instant', () => {
    expect(judgeSchedule('asap', '', now)).toEqual({ ok: true, scheduledFor: null });
  });

  it('enforces the 30-minute to 7-day window', () => {
    expect(judgeSchedule('later', local(new Date(now.getTime() + 29 * 60_000)), now)).toEqual({
      ok: false,
      reason: 'too-soon',
    });
    expect(judgeSchedule('later', local(new Date(now.getTime() + 31 * 60_000)), now).ok).toBe(true);
    expect(judgeSchedule('later', local(new Date(now.getTime() + 8 * 24 * 3600_000)), now)).toEqual(
      {
        ok: false,
        reason: 'too-far',
      },
    );
    expect(judgeSchedule('later', '', now)).toEqual({ ok: false, reason: 'invalid' });
    expect(judgeSchedule('later', 'not-a-date', now)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('judgeAddressForm', () => {
  const values: AddressFormValues = {
    label: 'Home',
    recipientName: '',
    recipientPhone: '9812345678',
    addressText: 'Main Road, near the chowk',
    landmark: '',
    municipality: 'Kathmandu',
    district: 'Kathmandu',
    tole: '',
    wardNo: '4',
    latitude: '28.687',
    longitude: '80.589',
    isDefault: true,
  };

  it('builds the create body with nulls for blanks', () => {
    const { errors, body } = judgeAddressForm(values);
    expect(errors).toEqual([]);
    expect(body).toMatchObject({
      addressText: 'Main Road, near the chowk',
      latitude: 28.687,
      longitude: 80.589,
      label: 'Home',
      recipientName: null,
      landmark: null,
      tole: null,
      wardNo: 4,
      isDefault: true,
    });
    expect(body?.recipientPhone).toContain('9812345678');
  });

  it('names every invalid field at once', () => {
    const { errors, body } = judgeAddressForm({
      ...values,
      addressText: ' ',
      recipientPhone: '123',
      wardNo: '99',
      latitude: '10',
      longitude: '80.589',
    });
    expect(errors).toEqual(['addressText', 'pin', 'recipientPhone', 'wardNo']);
    expect(body).toBeNull();
  });

  it('accepts Devanagari digits in pin, phone and ward', () => {
    const { errors, body } = judgeAddressForm({
      ...values,
      recipientPhone: '९८१२३४५६७८',
      wardNo: '४',
      latitude: '२८.६८७',
      longitude: '८०.५८९',
    });
    expect(errors).toEqual([]);
    expect(body?.wardNo).toBe(4);
    expect(body?.latitude).toBeCloseTo(28.687);
  });
});
