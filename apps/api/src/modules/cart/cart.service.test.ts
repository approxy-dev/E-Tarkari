import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type {
  CartRepository,
  CartVariantRow,
  CartViewRow,
  OwnedCartItemRow,
} from './cart.repository.js';
import { CartService, MAX_CART_LINES } from './cart.service.js';

/**
 * Cart decisions against fakes (T4.04): the empty envelope without a
 * write, increment-keeping-snapshot, cross-store 422 vs non-live
 * 404, the line cap, PATCH-zero removal, clear-as-abandon, and the
 * current-price totals with the priceChanged flag. The e2e suite
 * proves the same rules against real PostgreSQL.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const RIDER: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_STORE_ID = '44444444-4444-4444-8444-444444444445';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const CART_ID = '77777777-7777-4777-8777-777777777777';
const ITEM_ID = '88888888-8888-4888-8888-888888888888';

function variantRow(overrides: Partial<CartVariantRow> = {}): CartVariantRow {
  return {
    variant_id: VARIANT_ID,
    store_id: STORE_ID,
    price: '100.00',
    is_live: true,
    allow_fractional: true,
    min_order_qty: '0.500',
    qty_step: '0.250',
    max_order_qty: null,
    available_units: '10.25',
    ...overrides,
  };
}

function viewRow(overrides: Partial<CartViewRow> = {}): CartViewRow {
  return {
    cart_id: CART_ID,
    store_id: STORE_ID,
    status: 'active',
    created_at: new Date('2026-12-14T03:04:05.000Z'),
    updated_at: new Date('2026-12-14T03:04:05.000Z'),
    store_slug: 'fresh-tarkari',
    store_name_en: 'Fresh Tarkari',
    store_name_ne: 'ताजा तरकारी',
    store_logo_url: null,
    store_status: 'approved',
    store_open_now: true,
    items: [
      {
        id: ITEM_ID,
        variant_id: VARIANT_ID,
        product_id: '55555555-5555-4555-8555-555555555555',
        product_name_en: 'Tomato',
        product_name_ne: 'गोलभेडा',
        variant_name_en: 'Per kg',
        variant_name_ne: 'प्रति केजी',
        unit: 'kg',
        image_url: null,
        quantity: '1.500',
        unit_price_at_add: '90.00',
        current_unit_price: '100.00',
        regular_unit_price: '100.00',
        deal_id: null,
        deal_price: null,
        deal_ends_at: null,
        deal_remaining: null,
        current_mrp: null,
        available_units: '10.25',
        is_live: true,
        allow_fractional: true,
        min_order_qty: '0.500',
        qty_step: '0.250',
        max_order_qty: null,
        added_at: '2026-12-14T03:04:05.000Z',
      },
    ],
    ...overrides,
  };
}

function ownedItem(overrides: Partial<OwnedCartItemRow> = {}): OwnedCartItemRow {
  return {
    item_id: ITEM_ID,
    cart_id: CART_ID,
    store_id: STORE_ID,
    quantity: '1.500',
    is_live: true,
    allow_fractional: true,
    min_order_qty: '0.500',
    qty_step: '0.250',
    max_order_qty: null,
    available_units: '10.25',
    ...overrides,
  };
}

interface Fakes {
  service: CartService;
  order: string[];
  insertLine: ReturnType<typeof vi.fn>;
  setLineQuantity: ReturnType<typeof vi.fn>;
  deleteLine: ReturnType<typeof vi.fn>;
  abandonCart: ReturnType<typeof vi.fn>;
  createCart: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    locked?: boolean;
    liveStore?: boolean;
    view?: CartViewRow | null;
    views?: CartViewRow[];
    variant?: CartVariantRow | null;
    activeCartId?: string | null;
    line?: { id: string; quantity: string } | null;
    lineCount?: number;
    owned?: OwnedCartItemRow | null;
    cartStatus?: string | null;
  } = {},
): Fakes {
  const order: string[] = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const insertLine = vi.fn(async () => {
    order.push('insertLine');
  });
  const setLineQuantity = vi.fn(async () => {
    order.push('setLineQuantity');
  });
  const deleteLine = vi.fn(async () => {
    order.push('deleteLine');
  });
  const abandonCart = vi.fn(async () => {
    order.push('abandon');
  });
  const createCart = vi.fn(async () => {
    order.push('createCart');
    return CART_ID;
  });

  const repo = {
    lockCustomer: async () => {
      order.push('lock');
      return options.locked ?? true;
    },
    isLiveStore: async () => options.liveStore ?? true,
    findViewByStore: async () => (options.view === undefined ? viewRow() : options.view),
    findViewById: async () => viewRow(),
    findViewsByCustomer: async () => options.views ?? [viewRow()],
    findVariant: async () => (options.variant === undefined ? variantRow() : options.variant),
    lockActiveCart: async () =>
      options.activeCartId === undefined ? CART_ID : options.activeCartId,
    lockCartById: async () => (options.cartStatus === undefined ? 'active' : options.cartStatus),
    createCart,
    findLine: async () => (options.line === undefined ? null : options.line),
    countLines: async () => options.lineCount ?? 0,
    insertLine,
    setLineQuantity,
    deleteLine,
    findOwnedItem: async () => (options.owned === undefined ? ownedItem() : options.owned),
    touchCart: async () => {
      order.push('touch');
    },
    abandonCart,
  } as unknown as CartRepository;

  const storage = {
    publicUrl: (key: string) => `https://cdn.example/${key}`,
  } as unknown as StoragePort;

  return {
    service: new CartService(db, repo, storage),
    order,
    insertLine,
    setLineQuantity,
    deleteLine,
    abandonCart,
    createCart,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to throw');
}

describe('CartService.get', () => {
  it('answers the empty envelope for a live store with no cart, writing nothing', async () => {
    const { service, createCart } = build({ view: null });
    await expect(service.get(CUSTOMER, { storeId: STORE_ID })).resolves.toEqual({
      cart: null,
      storeId: STORE_ID,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    expect(createCart).not.toHaveBeenCalled();
  });

  it('404s a non-live store with no cart, but reads an existing cart there', async () => {
    const noCart = build({ view: null, liveStore: false });
    expect((await codeOf(noCart.service.get(CUSTOMER, { storeId: STORE_ID }))).code).toBe(
      'NOT_FOUND',
    );
    const withCart = build({ liveStore: false });
    const cart = await withCart.service.get(CUSTOMER, { storeId: STORE_ID });
    expect(cart.cart?.id).toBe(CART_ID);
  });

  it('prices lines at current price and flags the moved snapshot', async () => {
    const { service } = build();
    const cart = await service.get(CUSTOMER, { storeId: STORE_ID });
    expect(cart.subtotal).toBe('150.00');
    expect(cart.itemCount).toBe(1);
    expect(cart.items[0]).toMatchObject({
      unitPriceAtAdd: '90.00',
      currentUnitPrice: '100.00',
      priceChanged: true,
      lineTotal: '150.00',
      inStock: true,
      stockSufficient: true,
    });
  });

  it('refuses a rider before any database work', async () => {
    const { service } = build();
    expect((await codeOf(service.get(RIDER, { storeId: STORE_ID }))).code).toBe('FORBIDDEN');
  });
});

describe('CartService.addItem', () => {
  const body = { storeId: STORE_ID, variantId: VARIANT_ID, quantity: '0.500' };

  it('creates the cart lazily and snapshots the current price on first add', async () => {
    const fakes = build({ activeCartId: null });
    await fakes.service.addItem(CUSTOMER, body);
    expect(fakes.createCart).toHaveBeenCalledOnce();
    expect(fakes.insertLine).toHaveBeenCalledWith(
      expect.anything(),
      CART_ID,
      VARIANT_ID,
      '0.500',
      '100.00',
    );
    expect(fakes.order).toEqual(['lock', 'createCart', 'insertLine', 'touch']);
  });

  it('increments an existing line without touching its snapshot', async () => {
    const fakes = build({ line: { id: ITEM_ID, quantity: '1.000' } });
    await fakes.service.addItem(CUSTOMER, body);
    expect(fakes.insertLine).not.toHaveBeenCalled();
    // Quantity only: no price argument exists to refresh the snapshot with.
    expect(fakes.setLineQuantity).toHaveBeenCalledWith(expect.anything(), ITEM_ID, '1.500');
  });

  it('validates the merged quantity, not the increment alone', async () => {
    // Increment 0.250 is below the 0.500 minimum but the merged
    // 1.250 is a valid line.
    const fakes = build({ line: { id: ITEM_ID, quantity: '1.000' } });
    await fakes.service.addItem(CUSTOMER, { ...body, quantity: '0.250' });
    expect(fakes.setLineQuantity).toHaveBeenCalledWith(expect.anything(), ITEM_ID, '1.250');
    // And a merged quantity over stock is OUT_OF_STOCK.
    const over = build({
      line: { id: ITEM_ID, quantity: '10.000' },
      variant: variantRow({ available_units: '10.25' }),
    });
    const error = await codeOf(over.service.addItem(CUSTOMER, body));
    expect(error.code).toBe('OUT_OF_STOCK');
    expect(error.params).toMatchObject({ availableUnits: '10.25' });
  });

  it('a zero increment is QTY_MIN_INVALID naming the minimum', async () => {
    const fakes = build();
    const error = await codeOf(fakes.service.addItem(CUSTOMER, { ...body, quantity: '0' }));
    expect(error.code).toBe('QTY_MIN_INVALID');
    expect(error.params).toEqual({ quantity: '0.000', minOrderQty: '0.500' });
  });

  it('cross-store live variant is a 422 field error; non-live is 404', async () => {
    const cross = build({ variant: variantRow({ store_id: OTHER_STORE_ID }) });
    const crossError = await codeOf(cross.service.addItem(CUSTOMER, body));
    expect(crossError.code).toBe('VALIDATION_ERROR');
    expect(crossError.params).toEqual({
      fields: [{ field: 'variantId', rule: 'variant_store_mismatch' }],
    });

    const inactive = build({ variant: variantRow({ is_live: false }) });
    expect((await codeOf(inactive.service.addItem(CUSTOMER, body))).code).toBe('NOT_FOUND');
    const missing = build({ variant: null });
    expect((await codeOf(missing.service.addItem(CUSTOMER, body))).code).toBe('NOT_FOUND');
    const deadStore = build({ liveStore: false });
    expect((await codeOf(deadStore.service.addItem(CUSTOMER, body))).code).toBe('NOT_FOUND');
  });

  it('the cap refuses a new line but admits an increment', async () => {
    const atCap = build({ lineCount: MAX_CART_LINES });
    const error = await codeOf(atCap.service.addItem(CUSTOMER, body));
    expect(error.code).toBe('CART_LIMIT_REACHED');
    expect(error.params).toEqual({ max: MAX_CART_LINES });
    expect(atCap.insertLine).not.toHaveBeenCalled();

    const increment = build({
      lineCount: MAX_CART_LINES,
      line: { id: ITEM_ID, quantity: '1.000' },
    });
    await increment.service.addItem(CUSTOMER, body);
    expect(increment.setLineQuantity).toHaveBeenCalledOnce();
  });

  it('a dead account is 401 under the lock', async () => {
    const fakes = build({ locked: false });
    expect((await codeOf(fakes.service.addItem(CUSTOMER, body))).code).toBe('UNAUTHORIZED');
  });
});

describe('CartService.patchItem / removeItem / clear', () => {
  it('PATCH sets the quantity; PATCH "0" removes the line', async () => {
    const set = build();
    await set.service.patchItem(CUSTOMER, ITEM_ID, { quantity: '2.000' });
    expect(set.setLineQuantity).toHaveBeenCalledWith(expect.anything(), ITEM_ID, '2.000');
    expect(set.deleteLine).not.toHaveBeenCalled();

    const zero = build();
    await zero.service.patchItem(CUSTOMER, ITEM_ID, { quantity: '0' });
    expect(zero.deleteLine).toHaveBeenCalledWith(expect.anything(), ITEM_ID);
    expect(zero.setLineQuantity).not.toHaveBeenCalled();
  });

  it('PATCH of a non-live line skips stock but keeps min/step', async () => {
    const fakes = build({ owned: ownedItem({ is_live: false, available_units: '0' }) });
    await fakes.service.patchItem(CUSTOMER, ITEM_ID, { quantity: '2.000' });
    expect(fakes.setLineQuantity).toHaveBeenCalledOnce();
    const belowMin = build({ owned: ownedItem({ is_live: false, available_units: '0' }) });
    expect(
      (await codeOf(belowMin.service.patchItem(CUSTOMER, ITEM_ID, { quantity: '0.250' }))).code,
    ).toBe('QTY_MIN_INVALID');
  });

  it('unknown, foreign and malformed item ids are the one 404', async () => {
    const missing = build({ owned: null });
    expect(
      (await codeOf(missing.service.patchItem(CUSTOMER, ITEM_ID, { quantity: '1' }))).code,
    ).toBe('NOT_FOUND');
    expect((await codeOf(missing.service.removeItem(CUSTOMER, ITEM_ID))).code).toBe('NOT_FOUND');
    const malformed = build();
    expect((await codeOf(malformed.service.removeItem(CUSTOMER, 'nope'))).code).toBe('NOT_FOUND');
    const abandoned = build({ cartStatus: 'abandoned' });
    expect((await codeOf(abandoned.service.removeItem(CUSTOMER, ITEM_ID))).code).toBe('NOT_FOUND');
  });

  it('clear abandons the active cart and answers empty; no cart is the same', async () => {
    const fakes = build();
    await expect(fakes.service.clear(CUSTOMER, { storeId: STORE_ID })).resolves.toEqual({
      cart: null,
      storeId: STORE_ID,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    expect(fakes.abandonCart).toHaveBeenCalledWith(expect.anything(), CART_ID);

    const none = build({ activeCartId: null });
    await none.service.clear(CUSTOMER, { storeId: STORE_ID });
    expect(none.abandonCart).not.toHaveBeenCalled();
  });
});

describe('CartService reorder mechanics (T5.07)', () => {
  const client = { query: async () => ({ rows: [], rowCount: 0 }) } as never;

  it('abandons the existing cart, inserts staggered snapshot lines, answers the view', async () => {
    const fakes = build();
    const otherVariant = '66666666-6666-4666-8666-666666666667';
    const result = await fakes.service.replaceWithReorderLines(client, CUSTOMER.id, STORE_ID, [
      { variantId: VARIANT_ID, quantity: '2.000', unitPriceAtAdd: '90.00' },
      { variantId: otherVariant, quantity: '1.000', unitPriceAtAdd: '40.00' },
    ]);
    expect(result.replacedCartId).toBe(CART_ID);
    expect(fakes.abandonCart).toHaveBeenCalledWith(expect.anything(), CART_ID);
    expect(fakes.createCart).toHaveBeenCalledOnce();
    // Snapshot prices ride in (the priceChanged baseline) and the
    // stagger preserves source line order in the view.
    expect(fakes.insertLine).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      CART_ID,
      VARIANT_ID,
      '2.000',
      '90.00',
      0,
    );
    expect(fakes.insertLine).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      CART_ID,
      otherVariant,
      '1.000',
      '40.00',
      1,
    );
    expect(fakes.order).toEqual(['abandon', 'createCart', 'insertLine', 'insertLine', 'touch']);
    expect(result.cart.cart?.id).toBe(CART_ID);
  });

  it('with no existing cart replaces nothing; currentEnvelope reads without writing', async () => {
    const fresh = build({ activeCartId: null });
    const result = await fresh.service.replaceWithReorderLines(client, CUSTOMER.id, STORE_ID, [
      { variantId: VARIANT_ID, quantity: '1.000', unitPriceAtAdd: '90.00' },
    ]);
    expect(result.replacedCartId).toBeNull();
    expect(fresh.abandonCart).not.toHaveBeenCalled();

    const none = build({ view: null });
    await expect(none.service.currentEnvelope(client, CUSTOMER.id, STORE_ID)).resolves.toEqual({
      cart: null,
      storeId: STORE_ID,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    const existing = build();
    const envelope = await existing.service.currentEnvelope(client, CUSTOMER.id, STORE_ID);
    expect(envelope.cart?.id).toBe(CART_ID);
    expect(existing.createCart).not.toHaveBeenCalled();
    expect(existing.abandonCart).not.toHaveBeenCalled();
  });
});

describe('CartService.list (T8.05)', () => {
  it('lists every active cart with its store summary', async () => {
    const other = viewRow({
      cart_id: '77777777-7777-4777-8777-777777777778',
      store_id: OTHER_STORE_ID,
      store_slug: 'second-store',
      store_name_en: 'Second Store',
      store_status: 'suspended',
      store_open_now: false,
      items: [],
    });
    const { service } = build({ views: [viewRow(), other] });
    const result = await service.list(CUSTOMER);
    expect(result.carts).toHaveLength(2);
    expect(result.carts[0]?.store).toEqual({
      id: STORE_ID,
      slug: 'fresh-tarkari',
      nameEn: 'Fresh Tarkari',
      nameNe: 'ताजा तरकारी',
      logoUrl: null,
      status: 'approved',
      openNow: true,
    });
    expect(result.carts[0]?.subtotal).toBe('150.00');
    // An empty cart at a suspended store stays listed and clearable.
    expect(result.carts[1]?.items).toEqual([]);
    expect(result.carts[1]?.store.status).toBe('suspended');
    expect(result.carts[1]?.cart.id).toBe(other.cart_id);
  });

  it('answers an empty list and refuses non-customers', async () => {
    const { service } = build({ views: [] });
    await expect(service.list(CUSTOMER)).resolves.toEqual({ carts: [] });
    expect((await codeOf(service.list(RIDER))).code).toBe('FORBIDDEN');
  });
});
