import type { ApiFetch } from '@etarkari/shared/api-types';
import { apiBaseUrl, createWebApiClient, normalizeApiBaseUrl } from './api';
import {
  buildStoresQuery,
  type CategoryTreeNode,
  type PublicBanner,
  type PublicStore,
} from './discovery';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';
import { KATHMANDU_PIN, type HomeFeed } from './redesign';

/**
 * Server-side discovery reads (T8.03) — the SSR half of home/stores.
 *
 * What is fetched where, and why:
 *   - **Banners + categories: server, data-cached.** They are the same for
 *     every visitor, change rarely, and the API already sends
 *     `Cache-Control: public` (30s/60s). Fetching them during SSR puts
 *     real content in the first paint (SEO, no skeleton flash) and the
 *     Next data cache (`revalidate: 60`) keeps it to ~one API call a
 *     minute per process, not one per visitor.
 *   - **Store list first page: server, uncached.** `/stores?q=&category=`
 *     server-renders the point-less (rating-ordered) list so shared links
 *     and crawlers see stores; the client island then refetches with the
 *     visitor's pin from `localStorage`, which SSR cannot read. Uncached
 *     because open/closed verdicts are minute-sensitive.
 *   - **Nearby stores on home: client only.** The section is meaningless
 *     without the pin, and the pin lives in `localStorage`.
 *
 * Failure is a value, not a throw: an API outage renders the section's
 * error state with a retry, never a 500 page — the hero, shell and other
 * sections still serve. Errors funnel through `renderApiError` like
 * every other surface.
 *
 * `API_INTERNAL_URL` (server-only) overrides the public origin for SSR
 * when the API is reachable at a different address from the web server
 * (container network) than from browsers. Image URLs still resolve
 * against the public origin — browsers fetch those. In same-origin
 * mode (`NEXT_PUBLIC_API_URL=same-origin`, Render pilot) it is
 * required, not an override: the public base is relative, which Node
 * fetch cannot resolve, and it doubles as the rewrite-proxy target.
 */
export type ServerResult<T> = { ok: true; data: T } | { ok: false; error: RenderedApiError };

const REVALIDATE_SECONDS = 60;
const SERVER_FETCH_TIMEOUT_MS = 5_000;

function serverApiBaseUrl(): string {
  const internal = process.env.API_INTERNAL_URL;
  return internal ? normalizeApiBaseUrl(internal) : apiBaseUrl();
}

/** Shared SSR client factory (T8.04 catalog reads reuse the policy). */
export function serverClient(revalidate: boolean) {
  const fetchWithPolicy: ApiFetch = (url, init) =>
    fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      signal: AbortSignal.timeout(SERVER_FETCH_TIMEOUT_MS),
      ...(revalidate ? { next: { revalidate: REVALIDATE_SECONDS } } : { cache: 'no-store' }),
    } as RequestInit);
  return createWebApiClient({
    baseUrl: serverApiBaseUrl(),
    credentials: 'omit',
    getCsrfToken: () => null,
    fetch: fetchWithPolicy,
  });
}

/** Failure-as-value wrapper shared by SSR reads (see header). */
export async function attempt<T>(locale: Locale, run: () => Promise<T>): Promise<ServerResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    return { ok: false, error: renderApiError(error, locale) };
  }
}

export function fetchBanners(locale: Locale): Promise<ServerResult<PublicBanner[]>> {
  return attempt(locale, () => serverClient(true).operations.listPublicBanners());
}

export function fetchCategories(locale: Locale): Promise<ServerResult<CategoryTreeNode[]>> {
  return attempt(locale, () => serverClient(true).operations.getCategoryTree());
}

export interface InitialStores {
  items: PublicStore[];
  nextCursor: string | null;
}

export function fetchInitialStores(
  locale: Locale,
  input: { query: string; categoryId: string | null; limit: number },
): Promise<ServerResult<InitialStores>> {
  return attempt(locale, () =>
    serverClient(false).operations.listStores({
      query: buildStoresQuery({
        location: null,
        query: input.query,
        categoryId: input.categoryId,
        limit: input.limit,
      }),
    }),
  );
}

export interface PublicAppConfig {
  supportPhone: string;
  maintenance: boolean;
}

/** Public app config for the help page's support number (T8.08). */
export function fetchAppConfig(locale: Locale): Promise<ServerResult<PublicAppConfig>> {
  return attempt(locale, async () => {
    const config = await serverClient(true).operations.getAppConfig();
    return { supportPhone: config.supportPhone, maintenance: config.maintenance };
  });
}

/**
 * Every public store slug for the sitemap (T8.08): cursor-walk
 * `GET /stores` at the API's max page size, bounded so a pathological
 * catalogue can never make sitemap generation unbounded (20 pages =
 * 2,000 stores, far past pilot scale; the bound is recorded in
 * phase8-notes §8). Data-cached like banners/categories — slugs change
 * rarely and a sitemap is not minute-live.
 */
export const SITEMAP_STORE_PAGE_LIMIT = 100;
export const SITEMAP_STORE_MAX_PAGES = 20;

export function fetchAllStoreSlugs(locale: Locale): Promise<ServerResult<string[]>> {
  return attempt(locale, async () => {
    const slugs: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < SITEMAP_STORE_MAX_PAGES; page += 1) {
      const result = await serverClient(true).operations.listStores({
        query: buildStoresQuery({ location: null, cursor, limit: SITEMAP_STORE_PAGE_LIMIT }),
      });
      for (const store of result.items) slugs.push(store.slug);
      cursor = result.nextCursor;
      if (cursor === null) break;
    }
    return slugs;
  });
}

/**
 * Home feed (redesign Phase F API): banners, flash deals, featured
 * categories, just-for-you and nearby stores in one public read,
 * pinned to Kathmandu (Thamel) until the visitor sets a location —
 * the API defaults the same way, the explicit pin documents intent.
 * Uncached: flash-deal windows/stock are minute-live.
 */
export function fetchHomeFeed(locale: Locale): Promise<ServerResult<HomeFeed>> {
  return attempt(locale, () =>
    serverClient(false).operations.getHomeFeed({
      query: {
        latitude: KATHMANDU_PIN.latitude,
        longitude: KATHMANDU_PIN.longitude,
        district: 'Kathmandu',
      },
    }),
  );
}
