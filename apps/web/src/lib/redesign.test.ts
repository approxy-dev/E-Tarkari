import { describe, expect, it } from 'vitest';
import type { CatalogProduct } from './catalog';
import {
  countdownLabel,
  earliestDealEnd,
  EMPTY_CATALOG_FILTERS,
  filterCatalog,
  freeDeliveryProgress,
  liveFlashDeals,
  mapDeepLink,
  packageSteps,
  paginateCatalog,
  paginationWindow,
  sortCatalog,
  type CatalogEntry,
  type FlashDeal,
} from './redesign';

function entry(
  overrides: Partial<CatalogProduct> & { storeRatingAvg?: string } = {},
): CatalogEntry {
  const { storeRatingAvg = '4.5', ...productOverrides } = overrides;
  const product = {
    id: 'p1',
    storeId: 's1',
    categoryId: 'c1',
    nameEn: 'Local Tomato',
    nameNe: 'गोलभेंडा',
    descriptionEn: null,
    descriptionNe: null,
    imageUrl: null,
    extraImageUrls: [],
    baseUnit: 'kg',
    isOrganic: false,
    inStock: true,
    minVariantPrice: '85.00',
    origin: null,
    variants: [],
    offers: [],
    ...productOverrides,
  } as CatalogProduct;
  return {
    product,
    storeId: 's1',
    storeSlug: 'fresh-tarkari-thamel',
    storeNameEn: 'Fresh Tarkari Thamel',
    storeNameNe: 'फ्रेस तरकारी ठमेल',
    storeRatingAvg,
    isFlashDeal: false,
  };
}

describe('countdownLabel', () => {
  const now = Date.parse('2026-12-15T10:00:00+05:45');
  it('formats remaining time', () => {
    expect(countdownLabel('2026-12-15T18:42:17+05:45', now)).toBe('08:42:17');
  });
  it('does not wrap multi-day deals', () => {
    expect(countdownLabel('2026-12-17T11:00:00+05:45', now)).toBe('49:00:00');
  });
  it('is null when ended or invalid', () => {
    expect(countdownLabel('2026-12-15T09:00:00+05:45', now)).toBeNull();
    expect(countdownLabel('not-a-date', now)).toBeNull();
  });
});

describe('earliestDealEnd', () => {
  it('picks the soonest live end', () => {
    const deals = [
      { endsAt: '2026-12-15T20:00:00Z' },
      { endsAt: '2026-12-15T12:00:00Z' },
      { endsAt: '2026-12-15T08:00:00Z' },
    ] as FlashDeal[];
    expect(earliestDealEnd(deals, Date.parse('2026-12-15T10:00:00Z'))).toBe('2026-12-15T12:00:00Z');
    expect(earliestDealEnd([], 0)).toBeNull();
  });
});

describe('liveFlashDeals', () => {
  it('drops expired and invalid deals, keeps live ones', () => {
    const deals = [
      { endsAt: '2026-12-15T12:00:00Z' },
      { endsAt: '2026-12-15T08:00:00Z' },
      { endsAt: 'not-a-date' },
    ] as FlashDeal[];
    expect(liveFlashDeals(deals, Date.parse('2026-12-15T10:00:00Z'))).toHaveLength(1);
  });
});

