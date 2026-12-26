import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it, vi } from 'vitest';
import {
  bannerRoute,
  buildCatalogQuery,
  buildStoresQuery,
  catalogSignature,
  defaultVariant,
  favoritesReducer,
  filterCachedCatalog,
  filterCachedStores,
  findCategory,
  flattenCategories,
  formatCardMoney,
  formatDistance,
  showDistance,
  groupByCategory,
  initialFavoritesState,
  initialQuantity,
  lineTotal,
  mrpSavingPercent,
  nextBannerIndex,
  offerDiscountLabel,
  previousBannerIndex,
  productPriceLabel,
  productStockState,
  resolveImageUrl,
  stepQuantity,
  stepperState,
  stockLabel,
  storeCardMeta,
  totalCartLines,
  variantStockState,
  type CatalogProduct,
  type CatalogVariant,
  type CategoryTreeNode,
  type PublicBanner,
  type PublicStore,
} from './discovery';
import { ExpoLocationProvider, loadExpoLocationModule } from './expo-location-provider';
import type { Translator } from './i18n';
import {
  CITY_PRESETS,
  judgeFix,
  parseManualPin,
  parseStoredLocation,
  presetLocation,
  serializeLocation,
} from './location';

/**
 * T10.03 discovery logic, tested without a device (no emulator in
 * this environment): location validation/presets, the GPS provider
 * seam against a fake module, distance/money formatting, banner
 * link routing, catalog grouping/filter state, favorites toggle
 * reducer, price/stock display and the quantity stepper.
 */

const tEn = createTranslator('en') as Translator;
const tNe = createTranslator('ne') as Translator;
const UUID = '123e4567-e89b-12d3-a456-426614174000';

function banner(partial: Partial<PublicBanner>): PublicBanner {
  return {
    id: UUID,
    imageUrl: null,
    linkTarget: null,
    linkType: 'none',
    sortOrder: 0,
    titleEn: 'Offer',
    titleNe: 'अफर',
    ...partial,
  };
}

function variant(partial: Partial<CatalogVariant>): CatalogVariant {
  return {
    id: 'variant-1',
    productId: 'product-1',
    nameEn: 'Per kg',
    nameNe: 'प्रति केजी',
    unit: 'kg',
    price: '120.00',
    regularPrice: '120.00',
    flashDeal: null,
    mrp: null,
    baseQty: '1.000',
    minOrderQty: '0.500',
    qtyStep: '0.500',
    maxOrderQty: '10.000',
    allowFractional: true,
    isActive: true,
    sku: null,
    barcode: null,
    weightGrams: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    availableUnits: '100',
    ...partial,
  };
}

function product(partial: Partial<CatalogProduct>): CatalogProduct {
  return {
    id: 'product-1',
    storeId: 'store-1',
    categoryId: null,
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    descriptionEn: null,
    descriptionNe: null,
    imageUrl: null,
    extraImageUrls: [],
    baseUnit: 'kg',
    isOrganic: false,
    origin: null,
    inStock: true,
    minVariantPrice: '120.00',
    variants: [variant({})],
    offers: [],
    ...partial,
  };
}

function store(partial: Partial<PublicStore>): PublicStore {
  return {
    id: 'store-1',
    slug: 'store',
    nameEn: 'Fresh Store',
    nameNe: 'ताजा पसल',
    logoUrl: null,
    bannerUrl: null,
    ratingAvg: '4.50',
    ratingCount: 12,
    freeDeliveryAbove: null,
    openNow: true,
    isOpen: true,
    addressText: 'Main Road',
    district: null,
    municipality: null,
    wardNo: null,
    distanceM: null,
    serviceable: null,
    reason: null,
    fee: null,
    feeSource: null,
    minOrderAmount: '200.00',
    ...partial,
  };
}

