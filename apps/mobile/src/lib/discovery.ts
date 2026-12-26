import type { ApiSchema } from '@etarkari/shared/api-types';
import { localizeDigits } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import type { Locale, Translator } from './i18n';
import type { ChosenLocation } from './location';

/**
 * Customer discovery logic (T10.03): the pure decisions behind home,
 * the store list, catalog/search, product detail and favorites —
 * the mobile counterpart of web's T8.03/T8.04 `discovery.ts` +
 * `catalog.ts`, with the same ranking and states. Ordering is never
 * re-decided here: banners arrive in carousel order, categories in
 * tree order, stores in the API's bucket order (serviceable+open,
 * serviceable+closed, unserviceable — then distance; rating order
 * without a pin), catalog in relevance/shelf order. The client
 * renders API order verbatim.
 *
 * Money and quantities are decimal strings end to end; stepper
 * arithmetic scales to BigInt milli-units/paisa, never floats.
 */

export type PublicBanner = ApiSchema<'PublicBanner'>;
export type CategoryTreeNode = ApiSchema<'CategoryTreeNode'>;
export type PublicStore = ApiSchema<'PublicStoreListItem'>;
export type PublicStoreDetail = ApiSchema<'PublicStoreDetail'>;
export type CatalogProduct = ApiSchema<'CatalogProduct'>;
export type CatalogVariant = ApiSchema<'CatalogVariant'>;
export type PublicProductDetail = ApiSchema<'PublicProductDetail'>;
export type FavoriteItem = ApiSchema<'FavoriteItem'>;
export type OfferSummary = ApiSchema<'OfferSummary'>;
export type PublicOfferDetail = ApiSchema<'PublicOfferDetail'>;
export type CartResponse = ApiSchema<'CartResponse'>;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_SHAPE.test(value);
}

/** Bilingual display name: the active locale's column, never a fallback mix. */
export function localizedName(nameEn: string, nameNe: string, locale: Locale): string {
  return locale === 'ne' ? nameNe : nameEn;
}

// ---- banners -----------------------------------------------------------------

/**
 * Where a banner tap goes, per `link_type` (same contract as web):
 * internal routes where the app has the screen, external https via
 * Linking, and `none` for a missing/malformed target — banner data
 * must never mint a `javascript:` (or any non-https) URL.
 * `category` lands on the store list filtered to that category
 * (there is no cross-store catalog endpoint; the catalog is
 * per-store, exactly as on web).
 */
export type BannerRoute =
  | { kind: 'store'; storeId: string }
  | { kind: 'product'; productId: string }
  | { kind: 'category'; categoryId: string }
  | { kind: 'offer'; offerId: string }
  | { kind: 'external'; url: string }
  | { kind: 'none' };

export function bannerRoute(banner: PublicBanner): BannerRoute {
  const target = banner.linkTarget;
  switch (banner.linkType) {
    case 'none':
      return { kind: 'none' };
    case 'url':
      return target !== null && isHttpsUrl(target)
        ? { kind: 'external', url: target }
        : { kind: 'none' };
    case 'category':
      return target !== null && isUuid(target)
        ? { kind: 'category', categoryId: target }
        : { kind: 'none' };
    case 'product':
      return target !== null && isUuid(target)
        ? { kind: 'product', productId: target }
        : { kind: 'none' };
    case 'store':
      return target !== null && isUuid(target)
        ? { kind: 'store', storeId: target }
        : { kind: 'none' };
    case 'offer':
      return target !== null && isUuid(target)
        ? { kind: 'offer', offerId: target }
        : { kind: 'none' };
  }
}

function isHttpsUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.hostname !== '' && parsed.username === '';
  } catch {
    return false;
  }
}

/** Carousel index arithmetic, wrapping at both ends. */
export function nextBannerIndex(index: number, count: number): number {
  return count <= 0 ? 0 : (index + 1) % count;
}

