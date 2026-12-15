import { describe, expect, it } from 'vitest';
import {
  cartBadgeCount,
  cartLineStep,
  mergeCartResponse,
  moneyCovers,
  moneyShortfall,
  nonEmptyCarts,
  priceChangeFingerprint,
  priceChangePending,
  selectCart,
  sumLineTotals,
  type CartLine,
  type CartListItem,
} from './cart';

/**
 * Cart decisions (T8.05): multi-store selection/badge, mutation
 * merging, the cart-line stepper targets (including drained
 * stock), and the price-change acknowledgement fingerprint.
 */

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    id: 'item-1',
    variantId: 'variant-1',
    productId: 'product-1',
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    unit: 'kg',
    imageUrl: null,
    quantity: '1.000',
    unitPriceAtAdd: '100.00',
    currentUnitPrice: '100.00',
    regularUnitPrice: '100.00',
    flashDeal: null,
    currentMrp: null,
    priceChanged: false,
    lineTotal: '100.00',
    availableUnits: '10',
    inStock: true,
    stockSufficient: true,
    allowFractional: true,
    minOrderQty: '0.500',
    qtyStep: '0.250',
    maxOrderQty: null,
    addedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function cart(
  storeId: string,
  items: CartLine[],
  overrides: Partial<CartListItem> = {},
): CartListItem {
  return {
    cart: {
      id: `cart-${storeId}`,
      storeId,
      status: 'active',
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    },
    storeId,
    items,
    subtotal: '100.00',
    itemCount: items.length,
    store: {
      id: storeId,
      slug: `store-${storeId}`,
      nameEn: `Store ${storeId}`,
      nameNe: `पसल ${storeId}`,
      logoUrl: null,
      status: 'approved',
      openNow: true,
    },
    ...overrides,
  };
}

