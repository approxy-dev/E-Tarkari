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
 * against the public origin — browsers fetch those.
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
