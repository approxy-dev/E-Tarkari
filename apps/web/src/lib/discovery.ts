import type { ApiSchema } from '@etarkari/shared/api-types';
import { localizeDigits } from '@etarkari/shared/i18n';
import { formatMoney } from '@etarkari/shared/money';
import { localePath, type Locale, type Translator } from './i18n';
import type { SavedLocation } from './location';

/**
 * Home + discovery logic (T8.03): the pure decisions behind the banner
 * carousel, category tiles and store cards, kept out of the components so
 * they are unit-testable without a DOM (the web package has no DOM test
 * environment until T8.08's tooling decision).
 *
 * Ordering is never re-decided here: banners arrive in carousel order,
 * categories in tree order, and stores in the API's bucket order
 * (serviceable+open, serviceable+closed, unserviceable — then distance;
 * rating order without a pin). The client renders API order verbatim.
 */
export type PublicBanner = ApiSchema<'PublicBanner'>;
export type CategoryTreeNode = ApiSchema<'CategoryTreeNode'>;
export type PublicStore = ApiSchema<'PublicStoreListItem'>;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bilingual display name: the active locale's column, never a fallback mix. */
export function localizedName(nameEn: string, nameNe: string, locale: Locale): string {
  return locale === 'ne' ? nameNe : nameEn;
}

/**
 * Where a banner tap goes, per `link_type` (phase8-notes §3):
 *   - `category` → the store list filtered to that category;
 *   - `product` → `/products/<id>`, which redirects to the canonical
 *     nested product page under its store (T8.04);
 *   - `store` → `/stores/<uuid>`: the store route accepts a UUID
 *     segment and redirects to the canonical slug, resolved through
 *     the public by-id read T8.04 added for exactly this;
 *   - `offer` → `/offers/<uuid>`, the public offer page (T8.04);
 *   - `url` → the external https URL (new tab, see {@link bannerIsExternal});
 *   - `none`, a missing target, or a target that fails the shape the API
 *     guarantees (defence in depth — banner data must never mint a
 *     `javascript:` href) → not a link at all.
 */
export function bannerHref(banner: PublicBanner, locale: Locale): string | null {
  const target = banner.linkTarget;
  switch (banner.linkType) {
    case 'none':
      return null;
    case 'url':
      return target !== null && isHttpsUrl(target) ? target : null;
    case 'category':
      return target !== null && UUID_SHAPE.test(target)
        ? `${localePath(locale, '/stores')}?category=${target}`
        : null;
    case 'product':
      return target !== null && UUID_SHAPE.test(target)
        ? localePath(locale, `/products/${target}`)
        : null;
    case 'store':
      return target !== null && UUID_SHAPE.test(target)
        ? localePath(locale, `/stores/${target}`)
        : null;
    case 'offer':
      return target !== null && UUID_SHAPE.test(target)
        ? localePath(locale, `/offers/${target}`)
        : null;
  }
}

