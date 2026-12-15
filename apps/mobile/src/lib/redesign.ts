import type { ApiSchema } from '@etarkari/shared/api-types';
import { moneyToPaisa, type CatalogProduct } from './discovery';

/**
 * Redesign Phase E pure logic for the E-Tarkari customer app:
 * home-feed shapes, flash-deal countdown, cross-store catalog
 * filtering/sorting, free-delivery progress and the Daraz-style
 * 5-step package timeline. Mirrors web Phase C (`apps/web/src/lib/
 * redesign.ts`) so both surfaces judge deals/packages identically;
 * kept out of components so every rule is unit-testable.
 */

export type HomeFeed = ApiSchema<'HomeFeed'>;
export type FeedProduct = HomeFeed['justForYou'][number];
export type FlashDeal = HomeFeed['flashDeals'][number];
export type FeedStore = HomeFeed['nearbyStores'][number];
export type FeedCategory = HomeFeed['categories'][number];
export type SearchSuggestions = ApiSchema<'SearchSuggestions'>;

/** Kathmandu pilot centre (Thamel) — the feed default pin. */
export const KATHMANDU_PIN = { latitude: 27.7154, longitude: 85.3123 } as const;

/**
 * Remaining flash-deal time as `HH:MM:SS`, or null once ended/invalid.
 * Hours are not capped at 24: a multi-day deal reads `49:00:00`.
 */