describe('multi-store carts', () => {
  const carts = [cart('a', [line(), line({ id: 'item-2' })]), cart('b', []), cart('c', [line()])];

  it('badge counts distinct lines across stores, never quantities', () => {
    expect(cartBadgeCount(carts)).toBe(3);
    expect(cartBadgeCount([])).toBe(0);
  });

  it('non-empty carts exclude emptied-but-active carts', () => {
    expect(nonEmptyCarts(carts).map((c) => c.storeId)).toEqual(['a', 'c']);
  });

  it('selection honours the requested store, else most recent non-empty', () => {
    expect(selectCart(carts, 'c')?.storeId).toBe('c');
    expect(selectCart(carts, 'b')?.storeId).toBe('a');
    expect(selectCart(carts, 'missing')?.storeId).toBe('a');
    expect(selectCart(carts, null)?.storeId).toBe('a');
    expect(selectCart([cart('b', [])], null)).toBeNull();
    expect(selectCart([], null)).toBeNull();
  });

  it('merge keeps the store summary and drops cleared carts', () => {
    const response = {
      cart: { ...carts[0]!.cart, updatedAt: '2026-12-14T01:00:00.000Z' },
      storeId: 'a',
      items: [line({ quantity: '2.000', lineTotal: '200.00' })],
      subtotal: '200.00',
      itemCount: 1,
    };
    const merged = mergeCartResponse(carts, response);
    expect(merged?.[0]?.subtotal).toBe('200.00');
    expect(merged?.[0]?.store.slug).toBe('store-a');
    expect(merged).toHaveLength(3);

    const cleared = mergeCartResponse(carts, {
      cart: null,
      storeId: 'a',
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    expect(cleared?.map((c) => c.storeId)).toEqual(['b', 'c']);
  });

  it('merge of an unknown store signals a refetch', () => {
    expect(
      mergeCartResponse(carts, {
        cart: {
          id: 'cart-z',
          storeId: 'z',
          status: 'active',
          createdAt: '2026-12-14T00:00:00.000Z',
          updatedAt: '2026-12-14T00:00:00.000Z',
        },
        storeId: 'z',
        items: [line()],
        subtotal: '100.00',
        itemCount: 1,
      }),
    ).toBeNull();
  });
});

describe('cartLineStep', () => {
  it('steps on the grid between min and stock', () => {
    expect(cartLineStep(line())).toEqual({ decreaseTo: '0.75', increaseTo: '1.25' });
    expect(cartLineStep(line({ quantity: '0.500' })).decreaseTo).toBeNull();
  });

  it('caps increase at max and at available stock', () => {
    expect(cartLineStep(line({ quantity: '2.000', maxOrderQty: '2.000' })).increaseTo).toBeNull();
    expect(cartLineStep(line({ quantity: '1.000', availableUnits: '1.1' })).increaseTo).toBeNull();
    // Available 1.3 rounds down to the 1.25 grid point.
    expect(cartLineStep(line({ quantity: '1.000', availableUnits: '1.3' })).increaseTo).toBe(
      '1.25',
    );
  });

  it('drained stock: decrease drops straight to the covered quantity', () => {
    const drained = line({ quantity: '2.000', availableUnits: '0.8', stockSufficient: false });
    expect(cartLineStep(drained)).toEqual({ decreaseTo: '0.75', increaseTo: null });
  });

  it('stock below the minimum leaves removal as the only way out', () => {
    const gone = line({
      quantity: '1.000',
      availableUnits: '0',
      inStock: false,
      stockSufficient: false,
    });
    expect(cartLineStep(gone)).toEqual({ decreaseTo: null, increaseTo: null });
  });

  it('a line below a raised minimum jumps to the minimum', () => {
    const raised = line({ quantity: '0.500', minOrderQty: '1.000' });
    expect(cartLineStep(raised).increaseTo).toBe('1');
    expect(cartLineStep(raised).decreaseTo).toBeNull();
  });

  it('whole-only lines step in whole units', () => {
    const pack = line({
      unit: 'pack',
      allowFractional: false,
      quantity: '2.000',
      minOrderQty: '1.000',
      qtyStep: '1.000',
      availableUnits: '5',
    });
    expect(cartLineStep(pack)).toEqual({ decreaseTo: '1', increaseTo: '3' });
  });
});

describe('price changes', () => {
  const changed = cart('a', [
    line({ priceChanged: true, currentUnitPrice: '110.00' }),
    line({ id: 'item-2' }),
  ]);

  it('fingerprint names the moved lines and prices', () => {
    expect(priceChangeFingerprint(changed)).toBe('item-1:100.00->110.00');
    expect(priceChangeFingerprint(cart('a', [line()]))).toBe('');
  });

  it('pending until that exact fingerprint is acknowledged', () => {
    expect(priceChangePending(changed, new Set())).toBe(true);
    expect(priceChangePending(changed, new Set(['item-1:100.00->110.00']))).toBe(false);
    // A further move re-arms the gate.
    const movedAgain = cart('a', [line({ priceChanged: true, currentUnitPrice: '120.00' })]);
    expect(priceChangePending(movedAgain, new Set(['item-1:100.00->110.00']))).toBe(true);
    expect(priceChangePending(cart('a', [line()]), new Set())).toBe(false);
  });
});

describe('money comparison', () => {
  it('shortfall is BigInt-exact and floored at zero', () => {
    expect(moneyShortfall('250.50', '100.25')).toBe('150.25');
    expect(moneyShortfall('100.00', '250.00')).toBe('0.00');
    expect(moneyShortfall('0.10', '0.02')).toBe('0.08');
    expect(moneyShortfall('nope', '1.00')).toBeNull();
  });

  it('covers compares paisa, not floats', () => {
    expect(moneyCovers('100.00', '100.00')).toBe(true);
    expect(moneyCovers('99.99', '100.00')).toBe(false);
    expect(moneyCovers('100.00', '99.99')).toBe(true);
  });

  it('line totals sum to the server subtotal shape', () => {
    const c = cart('a', [line({ lineTotal: '33.33' }), line({ id: 'i2', lineTotal: '66.67' })]);
    expect(sumLineTotals(c)).toBe('100.00');
  });
});