describe('catalog filter/sort/paginate', () => {
  const tomato = entry();
  const potato = entry({
    id: 'p2',
    nameEn: 'Red Potato',
    nameNe: 'रातो आलु',
    minVariantPrice: '65.00',
    isOrganic: true,
    storeRatingAvg: '4.9',
  });
  const onion = entry({
    id: 'p3',
    nameEn: 'Dry Onion',
    nameNe: 'प्याज',
    minVariantPrice: '120.00',
    inStock: false,
  });
  const all = [tomato, potato, onion];

  it('matches synonym-expanded terms (golbheda → tomato)', () => {
    const result = filterCatalog(all, {
      ...EMPTY_CATALOG_FILTERS,
      query: 'golbheda',
      expandedTerms: ['tomato'],
    });
    expect(result.map((e) => e.product.id)).toEqual(['p1']);
  });

  it('applies price, organic and stock filters', () => {
    expect(filterCatalog(all, { ...EMPTY_CATALOG_FILTERS, maxPricePaisa: 10000n }).length).toBe(2);
    expect(filterCatalog(all, { ...EMPTY_CATALOG_FILTERS, organicOnly: true }).length).toBe(1);
    expect(filterCatalog(all, { ...EMPTY_CATALOG_FILTERS, inStockOnly: true }).length).toBe(2);
  });

  it('sorts by price and rating', () => {
    expect(sortCatalog(all, 'price-asc').map((e) => e.product.id)).toEqual(['p2', 'p1', 'p3']);
    expect(sortCatalog(all, 'price-desc').map((e) => e.product.id)).toEqual(['p3', 'p1', 'p2']);
    expect(sortCatalog(all, 'rating')[0]?.product.id).toBe('p2');
  });

  it('best puts flash deals first', () => {
    const flash = { ...onion, isFlashDeal: true };
    expect(sortCatalog([tomato, flash], 'best')[0]?.product.id).toBe('p3');
  });

  it('paginates with clamping', () => {
    const page = paginateCatalog(all, 9, 2);
    expect(page.page).toBe(2);
    expect(page.pageCount).toBe(2);
    expect(page.items.length).toBe(1);
    expect(paginateCatalog([], 1, 12)).toEqual({ items: [], page: 1, pageCount: 1, total: 0 });
  });
});

describe('freeDeliveryProgress', () => {
  it('reports remaining and percent', () => {
    expect(freeDeliveryProgress('445.00', '499.00')).toEqual({
      percent: 89,
      remaining: '54.00',
      unlocked: false,
    });
  });
  it('unlocks at the threshold', () => {
    expect(freeDeliveryProgress('499.00', '499.00')?.unlocked).toBe(true);
  });
  it('is null without a threshold', () => {
    expect(freeDeliveryProgress('10.00', null)).toBeNull();
    expect(freeDeliveryProgress('10.00', '0.00')).toBeNull();
  });
});

describe('packageSteps', () => {
  it('maps the lifecycle to five steps', () => {
    expect(packageSteps('accepted')?.map((s) => s.state)).toEqual([
      'now',
      'todo',
      'todo',
      'todo',
      'todo',
    ]);
    expect(packageSteps('picked_up')?.map((s) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'now',
      'todo',
    ]);
    expect(packageSteps('delivered')?.every((s) => s.state === 'done')).toBe(true);
  });
  it('refuses failure states', () => {
    expect(packageSteps('cancelled')).toBeNull();
    expect(packageSteps('rejected')).toBeNull();
  });
});

describe('mapDeepLink', () => {
  it('builds a keyless Google Maps link', () => {
    expect(mapDeepLink(27.7154, 85.3123)).toBe(
      'https://www.google.com/maps/search/?api=1&query=27.7154,85.3123',
    );
  });
});

describe('paginationWindow (Phase G visual QA regression)', () => {
  it('marks skipped pages with an ellipsis instead of a silent gap', () => {
    expect(paginationWindow(1, 4)).toEqual([1, 2, 'ellipsis', 4]);
    expect(paginationWindow(4, 4)).toEqual([1, 'ellipsis', 3, 4]);
    expect(paginationWindow(5, 10)).toEqual([1, 'ellipsis', 4, 5, 6, 'ellipsis', 10]);
  });
  it('shows every page when the window covers them all', () => {
    expect(paginationWindow(2, 3)).toEqual([1, 2, 3]);
    expect(paginationWindow(1, 1)).toEqual([1]);
    expect(paginationWindow(1, 0)).toEqual([]);
  });
});
