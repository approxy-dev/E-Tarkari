import { describe, expect, it } from 'vitest';
import type { CatalogProduct } from './discovery';
import {
  countdownLabel,
  earliestDealEnd,
  EMPTY_CATALOG_FILTERS,
  filterCatalog,
  freeDeliveryProgress,
  liveFlashDeals,
  mapDeepLink,
  packageSteps,
  sortCatalog,
  type CatalogEntry,
  type FlashDeal,
} from './redesign';

const deal = (endsAt: string): FlashDeal => ({ endsAt }) as FlashDeal;

describe('flash-deal countdown', () => {
  it('formats HH:MM:SS and nulls ended/invalid deals', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(countdownLabel('2026-12-15T12:03:04Z', now)).toBe('02:03:04');
    expect(countdownLabel('2026-12-17T11:00:00Z', now)).toBe('49:00:00');
    expect(countdownLabel('2026-12-15T09:00:00Z', now)).toBeNull();
    expect(countdownLabel('not-a-date', now)).toBeNull();
  });

  it('earliest live end wins; ended deals are filtered', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    const deals = [
      deal('2026-12-15T18:00:00Z'),
      deal('2026-12-15T09:00:00Z'),
      deal('2026-12-15T12:00:00Z'),
    ];
    expect(earliestDealEnd(deals, now)).toBe('2026-12-15T12:00:00Z');
    expect(liveFlashDeals(deals, now)).toHaveLength(2);
    expect(earliestDealEnd([deal('2026-12-15T09:00:00Z')], now)).toBeNull();
  });
});

function entry(overrides: Partial<CatalogEntry> & { name?: string; price?: string }): CatalogEntry {
  const product = {
    nameEn: overrides.name ?? 'Tomato',
    nameNe: 'गोलभेंडा',
    categoryId: 'cat-1',
    minVariantPrice: overrides.price ?? '80.00',
    offers: [],
    isOrganic: false,
    inStock: true,
    variants: [{ nameEn: '1 kg', nameNe: '१ केजी' }],
  } as unknown as CatalogProduct;
  return {
    product,
    storeId: 'store-1',
    storeNameEn: 'Fresh Tarkari Thamel',
    storeNameNe: 'फ्रेस तरकारी ठमेल',
    storeRatingAvg: '4.5',
    isFlashDeal: false,
    ...overrides,
  };
}

describe('cross-store catalog', () => {
  it('synonym-expanded query matches the English catalogue name', () => {
    const entries = [entry({}), entry({ name: 'Potato', price: '60.00' })];
    const filters = { ...EMPTY_CATALOG_FILTERS, query: 'golbheda', expandedTerms: ['tomato'] };
    expect(filterCatalog(entries, filters).map((e) => e.product.nameEn)).toEqual(['Tomato']);
  });

  it('filters by price/flash/organic and sorts by price', () => {
    const entries = [
      entry({ name: 'A', price: '120.00' }),
      entry({ name: 'B', price: '50.00', isFlashDeal: true }),
    ];
    expect(
      filterCatalog(entries, { ...EMPTY_CATALOG_FILTERS, maxPricePaisa: 10000n }),
    ).toHaveLength(1);
    expect(filterCatalog(entries, { ...EMPTY_CATALOG_FILTERS, flashOnly: true })).toHaveLength(1);
    expect(sortCatalog(entries, 'price-asc').map((e) => e.product.nameEn)).toEqual(['B', 'A']);
    expect(sortCatalog(entries, 'best')[0]?.product.nameEn).toBe('B');
  });
});

describe('free-delivery progress', () => {
  it('computes percent/remaining and unlocks at the threshold', () => {
    expect(freeDeliveryProgress('250.00', '500.00')).toEqual({
      percent: 50,
      remaining: '250.00',
      unlocked: false,
    });
    expect(freeDeliveryProgress('500.00', '500.00')?.unlocked).toBe(true);
    expect(freeDeliveryProgress('10.00', null)).toBeNull();
    expect(freeDeliveryProgress('10.00', '0.00')).toBeNull();
  });
});

describe('package steps', () => {
  it('maps happy-path statuses to 5 steps; failures return null', () => {
    expect(packageSteps('pending')?.map((s) => s.state)).toEqual([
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
    expect(packageSteps('cancelled')).toBeNull();
    expect(packageSteps('failed_delivery')).toBeNull();
  });

  it('map deep-link carries the pin', () => {
    expect(mapDeepLink(27.7154, 85.3123)).toContain('query=27.7154,85.3123');
  });
});