export function previousBannerIndex(index: number, count: number): number {
  return count <= 0 ? 0 : (index - 1 + count) % count;
}

// ---- images ------------------------------------------------------------------

/**
 * Absolute URL for an API image field, or null to render a
 * placeholder. The local storage adapter mints *relative* URLs
 * (`/api/v1/uploads/<key>`) against the API origin; the S3 adapter
 * mints absolute https URLs. Anything else (protocol-relative,
 * `data:`, other schemes) is refused — same rule as web.
 */
export function resolveImageUrl(imageUrl: string | null, apiBaseUrl: string): string | null {
  if (imageUrl === null || imageUrl.trim() === '') return null;
  const value = imageUrl.trim();
  if (value.startsWith('/')) {
    if (value.startsWith('//')) return null;
    return `${apiBaseUrl.replace(/\/+$/, '')}${value}`;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}

// ---- categories --------------------------------------------------------------

/** Finds a category anywhere in the tree (banner/chip targets may be leaves). */
export function findCategory(
  tree: readonly CategoryTreeNode[],
  id: string,
): CategoryTreeNode | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const found = findCategory(node.children, id);
    if (found !== null) return found;
  }
  return null;
}

export interface CategoryChip {
  id: string;
  nameEn: string;
  nameNe: string;
  depth: number;
}

/**
 * Flattened filter chips for a store catalog: roots followed by
 * their children (the API rolls a parent up over its subtree, so
 * both levels are valid filters). Depth drives indentation only.
 */