describe('location presets and manual pin', () => {
  it('reuses the twelve admin city presets, all inside Nepal', () => {
    expect(CITY_PRESETS).toHaveLength(12);
    for (const preset of CITY_PRESETS) {
      expect(parseManualPin(String(preset.latitude), String(preset.longitude), '')).not.toBeNull();
    }
    expect(presetLocation(CITY_PRESETS[0]!, 'Kathmandu')).toEqual({
      latitude: 27.7172,
      longitude: 85.324,
      label: 'Kathmandu',
      source: 'preset',
    });
  });

  it('parses manual coordinates with Devanagari digits', () => {
    expect(parseManualPin('२८.६८७', '८०.५८९', ' Home ')).toEqual({
      latitude: 28.687,
      longitude: 80.589,
      label: 'Home',
      source: 'manual',
    });
  });

  it('rejects out-of-Nepal, blank and non-decimal input', () => {
    expect(parseManualPin('28.6139', '77.209', '')).toBeNull(); // Delhi
    expect(parseManualPin('', '80.589', '')).toBeNull();
    expect(parseManualPin('28.687', '', '')).toBeNull();
    expect(parseManualPin('0x1c', '80.589', '')).toBeNull();
    expect(parseManualPin('2.8687e1', '80.589', '')).toBeNull();
    expect(parseManualPin('abc', '80.589', '')).toBeNull();
    expect(parseManualPin('26.3', '80', '')).not.toBeNull(); // bounds inclusive
    expect(parseManualPin('30.5', '88.3', '')).not.toBeNull();
    expect(parseManualPin('30.51', '88.3', '')).toBeNull();
  });

  it('round-trips a stored pin and re-validates untrusted storage', () => {
    const pin = { latitude: 28.687, longitude: 80.589, label: 'Home', source: 'manual' as const };
    expect(parseStoredLocation(serializeLocation(pin))).toEqual(pin);
    expect(parseStoredLocation(null)).toBeNull();
    expect(parseStoredLocation('not json')).toBeNull();
    expect(
      parseStoredLocation(JSON.stringify({ latitude: 0, longitude: 0, label: 'x' })),
    ).toBeNull();
    expect(
      parseStoredLocation(JSON.stringify({ latitude: 28.687, longitude: 80.589, source: 'bogus' })),
    ).toEqual({ latitude: 28.687, longitude: 80.589, label: '', source: 'manual' });
  });

  it('judges a GPS fix against Nepal bounds', () => {
    expect(judgeFix(28.687, 80.589)).toEqual({
      kind: 'available',
      latitude: 28.687,
      longitude: 80.589,
    });
    expect(judgeFix(51.5, -0.12)).toEqual({ kind: 'outside-nepal' });
    expect(judgeFix(Number.NaN, 80.589)).toEqual({ kind: 'outside-nepal' });
  });
});

describe('expo location provider (guarded require seam)', () => {
  it('reports unavailable when the package is absent, never inventing a fix', async () => {
    expect(loadExpoLocationModule()).toBeNull();
    const provider = new ExpoLocationProvider({ location: null });
    await expect(provider.permissionStatus()).resolves.toBe('unavailable');
    await expect(provider.requestPermission()).resolves.toBe('unavailable');
    await expect(provider.currentPosition()).resolves.toEqual({
      kind: 'unavailable',
      reason: 'module-missing',
    });
  });

  it('asks permission, then returns a judged fix from a fake module', async () => {
    const fake = {
      getForegroundPermissionsAsync: vi.fn(async () => ({
        status: 'granted' as const,
        canAskAgain: true,
      })),
      requestForegroundPermissionsAsync: vi.fn(async () => ({
        status: 'granted' as const,
        canAskAgain: true,
      })),
      hasServicesEnabledAsync: vi.fn(async () => true),
      getCurrentPositionAsync: vi.fn(async () => ({
        coords: { latitude: 27.7172, longitude: 85.324, accuracy: 20 },
      })),
      Accuracy: { Balanced: 3 },
    };
    const provider = new ExpoLocationProvider({ location: fake });
    await expect(provider.requestPermission()).resolves.toBe('granted');
    await expect(provider.currentPosition()).resolves.toEqual({
      kind: 'available',
      latitude: 27.7172,
      longitude: 85.324,
    });
    expect(fake.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: 3 });
  });

  it('maps denial, services-off, timeout and provider failure to values', async () => {
    const base = {
      getForegroundPermissionsAsync: async () => ({
        status: 'granted' as const,
        canAskAgain: true,
      }),
      requestForegroundPermissionsAsync: async () => ({
        status: 'denied' as const,
        canAskAgain: false,
      }),
      hasServicesEnabledAsync: async () => true,
      getCurrentPositionAsync: async () => ({
        coords: { latitude: 27.7, longitude: 85.3, accuracy: null },
      }),
    };
    await expect(new ExpoLocationProvider({ location: base }).requestPermission()).resolves.toBe(
      'denied',
    );
    await expect(
      new ExpoLocationProvider({
        location: { ...base, hasServicesEnabledAsync: async () => false },
      }).currentPosition(),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'services-off' });
    await expect(
      new ExpoLocationProvider({
        location: {
          ...base,
          getForegroundPermissionsAsync: async () => ({
            status: 'denied' as const,
            canAskAgain: false,
          }),
        },
      }).currentPosition(),
    ).resolves.toEqual({ kind: 'permission-denied' });
    await expect(
      new ExpoLocationProvider({
        location: { ...base, getCurrentPositionAsync: () => new Promise(() => undefined) },
        timeoutMs: 5,
      }).currentPosition(),
    ).resolves.toEqual({ kind: 'timeout' });
    await expect(
      new ExpoLocationProvider({
        location: {
          ...base,
          getCurrentPositionAsync: async () => {
            throw new Error('gps exploded');
          },
        },
      }).currentPosition(),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'provider-error' });
  });
});

