import { createApiClient, type ApiClient, type ApiClientConfig } from '@etarkari/shared/api-types';

/**
 * Typed-client wiring for the customer web store (T8.01).
 *
 * `NEXT_PUBLIC_API_URL` is the API *origin* (scheme + host + port, optional
 * path prefix) — the generated operation paths already carry `/api/v1`
 * (`OPERATION_ROUTES` in `packages/shared`), so a base URL ending in
 * `/api/v1` would double the prefix and 404 every call. The Phase 0
 * `.env.example` spelled it with the suffix; {@link normalizeApiBaseUrl}
 * strips a trailing `/api/v1` so either spelling in a deployed env keeps
 * working, and the example now shows the canonical origin form.
 *
 * Auth seam: T8.02 adds the cookie session (`refresh_tokens.client='web'`,
 * httpOnly refresh + readable CSRF cookie). The client is therefore created
 * with `credentials: 'include'` from day one — public catalog calls are
 * unaffected, and T8.02 only has to supply `getCsrfToken` (reading the
 * `et_csrf` cookie) instead of re-plumbing every call site. No access token
 * is held in JS for the web store; that stays the mobile pattern.
 */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000';

export function normalizeApiBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_API_BASE_URL;
  return trimmed.replace(/\/api\/v1$/, '');
}

export function apiBaseUrl(): string {
  return normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);
}

export interface WebApiClientOptions {
  /** Overrides the env-derived base URL (tests, SSR to an internal host). */
  baseUrl?: string;
  /** CSRF cookie reader, supplied by T8.02's session bootstrap. */
  getCsrfToken?: ApiClientConfig['getCsrfToken'];
  /** Fetch seam for tests; defaults to the platform fetch. */
  fetch?: ApiClientConfig['fetch'];
}

export function createWebApiClient(options: WebApiClientOptions = {}): ApiClient {
  return createApiClient({
    baseUrl: normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()),
    credentials: 'include',
    getCsrfToken: options.getCsrfToken,
    fetch: options.fetch,
  });
}

let sharedClient: ApiClient | null = null;

/**
 * The app-wide client. Lazy singleton: creating it touches no network, but
 * deferring construction keeps module import side-effect-free for SSR and
 * tests. Call sites that need a CSRF-aware client after T8.02 should take
 * the client from the session provider instead of this default.
 */
export function getApiClient(): ApiClient {
  sharedClient ??= createWebApiClient();
  return sharedClient;
}
