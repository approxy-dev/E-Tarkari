import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor } from '../../common/pagination/pagination.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { FavoriteRow, FavoritesRepository } from './favorites.repository.js';
import { FavoritesService, MAX_FAVORITES_PER_CUSTOMER } from './favorites.service.js';

/**
 * Favorites decisions against fakes (T4.03): lock-then-check ordering,
 * the cap arithmetic (refused for a new save, never for a repeat),
 * the live-product 404, the silent delete, and the cursor minted
 * from the last returned row at microsecond precision. The e2e suite
 * proves the same rules against real PostgreSQL; this file proves
 * the service asks for them in the right order.
 */

const CUSTOMER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: 'family-1',
};
const RIDER: AuthenticatedUser = { ...CUSTOMER, role: 'rider' };
const PRODUCT_ID = '55555555-5555-4555-8555-555555555555';
const STORE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';

function favoriteRow(overrides: Partial<FavoriteRow> = {}): FavoriteRow {
  return {
    product_id: PRODUCT_ID,
    store_id: STORE_ID,
    store_slug: 'fresh-pasal',
    store_name_en: 'Fresh Pasal',
    store_name_ne: 'ताजा पसल',
    name_en: 'Tomato',
    name_ne: 'गोलभेडा',
    image_url: 'product_image/tomato.png',
    in_stock: true,
    min_variant_price: '55.00',
    best_variant: {
      id: VARIANT_ID,
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      price: '55.00',
      mrp: '60.00',
      availableUnits: '20',
    },
    favorited_at: new Date('2026-12-14T03:04:05.123Z'),
    favorited_at_cursor: '2026-12-14T03:04:05.123456Z',
    ...overrides,
  };
}

interface Fakes {
  service: FavoritesService;
  order: string[];
  insert: ReturnType<typeof vi.fn>;
  deleteForCustomer: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    locked?: boolean;
    live?: boolean;
    exists?: boolean;
    count?: number;
    item?: FavoriteRow | null;
    rows?: FavoriteRow[];
  } = {},
): Fakes {
  const order: string[] = [];
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const insert = vi.fn(async () => {
    order.push('insert');
  });
  const deleteForCustomer = vi.fn(async () => {
    order.push('delete');
    return 1;
  });
  const list = vi.fn(async () => options.rows ?? []);
  const repo = {
    lockCustomer: async () => {
      order.push('lock');
      return options.locked ?? true;
    },
    isLiveProduct: async () => {
      order.push('live');
      return options.live ?? true;
    },
    favoriteExists: async () => {
      order.push('exists');
      return options.exists ?? false;
    },
    countForCustomer: async () => {
      order.push('count');
      return options.count ?? 0;
    },
    insert,
    findItem: async () => {
      order.push('find');
      return options.item === undefined ? favoriteRow() : options.item;
    },
    deleteForCustomer,
    list,
  } as unknown as FavoritesRepository;

  const storage = {
    publicUrl: (key: string) => `https://cdn.example/${key}`,
  } as unknown as StoragePort;

  return {
    service: new FavoritesService(db, repo, storage),
    order,
    insert,
    deleteForCustomer,
    list,
  };
}

async function expectCode(run: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`expected ${code}, but the call succeeded`);
}