describe('banner link routing', () => {
  it('routes each link type to its internal screen', () => {
    expect(bannerRoute(banner({ linkType: 'store', linkTarget: UUID }))).toEqual({
      kind: 'store',
      storeId: UUID,
    });
    expect(bannerRoute(banner({ linkType: 'product', linkTarget: UUID }))).toEqual({
      kind: 'product',
      productId: UUID,
    });
    expect(bannerRoute(banner({ linkType: 'category', linkTarget: UUID }))).toEqual({
      kind: 'category',
      categoryId: UUID,
    });
    expect(bannerRoute(banner({ linkType: 'offer', linkTarget: UUID }))).toEqual({
      kind: 'offer',
      offerId: UUID,
    });
  });

  it('only external https becomes a URL; everything malformed is not a link', () => {
    expect(bannerRoute(banner({ linkType: 'url', linkTarget: 'https://example.com/x' }))).toEqual({
      kind: 'external',
      url: 'https://example.com/x',
    });
    expect(bannerRoute(banner({ linkType: 'url', linkTarget: 'http://example.com' }))).toEqual({
      kind: 'none',
    });
    expect(bannerRoute(banner({ linkType: 'url', linkTarget: 'javascript:alert(1)' }))).toEqual({
      kind: 'none',
    });
    expect(
      bannerRoute(banner({ linkType: 'url', linkTarget: 'https://user@example.com' })),
    ).toEqual({ kind: 'none' });
    expect(bannerRoute(banner({ linkType: 'store', linkTarget: 'not-a-uuid' }))).toEqual({
      kind: 'none',
    });
    expect(bannerRoute(banner({ linkType: 'product', linkTarget: null }))).toEqual({
      kind: 'none',
    });
    expect(bannerRoute(banner({ linkType: 'none', linkTarget: UUID }))).toEqual({ kind: 'none' });
  });

  it('wraps carousel indexes', () => {
    expect(nextBannerIndex(2, 3)).toBe(0);
    expect(previousBannerIndex(0, 3)).toBe(2);
    expect(nextBannerIndex(0, 0)).toBe(0);
  });
});

