import { describe, expect, it } from 'vitest';
import { AddCartItemSchema, CartQuerySchema, PatchCartItemSchema } from './cart.schema.js';

/**
 * Cart wire shapes (T4.04): quantities are decimal strings, never
 * JSON numbers (roadmap §3 rule 10), bodies and queries are strict,
 * and PATCH `"0"` — the remove spelling — is a valid quantity.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';

describe('cart schemas', () => {
  it('accepts decimal-string quantities', () => {
    expect(
      AddCartItemSchema.parse({ storeId: STORE_ID, variantId: VARIANT_ID, quantity: '0.500' }),
    ).toEqual({ storeId: STORE_ID, variantId: VARIANT_ID, quantity: '0.500' });
    expect(PatchCartItemSchema.parse({ quantity: '0' })).toEqual({ quantity: '0' });
    expect(CartQuerySchema.parse({ storeId: STORE_ID })).toEqual({ storeId: STORE_ID });
  });

  it('refuses JSON numbers, signs, exponents and over-precise quantities', () => {
    for (const quantity of [0.5, '-1', '1e3', '0.0001', '12345678', '']) {
      expect(
        AddCartItemSchema.safeParse({ storeId: STORE_ID, variantId: VARIANT_ID, quantity }).success,
        String(quantity),
      ).toBe(false);
    }
  });

  it('is strict and requires the store', () => {
    expect(CartQuerySchema.safeParse({}).success).toBe(false);
    expect(CartQuerySchema.safeParse({ storeId: STORE_ID, extra: 1 }).success).toBe(false);
    expect(
      AddCartItemSchema.safeParse({
        storeId: STORE_ID,
        variantId: VARIANT_ID,
        quantity: '1',
        price: '1.00',
      }).success,
    ).toBe(false);
    expect(PatchCartItemSchema.safeParse({}).success).toBe(false);
  });
});
