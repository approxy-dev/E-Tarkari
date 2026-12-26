import type { ApiSchema } from '@etarkari/shared/api-types';
import {
  buildCatalogQuery,
  type CatalogProduct,
  type PublicOffer,
  type PublicOfferDetail,
  type PublicProductDetail,
  type PublicStoreDetail,
} from './catalog';
import { buildStoresQuery } from './discovery';
import type { Locale } from './i18n';
import { KATHMANDU_PIN, liveFlashDeals, type CatalogEntry, type FeedCategory } from './redesign';
import { attempt, serverClient, type ServerResult } from './server-discovery';

/**
 * Server-side catalog reads (T8.04) — the SSR half of the store,
 * product and offer pages, on the T8.03 policy (`server-discovery`):
 *
 *   - **Store profile, catalog first page, product, offer: server,
 *     uncached.** Open verdicts, stock and prices are minute-live,
 *     and the first paint must already contain the store/products
 *     for shared links and crawlers. The client islands then own
 *     search/filter/load-more, the pin-priced delivery quote, and
 *     favorite/cart state — none of which SSR can know.
 *   - Failure is a value: a 404 renders the page's not-found state,
 *     anything else an in-place error with retry. The shell serves
 *     either way.
 */

export function fetchStoreBySlug(
  locale: Locale,
  slug: string,
): Promise<ServerResult<PublicStoreDetail>> {
  return attempt(locale, () => serverClient(false).operations.getStoreBySlug({ path: { slug } }));
}

/** Banner/deep-link resolution: UUID → the same public profile (T8.04 API). */
export function fetchStoreById(
  locale: Locale,
  id: string,
): Promise<ServerResult<PublicStoreDetail>> {
  return attempt(locale, () => serverClient(false).operations.getStoreById({ path: { id } }));
}

export interface InitialCatalog {
  items: CatalogProduct[];
  nextCursor: string | null;
}

export function fetchInitialCatalog(
  locale: Locale,
  input: { storeId: string; query: string; categoryId: string | null; limit: number },
): Promise<ServerResult<InitialCatalog>> {
  return attempt(locale, () =>
    serverClient(false).operations.getStoreCatalog({
      path: { id: input.storeId },
      query: buildCatalogQuery({
        query: input.query,
        categoryId: input.categoryId,
        limit: input.limit,
      }),
    }),
  );
}

/**
 * The store's public offers strip. The operation's item type is the
 * public/management union (one GET, two audiences); the anonymous
 * SSR read only ever receives the public shape, narrowed here by
 * the `autoApplied` field only it carries.
 */
export function fetchStoreOffers(
  locale: Locale,
  storeId: string,
): Promise<ServerResult<PublicOffer[]>> {
  return attempt(locale, async () => {
    const page = await serverClient(false).operations.listStoreOffers({
      path: { id: storeId },
      query: { limit: 20 },
    });
    return page.items.filter(
      (item): item is PublicOffer => 'autoApplied' in item && 'targets' in item,
    );
  });
}

export function fetchProduct(
  locale: Locale,
  productId: string,
): Promise<ServerResult<PublicProductDetail>> {
  return attempt(locale, () =>
    serverClient(false).operations.getPublicProduct({ path: { id: productId } }),
  );
}

export function fetchOffer(
  locale: Locale,
  offerId: string,
): Promise<ServerResult<PublicOfferDetail>> {
  return attempt(locale, () =>
    serverClient(false).operations.getPublicOffer({ path: { id: offerId } }),
  );
}

/**
 * Cross-store catalog (redesign Phase C, w3): there is no global
 * product-search endpoint, so the catalog aggregates the nearest
 * stores' catalogues server-side (bounded: 8 stores × 50 products —
 * pilot scale, recorded here so the bound is a decision, not an
 * accident) and merges the home feed's flash-deal flags + featured
 * categories. Search synonyms expand through the suggestions
 * endpoint (golbheda → tomato) before filtering. A store whose
 * catalogue fails is skipped, not fatal; only a total failure of
 * the store list itself errors the page.
 */
export interface CrossStoreCatalog {
  entries: CatalogEntry[];
  categories: FeedCategory[];
  stores: Array<{ id: string; slug: string; nameEn: string; nameNe: string }>;
  expandedTerms: string[];
}

const CATALOG_STORE_LIMIT = 8;
const CATALOG_PRODUCTS_PER_STORE = 50;

export function fetchCrossStoreCatalog(
  locale: Locale,
  query: string,
): Promise<ServerResult<CrossStoreCatalog>> {
  return attempt(locale, async () => {
    const client = serverClient(false);
    const [storesPage, feed, suggestions] = await Promise.all([
      client.operations.listStores({
        query: buildStoresQuery({
          location: { lat: KATHMANDU_PIN.latitude, lng: KATHMANDU_PIN.longitude, label: '' },
          limit: CATALOG_STORE_LIMIT,
        }),
      }),
      client.operations
        .getHomeFeed({
          query: {
            latitude: KATHMANDU_PIN.latitude,
            longitude: KATHMANDU_PIN.longitude,
            district: 'Kathmandu',
          },
        })
        .catch(() => null),
      query.trim() === ''
        ? Promise.resolve(null)
        : client.operations.getSearchSuggestions({ query: { q: query.trim() } }).catch(() => null),
    ]);

    const flashVariantIds = new Set(
      liveFlashDeals(feed?.flashDeals ?? [], Date.now()).map((deal) => deal.variantId),
    );
    const catalogs = await Promise.all(
      storesPage.items.map(async (store) => {
        try {
          const page = await client.operations.getStoreCatalog({
            path: { id: store.id },
            query: { limit: CATALOG_PRODUCTS_PER_STORE },
          });
          return { store, items: page.items };
        } catch {
          return { store, items: [] as CatalogProduct[] };
        }
      }),
    );

    const entries: CatalogEntry[] = catalogs.flatMap(({ store, items }) =>
      items.map((product) => ({
        product,
        storeId: store.id,
        storeSlug: store.slug,
        storeNameEn: store.nameEn,
        storeNameNe: store.nameNe,
        storeRatingAvg: store.ratingAvg,
        isFlashDeal: product.variants.some((variant) => flashVariantIds.has(variant.id)),
      })),
    );

    return {
      entries,
      categories: feed?.categories ?? [],
      stores: storesPage.items.map((store) => ({
        id: store.id,
        slug: store.slug,
        nameEn: store.nameEn,
        nameNe: store.nameNe,
      })),
      expandedTerms: suggestions?.expandedTerms ?? [],
    };
  });
}

export type PublicReview = ApiSchema<'PublicReview'>;

/** Public store reviews for the product page (w4 ratings & reviews). */
export function fetchStoreReviews(
  locale: Locale,
  storeId: string,
): Promise<ServerResult<PublicReview[]>> {
  return attempt(locale, async () => {
    const page = await serverClient(false).operations.listStoreReviews({
      path: { id: storeId },
      query: { limit: 5 },
    });
    return page.items;
  });
}