describe('image URL resolution', () => {
  it('absolutizes relative API URLs and refuses unsafe shapes', () => {
    expect(resolveImageUrl('/api/v1/uploads/x.png', 'http://localhost:4000')).toBe(
      'http://localhost:4000/api/v1/uploads/x.png',
    );
    expect(resolveImageUrl('https://cdn.example.com/x.png', 'http://localhost:4000')).toBe(
      'https://cdn.example.com/x.png',
    );
    expect(resolveImageUrl('//evil.example.com/x.png', 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('data:image/png;base64,xx', 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl(null, 'http://localhost:4000')).toBeNull();
    expect(resolveImageUrl('  ', 'http://localhost:4000')).toBeNull();
  });
});

describe('store list query and card meta', () => {
  it('omits empty filters and sends the pin only when set', () => {
    expect(buildStoresQuery({ location: null })).toEqual({});
    expect(
      buildStoresQuery({
        location: { latitude: 28.687, longitude: 80.589, label: '', source: 'gps' },
        query: '  fresh ',
        categoryId: UUID,
        cursor: 'abc',
        limit: 20,
      }),
    ).toEqual({
      latitude: 28.687,
      longitude: 80.589,
      query: 'fresh',
      categoryId: UUID,
      cursor: 'abc',
      limit: 20,
    });
    expect(buildStoresQuery({ location: null, query: '   ' })).toEqual({});
  });

  it('formats distance in m/km with localised digits', () => {
    expect(formatDistance(850, 'en', tEn)).toBe('850 m away');
    expect(formatDistance(1200, 'en', tEn)).toBe('1.2 km away');
    expect(formatDistance(10000, 'en', tEn)).toBe('10 km away');
    expect(formatDistance(850, 'ne', tNe)).toContain('८५०');
    // No location yet (fallback pin) or a noise-level figure: hide.
    expect(showDistance(0, false)).toBe(false);
    expect(showDistance(850, false)).toBe(false);
    expect(showDistance(null, true)).toBe(false);
    expect(showDistance(0, true)).toBe(false);
    expect(showDistance(850, true)).toBe(true);
  });

  it('explains serviceability exactly like web', () => {
    const delivers = storeCardMeta(
      store({ serviceable: true, fee: '30.00', distanceM: 500 }),
      'en',
      tEn,
      true,
    );
    expect(delivers.verdict).toBe('Delivers to your location');
    expect(delivers.feeLabel).toBe('Delivery Rs 30');
    expect(delivers.distanceLabel).toBe('500 m away');
    expect(delivers.ratingShort).toBe('4.5 (12)');

    const outOfRange = storeCardMeta(
      store({ serviceable: false, reason: 'out_of_range', fee: null }),
      'en',
      tEn,
      true,
    );
    expect(outOfRange.verdict).toContain('Too far');
    expect(outOfRange.feeLabel).toBeNull();

    const noPin = storeCardMeta(store({}), 'en', tEn, false);
    expect(noPin.verdict).toBeNull();
    expect(noPin.feeLabel).toBe('Set your location to see the delivery fee.');

    const free = storeCardMeta(
      store({ serviceable: true, fee: '0.00', freeDeliveryAbove: '1000.00' }),
      'en',
      tEn,
      true,
    );
    expect(free.feeLabel).toBe('Free delivery');
    expect(free.freeAboveLabel).toBeNull();

    const closed = storeCardMeta(
      store({ openNow: false, serviceable: false, reason: 'store_closed', fee: '30.00' }),
      'en',
      tEn,
      true,
    );
    expect(closed.open).toBe(false);
    expect(closed.verdict).toContain('Closed right now');
  });

  it('formats card money from decimal strings, paisa only when non-zero', () => {
    expect(formatCardMoney('120.00', 'en')).toBe('Rs 120');
    expect(formatCardMoney('120.50', 'en')).toBe('Rs 120.50');
    expect(formatCardMoney('1000.00', 'ne')).toContain('१');
  });
});

describe('categories and catalog filter state', () => {
  const tree: CategoryTreeNode[] = [
    {
      id: 'root-1',
      parentId: null,
      nameEn: 'Vegetables',
      nameNe: 'तरकारी',
      slug: 'vegetables',
      sortOrder: 1,
      imageUrl: null,
      children: [
        {
          id: 'leaf-1',
          parentId: 'root-1',
          nameEn: 'Leafy',
          nameNe: 'पाते',
          slug: 'leafy',
          sortOrder: 1,
          imageUrl: null,
          children: [],
        },
      ],
    },
    {
      id: 'root-2',
      parentId: null,
      nameEn: 'Fruits',
      nameNe: 'फलफूल',
      slug: 'fruits',
      sortOrder: 2,
      imageUrl: null,
      children: [],
    },
  ];

  it('finds nested categories and flattens chips with depth', () => {
    expect(findCategory(tree, 'leaf-1')?.nameEn).toBe('Leafy');
    expect(findCategory(tree, 'missing')).toBeNull();
    expect(flattenCategories(tree).map((chip) => [chip.id, chip.depth])).toEqual([
      ['root-1', 0],
      ['leaf-1', 1],
      ['root-2', 0],
    ]);
  });

  it('builds catalog queries and restart signatures', () => {
    expect(buildCatalogQuery({ query: ' golbheda ', categoryId: 'leaf-1' }, null, 20)).toEqual({
      query: 'golbheda',
      categoryId: 'leaf-1',
      limit: 20,
    });
    expect(buildCatalogQuery({ query: '', categoryId: null }, 'cursor', 20)).toEqual({
      cursor: 'cursor',
      limit: 20,
    });
    const a = catalogSignature('s1', { query: 'Tomato', categoryId: null });
    const b = catalogSignature('s1', { query: 'tomato', categoryId: null });
    const c = catalogSignature('s1', { query: 'tomato', categoryId: 'leaf-1' });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('groups by category preserving API order', () => {
    const groups = groupByCategory(
      [
        product({ id: 'p1', categoryId: 'leaf-1' }),
        product({ id: 'p2', categoryId: 'root-2' }),
        product({ id: 'p3', categoryId: 'leaf-1' }),
        product({ id: 'p4', categoryId: null }),
      ],
      tree,
    );
    expect(groups.map((group) => group.category?.id ?? null)).toEqual(['leaf-1', 'root-2', null]);
    expect(groups[0]?.products.map((item) => item.id)).toEqual(['p1', 'p3']);
  });
});

describe('price and stock display', () => {
  it('classifies variant stock unit-aware', () => {
    expect(variantStockState(variant({ availableUnits: '0' }))).toBe('out');
    expect(variantStockState(variant({ availableUnits: '2' }))).toBe('low');
    expect(variantStockState(variant({ availableUnits: '2.5' }))).toBe('in');
    expect(variantStockState(variant({ unit: 'g', availableUnits: '500' }))).toBe('low');
    expect(variantStockState(variant({ availableUnits: 'bogus' }))).toBe('out');
  });

  it('distinguishes unavailable (no variants) from out of stock', () => {
    expect(productStockState(product({ variants: [], inStock: false }))).toBe('unavailable');
    expect(
      productStockState(product({ variants: [variant({ availableUnits: '0' })], inStock: false })),
    ).toBe('out');
    expect(productStockState(product({}))).toBe('in');
    expect(stockLabel(product({ variants: [], inStock: false }), null, 'en', tEn)).toBe(
      'Not available yet',
    );
    expect(stockLabel(product({}), variant({ availableUnits: '1.5' }), 'en', tEn)).toBe(
      'Only 1.5 kg left',
    );
  });

  it('picks the first orderable variant by default', () => {
    const out = variant({ id: 'v-out', availableUnits: '0' });
    const ok = variant({ id: 'v-ok' });
    expect(defaultVariant(product({ variants: [out, ok] }))?.id).toBe('v-ok');
    expect(defaultVariant(product({ variants: [out] }))?.id).toBe('v-out');
    expect(defaultVariant(product({ variants: [] }))).toBeNull();
  });

  it('labels prices and MRP savings from decimal strings', () => {
    expect(productPriceLabel(product({}), variant({}), 'en', tEn)).toBe('Rs 120 per kg');
    expect(productPriceLabel(product({ variants: [] }), null, 'en', tEn)).toBe('from Rs 120');
    expect(
      productPriceLabel(product({ variants: [], minVariantPrice: null }), null, 'en', tEn),
    ).toBeNull();
    expect(mrpSavingPercent('80.00', '100.00')).toBe(20);
    expect(mrpSavingPercent('100.00', '100.00')).toBeNull();
    expect(mrpSavingPercent('100.00', null)).toBeNull();
  });

  it('labels offers by discount type', () => {
    const offer = {
      id: 'o1',
      code: null,
      scope: 'platform' as const,
      endsAt: '2027-01-01T00:00:00.000Z',
      titleEn: 'Sale',
      titleNe: 'सेल',
      appliesTo: 'all_products' as const,
      discountValue: '10.00',
      firstOrderOnly: false,
      minOrderAmount: '0.00',
      maxDiscountAmount: null,
    };
    expect(offerDiscountLabel({ ...offer, discountType: 'percentage' }, 'en', tEn)).toBe('10% off');
    expect(
      offerDiscountLabel(
        { ...offer, discountType: 'fixed_amount', discountValue: '20.00' },
        'en',
        tEn,
      ),
    ).toBe('Rs 20 off');
    expect(
      offerDiscountLabel(
        { ...offer, discountType: 'free_delivery', discountValue: '0.00' },
        'en',
        tEn,
      ),
    ).toBe('Free delivery offer');
  });
});

describe('quantity stepper (decimal strings, never floats)', () => {
  const rule = variant({});

  it('starts at the minimum and steps on the grid', () => {
    expect(initialQuantity(rule)).toBe('0.5');
    expect(stepQuantity(rule, '0.5', 1)).toBe('1');
    expect(stepQuantity(rule, '0.5', -1)).toBe('0.5');
    expect(stepQuantity(rule, '10', 1)).toBe('10');
  });

  it('caps at stock and max, and reports unorderable', () => {
    const scarce = variant({ availableUnits: '1.5' });
    expect(stepperState(scarce, '1.5')).toMatchObject({
      quantity: '1.5',
      canIncrease: false,
      orderable: true,
      maxQuantity: '1.5',
    });
    expect(stepperState(variant({ availableUnits: '0' }), '0.5').orderable).toBe(false);
    expect(stepperState(variant({ availableUnits: '0.25' }), '0.5').orderable).toBe(false);
  });

  it('computes line totals half-up to the paisa', () => {
    expect(lineTotal('120.00', '0.5')).toBe('60.00');
    expect(lineTotal('33.33', '0.5')).toBe('16.67');
    expect(lineTotal('bogus', '1')).toBeNull();
  });
});

describe('favorites toggle reducer', () => {
  it('loads, optimistically toggles, and rolls back on failure', () => {
    let state = favoritesReducer(initialFavoritesState, { type: 'loaded', ids: ['p1'] });
    expect(state.loaded).toBe(true);
    expect([...state.ids]).toEqual(['p1']);

    state = favoritesReducer(state, { type: 'toggle-start', productId: 'p2' });
    expect(state.ids.has('p2')).toBe(true);
    expect(state.pending.has('p2')).toBe(true);
    // Double-tap while pending is a no-op.
    expect(favoritesReducer(state, { type: 'toggle-start', productId: 'p2' })).toBe(state);

    state = favoritesReducer(state, {
      type: 'toggle-failure',
      productId: 'p2',
      favoritedBefore: false,
    });
    expect(state.ids.has('p2')).toBe(false);
    expect(state.pending.has('p2')).toBe(false);

    state = favoritesReducer(state, { type: 'toggle-start', productId: 'p1' });
    expect(state.ids.has('p1')).toBe(false);
    state = favoritesReducer(state, {
      type: 'toggle-success',
      productId: 'p1',
      favorited: false,
    });
    expect(state.ids.has('p1')).toBe(false);
    expect(state.pending.size).toBe(0);
  });

  it('sums cart lines across stores without summing quantities', () => {
    expect(totalCartLines({})).toBe(0);
    expect(totalCartLines({ s1: 2, s2: 3 })).toBe(5);
  });
});

describe('offline search over saved copies', () => {
  const store = (id: string, nameEn: string, nameNe: string, addressText: string) =>
    ({
      id,
      nameEn,
      nameNe,
      addressText,
      district: 'Kathmandu',
      municipality: 'KMC',
    }) as PublicStore;
  const product = (id: string, nameEn: string, nameNe: string, categoryId: string | null) =>
    ({
      id,
      nameEn,
      nameNe,
      categoryId,
      descriptionEn: null,
      descriptionNe: null,
    }) as CatalogProduct;

  it('filters saved stores by name/address in either language', () => {
    const stores = [
      store('s1', 'Shree Ganesh Vegetable Shop', 'श्री गणेश तरकारी पसल', 'Gongabu Bus Park'),
      store('s2', 'Fresh Mart', 'ताजा मार्ट', 'Balaju'),
    ];
    expect(filterCachedStores(stores, 'ganesh').map((s) => s.id)).toEqual(['s1']);
    expect(filterCachedStores(stores, 'गणेश').map((s) => s.id)).toEqual(['s1']);
    expect(filterCachedStores(stores, 'balaju').map((s) => s.id)).toEqual(['s2']);
    expect(filterCachedStores(stores, '')).toHaveLength(2);
    expect(filterCachedStores(stores, 'pokhara')).toEqual([]);
  });

  it('filters saved catalog by query and category', () => {
    const products = [
      product('p1', 'Tomato', 'गोलभेंडा', 'veg'),
      product('p2', 'Potato', 'आलु', 'veg'),
      product('p3', 'Milk', 'दूध', 'dairy'),
    ];
    expect(
      filterCachedCatalog(products, { query: 'tomato', categoryId: null }).map((p) => p.id),
    ).toEqual(['p1']);
    expect(
      filterCachedCatalog(products, { query: 'आलु', categoryId: null }).map((p) => p.id),
    ).toEqual(['p2']);
    expect(
      filterCachedCatalog(products, { query: '', categoryId: 'veg' }).map((p) => p.id),
    ).toEqual(['p1', 'p2']);
    expect(filterCachedCatalog(products, { query: 'milk', categoryId: 'veg' })).toEqual([]);
  });
});