export function flattenCategories(tree: readonly CategoryTreeNode[]): CategoryChip[] {
  const chips: CategoryChip[] = [];
  const walk = (nodes: readonly CategoryTreeNode[], depth: number) => {
    for (const node of nodes) {
      chips.push({ id: node.id, nameEn: node.nameEn, nameNe: node.nameNe, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return chips;
}

// ---- store list --------------------------------------------------------------

/** Query object for `GET /stores`; empty filters are omitted, never sent blank. */
export function buildStoresQuery(input: {
  location: ChosenLocation | null;
  query?: string;
  categoryId?: string | null;
  cursor?: string | null;
  limit?: number;
}): {
  latitude?: number;
  longitude?: number;
  query?: string;
  categoryId?: string;
  cursor?: string;
  limit?: number;
} {
  const query = input.query?.trim() ?? '';
  return {
    ...(input.location === null
      ? {}
      : { latitude: input.location.latitude, longitude: input.location.longitude }),
    ...(query === '' ? {} : { query }),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
}

/** Money for cards: shared formatter, Devanagari digits in Nepali, paisa only when non-zero. */
export function formatCardMoney(amount: string, locale: Locale): string {
  return formatMoney(amount, {
    devanagariDigits: locale === 'ne',
    showPaisa: !/\.0+$/.test(amount.trim()),
  });
}

/**
 * Whether a distance may be shown (phone-test 2026-12-16): never
 * before the user set a location (the fallback Kathmandu pin sits
 * on a store, which read "0 m away"), and never a sub-50 m figure
 * that rounds to noise.
 */
export function showDistance(distanceM: number | null, hasLocation: boolean): boolean {
  return hasLocation && distanceM !== null && distanceM >= 50;
}

/** `850 m` / `1.2 km` without the "away" suffix (tiers, radius). */
export function formatDistanceValue(distanceM: number, locale: Locale, t: Translator): string {
  if (distanceM < 1000) {
    return t('web.stores.distanceMValue', {
      value: localizeDigits(String(Math.round(distanceM)), locale === 'ne'),
    });
  }
  const km = (distanceM / 1000).toFixed(1).replace(/\.0$/, '');
  return t('web.stores.distanceKmValue', { value: localizeDigits(km, locale === 'ne') });
}

/** `850 m away` / `1.2 km away`, digits localised. */
export function formatDistance(distanceM: number, locale: Locale, t: Translator): string {
  if (distanceM < 1000) {
    return t('web.stores.distanceM', {
      value: localizeDigits(String(Math.round(distanceM)), locale === 'ne'),
    });
  }
  const km = (distanceM / 1000).toFixed(1).replace(/\.0$/, '');
  return t('web.stores.distanceKm', { value: localizeDigits(km, locale === 'ne') });
}

export interface StoreCardMeta {
  name: string;
  statusLabel: string;
  open: boolean;
  /** Serviceability verdict in words, or null when nothing to explain. */
  verdict: string | null;
  /** Fee line; null only when unpriced with a pin (the verdict explains). */
  feeLabel: string | null;
  minOrderLabel: string;
  freeAboveLabel: string | null;
  ratingLabel: string;
  ratingShort: string | null;
  distanceLabel: string | null;
}

/**
 * Everything a store card prints (web's `storeCardMeta`, verbatim
 * decisions): `hasPin` distinguishes "no fee because no location
 * was sent" (invite to set one) from "no fee because this store
 * cannot price your pin" (the verdict). A zero fee is detected on
 * the decimal string, never via float.
 */
export function storeCardMeta(
  store: PublicStore,
  locale: Locale,
  t: Translator,
  hasPin: boolean,
): StoreCardMeta {
  const verdict =
    !hasPin || (store.serviceable === null && store.reason === null)
      ? null
      : store.serviceable === true
        ? t('web.stores.deliversToYou')
        : store.reason === 'out_of_range'
          ? t('web.stores.outOfRange')
          : store.reason === 'no_fee_tier'
            ? t('web.stores.noFeeTier')
            : t('web.stores.closedReason');

  const feeIsZero = store.fee !== null && /^0+(?:\.0+)?$/.test(store.fee.trim());
  const feeLabel =
    store.fee !== null
      ? feeIsZero
        ? t('web.stores.freeDelivery')
        : t('web.stores.deliveryFee', { fee: formatCardMoney(store.fee, locale) })
      : hasPin
        ? null
        : t('web.stores.setLocationForFee');

  const ratingLabel =
    store.ratingCount > 0
      ? t('web.stores.rating', {
          rating: localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne'),
          count: localizeDigits(String(store.ratingCount), locale === 'ne'),
        })
      : t('web.stores.noRatings');

  return {
    name: localizedName(store.nameEn, store.nameNe, locale),
    statusLabel: store.openNow ? t('web.stores.openNow') : t('web.stores.closedNow'),
    open: store.openNow,
    verdict,
    feeLabel,
    minOrderLabel: t('web.stores.minOrder', {
      amount: formatCardMoney(store.minOrderAmount, locale),
    }),
    freeAboveLabel:
      store.freeDeliveryAbove !== null && store.fee !== null && !feeIsZero
        ? t('web.stores.freeAbove', { amount: formatCardMoney(store.freeDeliveryAbove, locale) })
        : null,
    ratingLabel,
    ratingShort:
      store.ratingCount > 0
        ? `${localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne')} (${localizeDigits(String(store.ratingCount), locale === 'ne')})`
        : null,
    distanceLabel: showDistance(store.distanceM, hasPin)
      ? formatDistance(store.distanceM as number, locale, t)
      : null,
  };
}

// ---- decimal strings ---------------------------------------------------------

const DECIMAL_SHAPE = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;

/** Decimal string → milli-units, or null when malformed (never a float). */
export function quantityToMilli(value: string): bigint | null {
  const trimmed = value.trim();
  if (!DECIMAL_SHAPE.test(trimmed)) return null;
  const [intPart = '0', fracPart = ''] = trimmed.split('.');
  return BigInt(intPart) * 1000n + BigInt(fracPart.padEnd(3, '0') || '0');
}

/** Milli-units → canonical decimal string, trailing zeros trimmed. */
export function milliToQuantity(milli: bigint): string {
  const sign = milli < 0n ? '-' : '';
  const abs = milli < 0n ? -milli : milli;
  const intPart = abs / 1000n;
  const frac = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return frac === '' ? `${sign}${intPart.toString()}` : `${sign}${intPart.toString()}.${frac}`;
}

/** Money string → paisa, or null when malformed. */
export function moneyToPaisa(value: string): bigint | null {
  const trimmed = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [intPart = '0', fracPart = ''] = trimmed.split('.');
  return BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0') || '0');
}

/** Paisa → money string with exactly two decimals. */
export function paisaToMoney(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/**
 * Line total estimate: unit price × quantity, rounded half-up to
 * the paisa (the `order_items.line_total` arithmetic). Display
 * only — the quote recomputes authoritatively in T10.04.
 */
export function lineTotal(price: string, quantity: string): string | null {
  const paisa = moneyToPaisa(price);
  const milli = quantityToMilli(quantity);
  if (paisa === null || milli === null) return null;
  return paisaToMoney((paisa * milli + 500n) / 1000n);
}

// ---- quantity stepper --------------------------------------------------------

export interface StepperRule {
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string | null;
  availableUnits: string;
}

export interface StepperState {
  quantity: string;
  canDecrease: boolean;
  canIncrease: boolean;
  /** False when nothing orderable exists (out of stock / below minimum). */
  orderable: boolean;
  maxQuantity: string | null;
}

interface ParsedRule {
  min: bigint;
  step: bigint;
  cap: bigint;
}

function parseRule(rule: StepperRule): ParsedRule | null {
  const min = quantityToMilli(rule.minOrderQty);
  const step = quantityToMilli(rule.qtyStep);
  const available = quantityToMilli(rule.availableUnits);
  const max = rule.maxOrderQty === null ? null : quantityToMilli(rule.maxOrderQty);
  if (min === null || step === null || available === null || step <= 0n || min <= 0n) return null;
  if (rule.maxOrderQty !== null && max === null) return null;
  if (!rule.allowFractional && (min % 1000n !== 0n || step % 1000n !== 0n)) return null;
  const ceiling = max === null || available < max ? available : max;
  const cap = (ceiling / step) * step;
  return { min, step, cap };
}

/** The quantity a variant starts at: its minimum, when orderable. */
export function initialQuantity(rule: StepperRule): string {
  const parsed = parseRule(rule);
  return parsed === null ? rule.minOrderQty : milliToQuantity(parsed.min);
}

function stateFor(parsed: ParsedRule | null, quantityMilli: bigint): StepperState {
  if (parsed === null || parsed.cap < parsed.min) {
    return {
      quantity: milliToQuantity(quantityMilli),
      canDecrease: false,
      canIncrease: false,
      orderable: false,
      maxQuantity: null,
    };
  }
  const clamped =
    quantityMilli < parsed.min
      ? parsed.min
      : quantityMilli > parsed.cap
        ? parsed.cap
        : (quantityMilli / parsed.step) * parsed.step;
  const quantity = clamped < parsed.min ? parsed.min : clamped;
  return {
    quantity: milliToQuantity(quantity),
    canDecrease: quantity - parsed.step >= parsed.min,
    canIncrease: quantity + parsed.step <= parsed.cap,
    orderable: true,
    maxQuantity: milliToQuantity(parsed.cap),
  };
}

export function stepperState(rule: StepperRule, quantity: string): StepperState {
  const parsed = parseRule(rule);
  const milli = quantityToMilli(quantity) ?? parsed?.min ?? 0n;
  return stateFor(parsed, milli);
}

/** One step up/down; cannot cross min/max/stock or leave the grid. */
export function stepQuantity(rule: StepperRule, quantity: string, direction: 1 | -1): string {
  const parsed = parseRule(rule);
  if (parsed === null) return quantity;
  const current = stateFor(parsed, quantityToMilli(quantity) ?? parsed.min);
  if (!current.orderable) return current.quantity;
  const milli = quantityToMilli(current.quantity) ?? parsed.min;
  const next = milli + BigInt(direction) * parsed.step;
  if (next < parsed.min || next > parsed.cap) return current.quantity;
  return milliToQuantity(next);
}

// ---- stock / price display ---------------------------------------------------

/**
 * Display stock state (web heuristic, same thresholds): `low` is
 * display only, unit-aware; the exact remaining quantity is printed
 * beside it so the label never claims more than the number shows.
 */
export type StockState = 'in' | 'low' | 'out';

const LOW_STOCK_MILLI: Record<CatalogVariant['unit'], bigint> = {
  kg: 2000n,
  litre: 2000n,
  g: 500_000n,
  piece: 5000n,
  dozen: 5000n,
  bunch: 5000n,
  pack: 5000n,
};

export function variantStockState(variant: CatalogVariant): StockState {
  const available = quantityToMilli(variant.availableUnits);
  if (available === null || available <= 0n) return 'out';
  return available <= LOW_STOCK_MILLI[variant.unit] ? 'low' : 'in';
}

/** Product-level state: no variants is `unavailable`, distinct from sold out. */
export function productStockState(product: CatalogProduct): StockState | 'unavailable' {
  if (product.variants.length === 0) return 'unavailable';
  if (!product.inStock) return 'out';
  const selected = defaultVariant(product);
  return selected === null ? 'out' : variantStockState(selected);
}

/** The variant a card/detail starts on: first orderable, else first listed. */
export function defaultVariant(product: CatalogProduct): CatalogVariant | null {
  return (
    product.variants.find((variant) => variantStockState(variant) !== 'out') ??
    product.variants[0] ??
    null
  );
}

/** Whole-percent MRP saving, floored; null when MRP does not beat price. */
export function mrpSavingPercent(price: string, mrp: string | null): number | null {
  if (mrp === null) return null;
  const pricePaisa = moneyToPaisa(price);
  const mrpPaisa = moneyToPaisa(mrp);
  if (pricePaisa === null || mrpPaisa === null || mrpPaisa <= pricePaisa || mrpPaisa === 0n) {
    return null;
  }
  const percent = Number(((mrpPaisa - pricePaisa) * 100n) / mrpPaisa);
  return percent > 0 ? percent : null;
}

/** Trim a percent decimal string for display (`10.00` → `10`, `12.50` → `12.5`). */
export function formatPercent(value: string, locale: Locale): string {
  const milli = quantityToMilli(value);
  const trimmed = milli === null ? value : milliToQuantity(milli);
  return localizeDigits(trimmed, locale === 'ne');
}

/** The discount half of an offer badge: `10% off` / `Rs 50 off` / free delivery. */
export function offerDiscountLabel(offer: OfferSummary, locale: Locale, t: Translator): string {
  switch (offer.discountType) {
    case 'percentage':
      return t('web.catalog.offerPercent', { percent: formatPercent(offer.discountValue, locale) });
    case 'fixed_amount':
      return t('web.catalog.offerFixed', {
        amount: formatCardMoney(offer.discountValue, locale),
      });
    case 'free_delivery':
      return t('web.catalog.offerFreeDelivery');
  }
}

/** Localised quantity + unit (`0.25 kg`, Devanagari digits in Nepali). */
export function formatQuantityLabel(
  quantity: string,
  unit: CatalogVariant['unit'],
  locale: Locale,
  t: Translator,
): string {
  const milli = quantityToMilli(quantity);
  const value = milli === null ? quantity : milliToQuantity(milli);
  return `${localizeDigits(value, locale === 'ne')} ${t(`units.${unit}`)}`;
}

/**
 * Price line for a product card: the selected variant's price when
 * variants exist, else the API's from-price; null when nothing is
 * sellable (the stock label carries the message instead).
 */
export function productPriceLabel(
  product: CatalogProduct,
  variant: CatalogVariant | null,
  locale: Locale,
  t: Translator,
): string | null {
  if (variant !== null) {
    return `${formatCardMoney(variant.price, locale)} ${t('web.catalog.perUnit', {
      unit: t(`units.${variant.unit}`),
    })}`;
  }
  if (product.minVariantPrice !== null) {
    return t('web.catalog.fromPrice', { price: formatCardMoney(product.minVariantPrice, locale) });
  }
  return null;
}

/** Stock label for a card/detail, from the product + selected variant. */
export function stockLabel(
  product: CatalogProduct,
  variant: CatalogVariant | null,
  locale: Locale,
  t: Translator,
): string {
  const state = productStockState(product);
  if (state === 'unavailable') return t('web.catalog.unavailable');
  if (variant !== null) {
    const variantState = variantStockState(variant);
    if (variantState === 'out') return t('web.catalog.outOfStock');
    if (variantState === 'low') {
      return t('web.catalog.lowStock', {
        quantity: formatQuantityLabel(variant.availableUnits, variant.unit, locale, t),
      });
    }
    return t('web.catalog.inStock');
  }
  return state === 'out' ? t('web.catalog.outOfStock') : t('web.catalog.inStock');
}

// ---- catalog filter state ----------------------------------------------------

/**
 * Catalog search/filter state for one store. Changing the query or
 * category restarts the cursor walk (a cursor is a position in one
 * ordering — the API contract); pagination appends only within the
 * same filter signature.
 */
export interface CatalogFilter {
  query: string;
  categoryId: string | null;
}

export function catalogSignature(storeId: string, filter: CatalogFilter): string {
  return `${storeId}|${filter.categoryId ?? ''}|${filter.query.trim().toLowerCase()}`;
}

export function buildCatalogQuery(
  filter: CatalogFilter,
  cursor: string | null,
  limit: number,
): { query?: string; categoryId?: string; cursor?: string; limit: number } {
  const query = filter.query.trim();
  return {
    ...(query === '' ? {} : { query }),
    ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
    ...(cursor ? { cursor } : {}),
    limit,
  };
}

/** Groups catalog products under their category for section headers. */
export function groupByCategory(
  products: readonly CatalogProduct[],
  tree: readonly CategoryTreeNode[],
): { category: CategoryChip | null; products: CatalogProduct[] }[] {
  const chips = new Map(flattenCategories(tree).map((chip) => [chip.id, chip]));
  const groups = new Map<string, { category: CategoryChip | null; products: CatalogProduct[] }>();
  for (const product of products) {
    const key = product.categoryId ?? '';
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        category: product.categoryId === null ? null : (chips.get(product.categoryId) ?? null),
        products: [],
      };
      groups.set(key, group);
    }
    group.products.push(product);
  }
  // First-seen order: the API's shelf/relevance order is preserved
  // within and across groups; grouping never re-ranks.
  return [...groups.values()];
}

// ---- favorites ---------------------------------------------------------------

/**
 * Favorite product ids held app-wide so hearts agree across home,
 * catalog, detail and the favorites tab. The API favorites are
 * products only (there is no store-favorite endpoint — recorded in
 * phase10-notes §3); toggling is optimistic with rollback on error.
 */
export interface FavoritesState {
  ids: ReadonlySet<string>;
  /** Ids with a toggle in flight (double-tap guard). */
  pending: ReadonlySet<string>;
  loaded: boolean;
}

export const initialFavoritesState: FavoritesState = {
  ids: new Set(),
  pending: new Set(),
  loaded: false,
};

export type FavoritesAction =
  | { type: 'loaded'; ids: readonly string[] }
  | { type: 'toggle-start'; productId: string }
  | { type: 'toggle-success'; productId: string; favorited: boolean }
  | { type: 'toggle-failure'; productId: string; favoritedBefore: boolean };

export function favoritesReducer(state: FavoritesState, action: FavoritesAction): FavoritesState {
  switch (action.type) {
    case 'loaded':
      return { ...state, ids: new Set(action.ids), loaded: true };
    case 'toggle-start': {
      if (state.pending.has(action.productId)) return state;
      const ids = new Set(state.ids);
      if (ids.has(action.productId)) ids.delete(action.productId);
      else ids.add(action.productId);
      return { ...state, ids, pending: new Set(state.pending).add(action.productId) };
    }
    case 'toggle-success': {
      const ids = new Set(state.ids);
      if (action.favorited) ids.add(action.productId);
      else ids.delete(action.productId);
      const pending = new Set(state.pending);
      pending.delete(action.productId);
      return { ...state, ids, pending };
    }
    case 'toggle-failure': {
      const ids = new Set(state.ids);
      if (action.favoritedBefore) ids.add(action.productId);
      else ids.delete(action.productId);
      const pending = new Set(state.pending);
      pending.delete(action.productId);
      return { ...state, ids, pending };
    }
  }
}

// ---- cart counts -------------------------------------------------------------

/**
 * Cart line counts per store (carts are per-store in the API). The
 * badge sums lines across stores; quantities are never summed
 * across units, matching `CartResponse.itemCount` semantics.
 */
export function totalCartLines(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

// ---- offline search over saved copies ----------------------------------------

/**
 * Offline search: filters a saved store page on-device by name or
 * address (both languages). Ranking stays the API's saved order;
 * only membership is judged locally, and the saved-data note
 * keeps the result honest about its age.
 */
export function filterCachedStores(stores: readonly PublicStore[], query: string): PublicStore[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...stores];
  return stores.filter((store) =>
    [store.nameEn, store.nameNe, store.addressText, store.district, store.municipality]
      .join(' ')
      .toLowerCase()
      .includes(needle),
  );
}

/**
 * Offline search inside a saved store catalog: name (both
 * languages) plus the category chip. Synonym expansion is a
 * server feature and is not faked offline.
 */
export function filterCachedCatalog(
  products: readonly CatalogProduct[],
  filter: CatalogFilter,
): CatalogProduct[] {
  const needle = filter.query.trim().toLowerCase();
  return products.filter((product) => {
    if (filter.categoryId !== null && product.categoryId !== filter.categoryId) return false;
    if (needle === '') return true;
    return [
      product.nameEn,
      product.nameNe,
      product.descriptionEn ?? '',
      product.descriptionNe ?? '',
    ]
      .join(' ')
      .toLowerCase()
      .includes(needle);
  });
}

// ---- store header presentation (web parity) -----------------------------------

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** `07:00–21:00` (digits localised), or the closed-day label. */
export function formatDayHours(
  intervals: Array<{ openTime: string; closeTime: string }>,
  locale: Locale,
  t: Translator,
): string {
  if (intervals.length === 0) return t('web.store.closedDay');
  return intervals
    .map(
      (interval) =>
        `${localizeDigits(interval.openTime, locale === 'ne')}–${localizeDigits(interval.closeTime, locale === 'ne')}`,
    )
    .join(', ');
}

export function dayName(dayOfWeek: number, t: Translator): string {
  return t(`web.store.days.${DAY_KEYS[dayOfWeek] ?? 'sunday'}`);
}

/** Today's intervals in the store's own timezone (web parity). */
export function todayIntervals(
  store: PublicStoreDetail,
  now: Date,
): Array<{ openTime: string; closeTime: string }> {
  let weekday: number;
  try {
    const name = new Intl.DateTimeFormat('en-US', {
      timeZone: store.timezone,
      weekday: 'short',
    }).format(now);
    weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
    if (weekday < 0) weekday = now.getDay();
  } catch {
    weekday = now.getDay();
  }
  return store.hours.days.find((day) => day.dayOfWeek === weekday)?.intervals ?? [];
}
