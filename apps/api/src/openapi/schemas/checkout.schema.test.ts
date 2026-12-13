import { describe, expect, it } from 'vitest';
import { CheckoutQuoteRequestSchema } from './checkout.schema.js';

/**
 * Checkout quote wire shape (T4.05): exactly one selection
 * (`cartId` xor `items`) and one delivery point (`addressId` xor
 * coordinates), decimal-string quantities, strict body — the
 * shape placement (T4.07) will accept for the same selection.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const CART_ID = '77777777-7777-4777-8777-777777777777';
const ADDRESS_ID = '88888888-8888-4888-8888-888888888888';

const ITEMS = [{ variantId: VARIANT_ID, quantity: '1.500' }];
const POINT = { latitude: 28.687, longitude: 80.589 };

function rulesOf(body: unknown): string[] {
  const result = CheckoutQuoteRequestSchema.safeParse(body);
  if (result.success) return [];
  return result.error.issues.flatMap((issue) => {
    const params = (issue as { params?: { rule?: string } }).params;
    return params?.rule === undefined ? [] : [params.rule];
  });
}

describe('checkout quote schema', () => {
  it('accepts cart+address and items+coordinates, with code and schedule', () => {
    expect(
      CheckoutQuoteRequestSchema.parse({
        storeId: STORE_ID,
        cartId: CART_ID,
        addressId: ADDRESS_ID,
      }),
    ).toMatchObject({ cartId: CART_ID, addressId: ADDRESS_ID });
    expect(
      CheckoutQuoteRequestSchema.parse({
        storeId: STORE_ID,
        items: ITEMS,
        ...POINT,
        offerCode: ' FEST50 ',
        scheduledFor: '2026-12-15T10:00:00+05:45',
      }),
    ).toMatchObject({ offerCode: 'FEST50' });
  });

  it('requires exactly one of cartId and items', () => {
    expect(rulesOf({ storeId: STORE_ID, ...POINT })).toContain('cart_or_items_required');
    expect(rulesOf({ storeId: STORE_ID, cartId: CART_ID, items: ITEMS, ...POINT })).toContain(
      'cart_and_items_conflict',
    );
  });

  it('requires exactly one delivery point, coordinates as a pair', () => {
    expect(rulesOf({ storeId: STORE_ID, items: ITEMS })).toContain(
      'address_or_coordinates_required',
    );
    expect(rulesOf({ storeId: STORE_ID, items: ITEMS, addressId: ADDRESS_ID, ...POINT })).toContain(
      'address_and_coordinates_conflict',
    );
    expect(rulesOf({ storeId: STORE_ID, items: ITEMS, latitude: 28.687 })).toContain(
      'coordinates_pair',
    );
  });

  it('refuses duplicate variants, empty/oversized items and numeric quantities', () => {
    expect(rulesOf({ storeId: STORE_ID, items: [...ITEMS, ...ITEMS], ...POINT })).toContain(
      'duplicate_variant',
    );
    expect(
      CheckoutQuoteRequestSchema.safeParse({ storeId: STORE_ID, items: [], ...POINT }).success,
    ).toBe(false);
    expect(
      CheckoutQuoteRequestSchema.safeParse({
        storeId: STORE_ID,
        items: [{ variantId: VARIANT_ID, quantity: 1.5 }],
        ...POINT,
      }).success,
    ).toBe(false);
  });

  it('bounds coordinates to Nepal, trims and bounds the code, is strict', () => {
    expect(
      CheckoutQuoteRequestSchema.safeParse({
        storeId: STORE_ID,
        items: ITEMS,
        latitude: 10,
        longitude: 80.589,
      }).success,
    ).toBe(false);
    expect(
      CheckoutQuoteRequestSchema.safeParse({
        storeId: STORE_ID,
        items: ITEMS,
        ...POINT,
        offerCode: '   ',
      }).success,
    ).toBe(false);
    expect(
      CheckoutQuoteRequestSchema.safeParse({
        storeId: STORE_ID,
        items: ITEMS,
        ...POINT,
        paymentMethod: 'cod',
      }).success,
    ).toBe(false);
  });
});
