import { describe, expect, it, vi } from 'vitest';
import { decodeCursor, encodeCursor } from '../../common/pagination/pagination.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { CatalogDetailRow, CatalogRepository, CatalogRow } from './catalog.repository.js';
import { CatalogService } from './catalog.service.js';

/**
 * Catalog mapping against a fake repository (T4.02): the approved-
 * store gate, cursor minting per ordering (relevance carries the
 * rounded score), image URL derivation without storage keys, and
 * the detail's store summary. SQL behaviour — search ranking,
 * availability, offer applicability — is the e2e suite's job.
 */

const STORE_ID = '44444444-4444-4444-8444-444444444444';
const PRODUCT_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_ID = '66666666-6666-4666-8666-666666666666';

function catalogRow(overrides: Partial<CatalogRow> = {}): CatalogRow {
  return {
    id: PRODUCT_ID,
    store_id: STORE_ID,
    category_id: null,
    name_en: 'Tomato',
    name_ne: 'गोलभेडा',
    description_en: null,
    description_ne: null,
    image_url: 'product_image/tomato.png',
    extra_images: ['product_image/tomato-2.png', 'https://example.com/legacy.png', 42],
    base_unit: 'kg',
    is_organic: false,
    origin: 'Kathmandu',
    sort_order: 1,
    in_stock: true,
    min_variant_price: '55.00',
    score: '1',
    variants: [
      {
        id: OTHER_ID,
        productId: PRODUCT_ID,
        nameEn: '500 g pack',
        nameNe: '५०० ग्राम प्याक',
        unit: 'pack',
        baseQty: '0.500',
        price: '55.00',
        mrp: null,
        allowFractional: false,
        minOrderQty: '1.000',
        qtyStep: '1.000',
        maxOrderQty: '10.000',
        sku: null,
        barcode: null,
        weightGrams: 500,
        isActive: true,
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
        availableUnits: '0',
      },
    ],
    offers: [],
    ...overrides,
  };
}

function detailRow(overrides: Partial<CatalogDetailRow> = {}): CatalogDetailRow {
  return {
    ...catalogRow(),
    is_perishable: true,
    shelf_life_days: 5,
    storage_note_en: null,
    storage_note_ne: null,
    is_returnable: false,
    is_refundable: true,
    return_window_hours: 24,
    return_policy_note_en: null,
    return_policy_note_ne: null,
    attributes: { grade: 'A' },
    store_slug: 'fresh-pasal',
    store_name_en: 'Fresh Pasal',
    store_name_ne: 'ताजा पसल',
    store_logo_url: 'store_logo/logo.png',
    store_is_open: true,
    store_open_now: true,
    store_rating_avg: '4.50',
    store_rating_count: 12,
    store_min_order_amount: '200.00',
    store_free_delivery_above: null,
    ...overrides,
  };
}

const storage = {
  publicUrl: (key: string) => `https://cdn.example/${key}`,
} as unknown as StoragePort;

function makeService(repo: Partial<CatalogRepository>): CatalogService {
  return new CatalogService(repo as CatalogRepository, storage);
}

describe('CatalogService.listCatalog', () => {
  it('maps products with image URLs and no storage keys or keywords', async () => {
    const service = makeService({
      approvedStoreExists: vi.fn(async () => true),
      listCatalog: vi.fn(async () => [catalogRow()]),
    });
    const page = await service.listCatalog(STORE_ID, {});
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      nameEn: 'Tomato',
      imageUrl: 'https://cdn.example/product_image/tomato.png',
      extraImageUrls: [
        'https://cdn.example/product_image/tomato-2.png',
        'https://example.com/legacy.png',
      ],
      inStock: true,
      minVariantPrice: '55.00',
    });
    expect(page.items[0]?.variants[0]?.availableUnits).toBe('0');
    expect(page.items[0]).not.toHaveProperty('imageFileKey');
    expect(page.items[0]).not.toHaveProperty('searchKeywords');
    expect(page.items[0]).not.toHaveProperty('sortOrder');
  });

  it('a non-approved or malformed store is the same 404, cursor checked first', async () => {
    const listCatalog = vi.fn(async () => []);
    const service = makeService({
      approvedStoreExists: vi.fn(async () => false),
      listCatalog,
    });
    await expect(service.listCatalog(STORE_ID, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.listCatalog('not-an-id', {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // A garbage cursor is a 422 about the request, even for a
    // store that would 404.
    await expect(service.listCatalog(STORE_ID, { cursor: 'not-a-cursor!!' })).rejects.toMatchObject(
      { code: 'VALIDATION_ERROR' },
    );
    expect(listCatalog).not.toHaveBeenCalled();
  });

  it('mints shelf and relevance cursors from the last returned row', async () => {
    const rows = [catalogRow(), catalogRow({ id: OTHER_ID, name_en: 'Potato', sort_order: 2 })];
    const service = makeService({
      approvedStoreExists: vi.fn(async () => true),
      listCatalog: vi.fn(async () => rows),
    });
    const shelf = await service.listCatalog(STORE_ID, { limit: 1 });
    expect(
      decodeCursor(shelf.nextCursor as string, { o: 'number', n: 'string', id: 'string' }),
    ).toEqual({ o: 1, n: 'Tomato', id: PRODUCT_ID });

    const search = await service.listCatalog(STORE_ID, { query: 'tomato', limit: 1 });
    expect(
      decodeCursor(search.nextCursor as string, {
        r: 'string',
        o: 'number',
        n: 'string',
        id: 'string',
      }),
    ).toEqual({ r: '1', o: 1, n: 'Tomato', id: PRODUCT_ID });
  });

  it('a cursor replayed across orderings is a validation error', async () => {
    const service = makeService({
      approvedStoreExists: vi.fn(async () => true),
      listCatalog: vi.fn(async () => []),
    });
    const shelfCursor = encodeCursor({ o: 1, n: 'Tomato', id: PRODUCT_ID });
    await expect(
      service.listCatalog(STORE_ID, { query: 'tomato', cursor: shelfCursor }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const searchCursor = encodeCursor({ r: '1', o: 1, n: 'Tomato', id: PRODUCT_ID });
    await expect(service.listCatalog(STORE_ID, { cursor: searchCursor })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('CatalogService.getPublicProduct', () => {
  it('maps the detail with policy fields and the store summary', async () => {
    const service = makeService({ findPublicProduct: vi.fn(async () => detailRow()) });
    const detail = await service.getPublicProduct(PRODUCT_ID);
    expect(detail).toMatchObject({
      nameEn: 'Tomato',
      isRefundable: true,
      returnWindowHours: 24,
      attributes: { grade: 'A' },
      store: {
        id: STORE_ID,
        slug: 'fresh-pasal',
        nameEn: 'Fresh Pasal',
        logoUrl: 'https://cdn.example/store_logo/logo.png',
        openNow: true,
        ratingAvg: '4.50',
        minOrderAmount: '200.00',
      },
    });
    expect(detail.store).not.toHaveProperty('commissionRate');
    expect(detail.store).not.toHaveProperty('ownerId');
  });

  it('missing and malformed ids are the same 404; malformed never reaches the database', async () => {
    const findPublicProduct = vi.fn(async () => null);
    const service = makeService({ findPublicProduct });
    await expect(service.getPublicProduct(PRODUCT_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.getPublicProduct('not-an-id')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(findPublicProduct).toHaveBeenCalledTimes(1);
  });
});