export function bannerIsExternal(banner: PublicBanner): boolean {
  return banner.linkType === 'url' && bannerHref(banner, 'en') !== null;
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

/**
 * Absolute URL for an API image field, or `null` to render a placeholder.
 * The local storage adapter mints *relative* URLs (`/api/v1/uploads/<key>`)
 * against the API origin — rendering one verbatim on the web origin would
 * 404 — while the S3 adapter mints absolute https URLs. Anything else
 * (protocol-relative, `data:`, plain http off-localhost is still allowed
 * here because the API origin itself may be http in dev; `next/image`
 * remote patterns are the allowlist, see `next.config.ts`) is refused.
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

/** Carousel index arithmetic, wrapping at both ends. */
export function nextBannerIndex(index: number, count: number): number {
  return count <= 0 ? 0 : (index + 1) % count;
}

export function previousBannerIndex(index: number, count: number): number {
  return count <= 0 ? 0 : (index - 1 + count) % count;
}

/**
 * Auto-advance only when it cannot fight the reader: more than one slide,
 * not paused by hover/focus, and the visitor has not asked for reduced
 * motion. Manual prev/next/dot controls always work.
 */
export function shouldAutoAdvance(input: {
  count: number;
  paused: boolean;
  reducedMotion: boolean;
  /** Tab hidden (T8.08): never advance a slide nobody can see. */
  documentHidden?: boolean;
}): boolean {
  return input.count > 1 && !input.paused && !input.reducedMotion && !input.documentHidden;
}

export const BANNER_AUTO_ADVANCE_MS = 6000;

export interface FlatCategory {
  id: string;
  nameEn: string;
  nameNe: string;
  imageUrl: string | null;
  depth: number;
}

/**
 * The category tree flattened in API order with depth, for the
 * /categories page — the web counterpart of mobile's
 * `flattenCategories` (children indented under their parent).
 */
export function flattenCategoryTree(tree: readonly CategoryTreeNode[]): FlatCategory[] {
  const flat: FlatCategory[] = [];
  const walk = (nodes: readonly CategoryTreeNode[], depth: number) => {
    for (const node of nodes) {
      flat.push({
        id: node.id,
        nameEn: node.nameEn,
        nameNe: node.nameNe,
        imageUrl: node.imageUrl,
        depth,
      });
      walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return flat;
}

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

/** Query object for `GET /stores`; empty filters are omitted, never sent blank. */
export function buildStoresQuery(input: {
  location: SavedLocation | null;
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
      : { latitude: input.location.lat, longitude: input.location.lng }),
    ...(query === '' ? {} : { query }),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
}

/**
 * The store list's URL contract: `?q=` (hero search) and `?category=`
 * (category tiles / banner links). A malformed category id is ignored
 * rather than sent to the API to match nothing silently.
 */
export function parseStoresSearchParams(params: {
  q?: string | string[];
  category?: string | string[];
}): { query: string; categoryId: string | null } {
  const first = (value: string | string[] | undefined): string =>
    (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
  const category = first(params.category);
  return {
    query: first(params.q),
    categoryId: UUID_SHAPE.test(category) ? category : null,
  };
}

/** Money for cards: shared formatter, Devanagari digits in Nepali, paisa only when non-zero. */
export function formatCardMoney(amount: string, locale: Locale): string {
  return formatMoney(amount, {
    devanagariDigits: locale === 'ne',
    showPaisa: !/\.0+$/.test(amount.trim()),
  });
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

/** `850 m away` / `1.2 km away` / `10 km away`, digits localised. */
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
  /** Open/closed badge text. */
  statusLabel: string;
  open: boolean;
  /**
   * The serviceability verdict in words, or `null` when there is nothing
   * to explain (delivers, or no pin to judge against). This is the
   * out-of-range explanation the roadmap acceptance asks for.
   */
  verdict: string | null;
  /** Fee line; `null` only when unpriced with a pin (the verdict explains). */
  feeLabel: string | null;
  minOrderLabel: string | null;
  /** "Free delivery above Rs …" when the store sets a threshold and the fee is non-zero. */
  freeAboveLabel: string | null;
  /** Full sentence for screen readers. */
  ratingLabel: string;
  /** Compact "4.5 (12)" for the card face; `null` when unrated. */
  ratingShort: string | null;
  distanceLabel: string | null;
}

/**
 * Everything a store card prints, decided once here: fee/min-order/rating/
 * distance formatting and the open/closed + reason wording. `hasPin`
 * distinguishes "no fee because no location was sent" (invite to set one)
 * from "no fee because this store cannot price your pin" (the verdict).
 */
export function storeCardMeta(
  store: PublicStore,
  locale: Locale,
  t: Translator,
  hasPin: boolean,
): StoreCardMeta {
  // `serviceable: null` with no reason means "not evaluated" (the
  // server-rendered point-less page shown while the pin refetch runs) —
  // nothing to explain yet, and never a guessed "closed".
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

  const feeLabel =
    store.fee !== null
      ? Number(store.fee) === 0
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
    // No minimum is not a selling point: hide "Min. order Rs 0".
    minOrderLabel:
      Number(store.minOrderAmount) > 0
        ? t('web.stores.minOrder', {
            amount: formatCardMoney(store.minOrderAmount, locale),
          })
        : null,
    freeAboveLabel:
      store.freeDeliveryAbove !== null && store.fee !== null && Number(store.fee) > 0
        ? t('web.stores.freeAbove', { amount: formatCardMoney(store.freeDeliveryAbove, locale) })
        : null,
    ratingLabel,
    ratingShort:
      store.ratingCount > 0
        ? `${localizeDigits(Number(store.ratingAvg).toFixed(1), locale === 'ne')} (${localizeDigits(String(store.ratingCount), locale === 'ne')})`
        : null,
    // Distance is only honest against the visitor's own pin.
    distanceLabel:
      !hasPin || store.distanceM === null ? null : formatDistance(store.distanceM, locale, t),
  };
}
