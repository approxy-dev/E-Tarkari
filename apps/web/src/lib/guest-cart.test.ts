import { describe, expect, it } from 'vitest';
import {
  addGuestLine,
  clearGuestStore,
  guestCarts,
  guestLineId,
  guestMergePlan,
  hydrateGuestLines,
  parseGuestCart,
  removeGuestLine,
  serializeGuestCart,
  setGuestLineQuantity,
  type GuestCartLine,
  type GuestCartSnapshot,
  type PublicProductDetail,
} from './guest-cart';

/**
 * Guest cart (production pass A): anonymous add/edit/remove on the
 * device, storage parsing that never invents lines, hydration that
 * re-judges price/stock, and the login merge plan.
 */

function snapshot(overrides: Partial<GuestCartSnapshot> = {}): GuestCartSnapshot {
  return {
    productNameEn: 'Tomato',
    productNameNe: 'गोलभेडा',
    variantNameEn: 'Per kg',
    variantNameNe: 'प्रति केजी',
    storeNameEn: 'Shree Ganesh Vegetable Shop',
    storeNameNe: 'श्री गणेश तरकारी पसल',
    storeSlug: 'shree-ganesh-vegetable-shop',
    storeOpenNow: true,
    unit: 'kg',
    unitPrice: '79.00',
    priceAtAdd: '79.00',
    regularPrice: '99.00',
    mrp: null,
    imageUrl: null,
    minOrderQty: '0.500',
    qtyStep: '0.250',
    maxOrderQty: null,
    availableUnits: '10',
    allowFractional: true,
    ...overrides,
  };
}

function line(overrides: Partial<GuestCartLine> = {}): GuestCartLine {
  return {
    storeId: 'store-1',
    productId: 'product-1',
    variantId: 'variant-1',
    quantity: '1',
    addedAt: '2026-12-25T00:00:00.000Z',
    snapshot: snapshot(),
    ...overrides,
  };
}

describe('guest cart storage', () => {
  it('round-trips lines through serialize/parse', () => {
    const lines = [line(), line({ variantId: 'variant-2', quantity: '0.5' })];
    expect(parseGuestCart(serializeGuestCart(lines))).toEqual(lines);
  });

  it('drops malformed entries instead of inventing a cart', () => {
    expect(parseGuestCart(null)).toEqual([]);
    expect(parseGuestCart('not json')).toEqual([]);
    expect(parseGuestCart('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([
      line(),
      { ...line({ variantId: 'variant-2' }), quantity: '0' },
      { ...line({ variantId: 'variant-3' }), quantity: 'lots' },
      { ...line({ variantId: 'variant-4' }), snapshot: { unitPrice: 'x' } },
      line(), // duplicate store+variant
    ]);
    const parsed = parseGuestCart(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.variantId).toBe('variant-1');
  });
});