export function countdownLabel(endsAt: string, nowMs: number): string | null {
  const end = Date.parse(endsAt);
  if (Number.isNaN(end)) return null;
  const remaining = end - nowMs;
  if (remaining <= 0) return null;
  const totalSeconds = Math.floor(remaining / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Earliest live deal end, for the flash-deals header countdown. */
export function earliestDealEnd(deals: readonly FlashDeal[], nowMs: number): string | null {
  let best: string | null = null;
  let bestMs = Number.POSITIVE_INFINITY;
  for (const deal of deals) {
    const end = Date.parse(deal.endsAt);
    if (!Number.isNaN(end) && end > nowMs && end < bestMs) {
      bestMs = end;
      best = deal.endsAt;
    }
  }
  return best;
}

/** Live deals only (window still open), cheapest discount first kept in API order. */
export function liveFlashDeals(deals: readonly FlashDeal[], nowMs: number): FlashDeal[] {
  return deals.filter((deal) => {
    const end = Date.parse(deal.endsAt);
    return !Number.isNaN(end) && end > nowMs;
  });
}

// ---- cross-store catalog ---------------------------------------------------

export interface CatalogEntry {
  product: CatalogProduct;
  storeId: string;
  storeNameEn: string;
  storeNameNe: string;
  storeRatingAvg: string;
  /** True when this product/variant is a live flash deal. */
  isFlashDeal: boolean;
}

export type CatalogSort = 'best' | 'price-asc' | 'price-desc' | 'rating';

export interface CatalogFilters {
  query: string;
  /** Synonym-expanded terms from search-suggestions (golbheda → tomato). */
  expandedTerms: readonly string[];
  categoryId: string | null;
  maxPricePaisa: bigint | null;
  onOfferOnly: boolean;
  organicOnly: boolean;
  inStockOnly: boolean;
  flashOnly: boolean;
}

export const EMPTY_CATALOG_FILTERS: CatalogFilters = {
  query: '',
  expandedTerms: [],
  categoryId: null,
  maxPricePaisa: null,
  onOfferOnly: false,
  organicOnly: false,
  inStockOnly: false,
  flashOnly: false,
};

function entryPricePaisa(entry: CatalogEntry): bigint | null {
  return entry.product.minVariantPrice === null
    ? null
    : moneyToPaisa(entry.product.minVariantPrice);
}

function matchesQuery(entry: CatalogEntry, filters: CatalogFilters): boolean {
  const terms = [filters.query, ...filters.expandedTerms]
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term !== '');
  if (terms.length === 0) return true;
  const haystack = [
    entry.product.nameEn,
    entry.product.nameNe,
    entry.storeNameEn,
    entry.storeNameNe,
    ...entry.product.variants.flatMap((variant) => [variant.nameEn, variant.nameNe]),
  ]
    .join(' ')
    .toLowerCase();
  return terms.some((term) => haystack.includes(term));
}

export function filterCatalog(
  entries: readonly CatalogEntry[],
  filters: CatalogFilters,
): CatalogEntry[] {
  return entries.filter((entry) => {
    if (!matchesQuery(entry, filters)) return false;
    if (filters.categoryId !== null && entry.product.categoryId !== filters.categoryId)
      return false;
    if (filters.maxPricePaisa !== null) {
      const price = entryPricePaisa(entry);
      if (price === null || price > filters.maxPricePaisa) return false;
    }
    if (filters.onOfferOnly && entry.product.offers.length === 0 && !entry.isFlashDeal)
      return false;
    if (filters.organicOnly && !entry.product.isOrganic) return false;
    if (filters.inStockOnly && !entry.product.inStock) return false;
    if (filters.flashOnly && !entry.isFlashDeal) return false;
    return true;
  });
}

export function sortCatalog(entries: readonly CatalogEntry[], sort: CatalogSort): CatalogEntry[] {
  const copy = [...entries];
  const price = (entry: CatalogEntry) => entryPricePaisa(entry) ?? BigInt(Number.MAX_SAFE_INTEGER);
  switch (sort) {
    case 'price-asc':
      return copy.sort((a, b) => (price(a) < price(b) ? -1 : price(a) > price(b) ? 1 : 0));
    case 'price-desc':
      return copy.sort((a, b) => (price(a) > price(b) ? -1 : price(a) < price(b) ? 1 : 0));
    case 'rating':
      return copy.sort((a, b) => Number(b.storeRatingAvg) - Number(a.storeRatingAvg));
    case 'best':
      return copy.sort((a, b) => bestScore(b) - bestScore(a));
  }
}

function bestScore(entry: CatalogEntry): number {
  return (
    (entry.isFlashDeal ? 4 : 0) +
    (entry.product.offers.length > 0 ? 2 : 0) +
    (entry.product.inStock ? 1 : 0)
  );
}

// ---- free-delivery progress --------------------------------------------------

export interface FreeDeliveryProgress {
  /** 0–100, clamped. */
  percent: number;
  /** Money string still needed, or null when unlocked/no threshold. */
  remaining: string | null;
  unlocked: boolean;
}

export function freeDeliveryProgress(
  subtotal: string,
  threshold: string | null,
): FreeDeliveryProgress | null {
  if (threshold === null) return null;
  const sub = moneyToPaisa(subtotal);
  const goal = moneyToPaisa(threshold);
  if (sub === null || goal === null || goal <= 0n) return null;
  if (sub >= goal) return { percent: 100, remaining: null, unlocked: true };
  const percent = Number((sub * 100n) / goal);
  const remainingPaisa = goal - sub;
  const remaining = `${(remainingPaisa / 100n).toString()}.${(remainingPaisa % 100n)
    .toString()
    .padStart(2, '0')}`;
  return { percent, remaining, unlocked: false };
}

// ---- package timeline ----------------------------------------------------------

export type PackageStepKey = 'confirmed' | 'packed' | 'pickedUp' | 'outForDelivery' | 'delivered';
export type PackageStepState = 'done' | 'now' | 'todo';

export interface PackageStep {
  key: PackageStepKey;
  state: PackageStepState;
}

/**
 * Daraz-style 5 steps mapped from order status. Terminal failure
 * states (cancelled/rejected/failed) return null — the status
 * timeline + reason panels own those.
 */
export function packageSteps(status: string): PackageStep[] | null {
  const order: PackageStepKey[] = [
    'confirmed',
    'packed',
    'pickedUp',
    'outForDelivery',
    'delivered',
  ];
  const currentIndex: Record<string, number> = {
    pending: 0,
    accepted: 0,
    preparing: 1,
    ready_for_pickup: 2,
    rider_assigned: 2,
    picked_up: 3,
    delivered: 4,
  };
  const index = currentIndex[status];
  if (index === undefined) return null;
  const terminal = status === 'delivered';
  return order.map((key, i) => ({
    key,
    state: terminal || i < index ? 'done' : i === index ? 'now' : 'todo',
  }));
}

/** Google Maps deep-link for a pin (free, no key — plan decision). */
export function mapDeepLink(latitude: number, longitude: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
}
