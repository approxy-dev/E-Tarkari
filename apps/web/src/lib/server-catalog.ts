import {
  buildCatalogQuery,
  type CatalogProduct,
  type PublicOffer,
  type PublicOfferDetail,
  type PublicProductDetail,
  type PublicStoreDetail,
} from './catalog';
import type { Locale } from './i18n';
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