describe('guest add/edit', () => {
  it('adds a new line and increments an existing one', () => {
    const first = addGuestLine([], line({ quantity: '1' }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = addGuestLine(first.lines, line({ quantity: '0.5' }));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0]?.quantity).toBe('1.5');
  });

  it('refuses adds beyond stock or max, like the server cart', () => {
    const capped = line({ quantity: '2', snapshot: snapshot({ availableUnits: '1.5' }) });
    expect(addGuestLine([], capped)).toEqual({ ok: false, reason: 'stock' });
    const maxed = line({ quantity: '1', snapshot: snapshot({ maxOrderQty: '0.75' }) });
    expect(addGuestLine([], maxed)).toEqual({ ok: false, reason: 'stock' });
    expect(addGuestLine([], line({ quantity: '0' }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('sets quantities only on valid grid targets; zero removes', () => {
    const lines = [line()];
    const id = guestLineId(lines[0] as GuestCartLine);
    expect(setGuestLineQuantity(lines, id, '1.25')?.[0]?.quantity).toBe('1.25');
    expect(setGuestLineQuantity(lines, id, '0.25')).toBeNull(); // below min
    expect(setGuestLineQuantity(lines, id, '1.1')).toBeNull(); // off step
    expect(setGuestLineQuantity(lines, id, '11')).toBeNull(); // above stock
    expect(setGuestLineQuantity(lines, id, '0')).toEqual([]);
    expect(setGuestLineQuantity(lines, 'guest:nope:nope', '1')).toBeNull();
  });

  it('removes one line and clears one store only', () => {
    const lines = [
      line(),
      line({ variantId: 'variant-2' }),
      line({ storeId: 'store-2', variantId: 'variant-3' }),
    ];
    expect(removeGuestLine(lines, guestLineId(lines[0] as GuestCartLine))).toHaveLength(2);
    const cleared = clearGuestStore(lines, 'store-1');
    expect(cleared).toHaveLength(1);
    expect(cleared[0]?.storeId).toBe('store-2');
  });
});

describe('guest carts view', () => {
  it('groups per store with half-up line totals and subtotal', () => {
    const lines = [
      line({ quantity: '1.5' }), // 79 * 1.5 = 118.50
      line({
        variantId: 'variant-2',
        quantity: '0.333',
        snapshot: snapshot({ unitPrice: '10.01', priceAtAdd: '10.01' }),
      }), // 10.01 * 0.333 = 3.33333 -> 3.33
      line({ storeId: 'store-2', variantId: 'variant-3', quantity: '2' }),
    ];
    const carts = guestCarts(lines);
    expect(carts).toHaveLength(2);
    const first = carts.find((cart) => cart.storeId === 'store-1');
    expect(first?.itemCount).toBe(2);
    expect(first?.items[0]?.lineTotal).toBe('118.50');
    expect(first?.items[1]?.lineTotal).toBe('3.33');
    expect(first?.subtotal).toBe('121.83');
    expect(first?.store.slug).toBe('shree-ganesh-vegetable-shop');
    expect(first?.items[0]?.id).toBe('guest:store-1:variant-1');
    expect(first?.items[0]?.priceChanged).toBe(false);
  });

  it('flags drained stock on the synthesized line', () => {
    const carts = guestCarts([
      line({ quantity: '2', snapshot: snapshot({ availableUnits: '1' }) }),
      line({ variantId: 'variant-2', snapshot: snapshot({ availableUnits: '0' }) }),
    ]);
    expect(carts[0]?.items[0]?.stockSufficient).toBe(false);
    expect(carts[0]?.items[0]?.inStock).toBe(true);
    expect(carts[0]?.items[1]?.inStock).toBe(false);
  });
});

describe('guest hydration + merge plan', () => {
  const product = {
    id: 'product-1',
    storeId: 'store-1',
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    imageUrl: '/img/tomato.webp',
    store: {
      id: 'store-1',
      slug: 'shree-ganesh-vegetable-shop',
      nameEn: 'Shree Ganesh Vegetable Shop',
      nameNe: 'श्री गणेश तरकारी पसल',
      logoUrl: null,
      openNow: false,
      freeDeliveryAbove: null,
      isOpen: true,
      minOrderAmount: '0.00',
      ratingAvg: '0',
      ratingCount: 0,
    },
    variants: [
      {
        id: 'variant-1',
        nameEn: 'Per kg',
        nameNe: 'प्रति केजी',
        unit: 'kg',
        price: '85.00',
        regularPrice: '99.00',
        mrp: '110.00',
        minOrderQty: '0.500',
        qtyStep: '0.250',
        maxOrderQty: null,
        availableUnits: '4',
        allowFractional: true,
      },
    ],
  } as unknown as PublicProductDetail;

  it('refreshes price/stock/store but keeps priceAtAdd', () => {
    const hydrated = hydrateGuestLines([line()], product);
    expect(hydrated[0]?.snapshot.unitPrice).toBe('85.00');
    expect(hydrated[0]?.snapshot.priceAtAdd).toBe('79.00');
    expect(hydrated[0]?.snapshot.availableUnits).toBe('4');
    expect(hydrated[0]?.snapshot.storeOpenNow).toBe(false);
    const carts = guestCarts(hydrated);
    expect(carts[0]?.items[0]?.priceChanged).toBe(true);
  });

  it('marks a vanished variant unavailable, never drops it', () => {
    const hydrated = hydrateGuestLines([line({ variantId: 'variant-gone' })], product);
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]?.snapshot.availableUnits).toBe('0');
  });

  it('merge plan replays oldest first with store/variant/quantity', () => {
    const lines = [
      line({ variantId: 'variant-2', addedAt: '2026-12-25T02:00:00.000Z', quantity: '2' }),
      line({ addedAt: '2026-12-25T01:00:00.000Z', quantity: '1' }),
    ];
    expect(guestMergePlan(lines)).toEqual([
      { storeId: 'store-1', variantId: 'variant-1', quantity: '1' },
      { storeId: 'store-1', variantId: 'variant-2', quantity: '2' },
    ]);
  });
});