describe('FavoritesService.add', () => {
  it('locks, checks liveness, counts, inserts, then answers the rendered item', async () => {
    const fakes = build();
    const item = await fakes.service.add(CUSTOMER, PRODUCT_ID);

    expect(fakes.order).toEqual(['lock', 'live', 'exists', 'count', 'insert', 'find']);
    expect(fakes.insert).toHaveBeenCalledWith(expect.anything(), CUSTOMER.id, PRODUCT_ID);
    expect(item).toEqual({
      productId: PRODUCT_ID,
      storeId: STORE_ID,
      storeSlug: 'fresh-pasal',
      storeNameEn: 'Fresh Pasal',
      storeNameNe: 'ताजा पसल',
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      imageUrl: 'https://cdn.example/product_image/tomato.png',
      minVariantPrice: '55.00',
      inStock: true,
      bestVariant: {
        id: VARIANT_ID,
        nameEn: '500 g pack',
        nameNe: '५०० ग्राम प्याक',
        unit: 'pack',
        price: '55.00',
        mrp: '60.00',
        availableUnits: '20',
      },
      favoritedAt: '2026-12-14T03:04:05.123Z',
    });
  });

  it('a repeat save inserts nothing and never counts against the cap', async () => {
    const fakes = build({ exists: true, count: MAX_FAVORITES_PER_CUSTOMER });
    const item = await fakes.service.add(CUSTOMER, PRODUCT_ID);
    expect(fakes.order).toEqual(['lock', 'live', 'exists', 'find']);
    expect(fakes.insert).not.toHaveBeenCalled();
    expect(item.productId).toBe(PRODUCT_ID);
  });

  it('refuses a new save at the cap with FAVORITE_LIMIT_REACHED', async () => {
    const fakes = build({ count: MAX_FAVORITES_PER_CUSTOMER });
    const error = await expectCode(
      fakes.service.add(CUSTOMER, PRODUCT_ID),
      'FAVORITE_LIMIT_REACHED',
    );
    expect(error.statusCode).toBe(409);
    expect(error.params).toEqual({ max: MAX_FAVORITES_PER_CUSTOMER });
    expect(fakes.insert).not.toHaveBeenCalled();
  });

  it('a non-live product is the same 404 as missing, before any count', async () => {
    const fakes = build({ live: false });
    await expectCode(fakes.service.add(CUSTOMER, PRODUCT_ID), 'NOT_FOUND');
    expect(fakes.order).toEqual(['lock', 'live']);
  });

  it('a malformed id is a 404 that never reaches the database', async () => {
    const fakes = build();
    await expectCode(fakes.service.add(CUSTOMER, 'tomato'), 'NOT_FOUND');
    expect(fakes.order).toEqual([]);
  });

  it('a dead account is a 401, and a rider is a 403 before the database', async () => {
    await expectCode(build({ locked: false }).service.add(CUSTOMER, PRODUCT_ID), 'UNAUTHORIZED');
    const fakes = build();
    await expectCode(fakes.service.add(RIDER, PRODUCT_ID), 'FORBIDDEN');
    expect(fakes.order).toEqual([]);
  });

  it('the product going non-live mid-transaction is still the one 404', async () => {
    const fakes = build({ item: null });
    await expectCode(fakes.service.add(CUSTOMER, PRODUCT_ID), 'NOT_FOUND');
  });
});

describe('FavoritesService.remove', () => {
  it('locks, then deletes only the caller’s row', async () => {
    const fakes = build();
    await fakes.service.remove(CUSTOMER, PRODUCT_ID);
    expect(fakes.order).toEqual(['lock', 'delete']);
    expect(fakes.deleteForCustomer).toHaveBeenCalledWith(
      expect.anything(),
      CUSTOMER.id,
      PRODUCT_ID,
    );
  });

  it('a malformed id is the same silent success, with no delete attempted', async () => {
    const fakes = build();
    await fakes.service.remove(CUSTOMER, 'tomato');
    expect(fakes.order).toEqual(['lock']);
    expect(fakes.deleteForCustomer).not.toHaveBeenCalled();
  });

  it('a dead account is a 401; a rider is a 403', async () => {
    await expectCode(build({ locked: false }).service.remove(CUSTOMER, PRODUCT_ID), 'UNAUTHORIZED');
    await expectCode(build().service.remove(RIDER, PRODUCT_ID), 'FORBIDDEN');
  });
});

describe('FavoritesService.list', () => {
  it('mints the cursor from the last returned row, microseconds intact', async () => {
    const rows = [
      favoriteRow({ product_id: PRODUCT_ID }),
      favoriteRow({
        product_id: VARIANT_ID,
        favorited_at_cursor: '2026-12-14T03:04:05.123000Z',
      }),
      favoriteRow({ product_id: STORE_ID }),
    ];
    const fakes = build({ rows });
    const page = await fakes.service.list(CUSTOMER, { limit: 2 });

    expect(page.items.map((item) => item.productId)).toEqual([PRODUCT_ID, VARIANT_ID]);
    expect(page.nextCursor).not.toBeNull();
    expect(decodeCursor(page.nextCursor as string, { t: 'string', id: 'string' })).toEqual({
      t: '2026-12-14T03:04:05.123000Z',
      id: VARIANT_ID,
    });
    // limit + 1 fetched; the extra row is the next-page signal.
    expect(fakes.list).toHaveBeenCalledWith(CUSTOMER.id, { cursor: null, fetchLimit: 3 });
  });

  it('a malformed cursor is a 422 before the database; a rider is a 403', async () => {
    const fakes = build();
    await expectCode(fakes.service.list(CUSTOMER, { cursor: 'garbage!!' }), 'VALIDATION_ERROR');
    expect(fakes.list).not.toHaveBeenCalled();
    await expectCode(build().service.list(RIDER, {}), 'FORBIDDEN');
  });
});
