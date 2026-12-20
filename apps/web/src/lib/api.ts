import {
  createApiClient,
  normalizeApiBaseUrl,
  sessionAwareFetch,
  type ApiClient,
  type ApiClientConfig,
  type ApiFetch,
  type SessionFetchHooks,
} from '@etarkari/api-client';
import { readCsrfToken } from './auth';

export { DEFAULT_API_BASE_URL, normalizeApiBaseUrl } from '@etarkari/api-client';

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
 * Auth: the cookie session (T8.02, `refresh_tokens.client='web'`, httpOnly
 * access/refresh + readable CSRF cookie). The client is created with
 * `credentials: 'include'` and a `getCsrfToken` that reads the `et_csrf`
 * cookie at call time, so unsafe cookie-authenticated requests carry the
 * `X-CSRF-Token` double-submit header without call sites thinking about
 * it. No access token is held in JS for the web store; that stays the
 * mobile pattern.
 *
 * Same-origin mode: `NEXT_PUBLIC_API_URL=same-origin` (the Render
 * pilot, where web/API are separate `*.onrender.com` sites and Strict
 * cookies could never cross) makes {@link apiBaseUrl} empty, so calls
 * are relative `/api/v1/...` on this origin and the Next.js rewrite
 * proxy forwards them to `API_INTERNAL_URL` — cookies first-party and
 * host-only, CSRF readable here. See `packages/api-client/src/base-url.ts`.
 * SSR reads must then use `API_INTERNAL_URL` (server-discovery.ts):
 * Node fetch cannot resolve a relative URL.
 */
export function apiBaseUrl(): string {
  return normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);
}

/**
 * The session provider's refresh hooks, registered on mount (the
 * console's T9.09 registry, ported). The app-wide client is created
 * lazily and may exist before the provider mounts, so the fetch
 * wrapper reads the hooks through this registry at call time instead
 * of capturing them at construction. With nothing registered (SSR,
 * tests that do not opt in) responses pass through untouched.
 */
let sessionHooks: SessionFetchHooks | null = null;

export function setSessionFetchHooks(hooks: SessionFetchHooks | null): void {
  sessionHooks = hooks;
}

export interface WebApiClientOptions {
  /** Overrides the env-derived base URL (tests, SSR to an internal host). */
  baseUrl?: string;
  /** CSRF cookie reader override (tests); defaults to reading `et_csrf`. */
  getCsrfToken?: ApiClientConfig['getCsrfToken'];
  /** Fetch seam for tests; defaults to the platform fetch. */
  fetch?: ApiClientConfig['fetch'];
  /** Credentials mode override; server-side public reads pass `'omit'`. */
  credentials?: ApiClientConfig['credentials'];
  /**
   * Session-expiry hooks override (tests). Defaults to the registry
   * the session provider fills; pass `null` to disable refresh-replay.
   */
  sessionHooks?: SessionFetchHooks | null;
}

export function createWebApiClient(options: WebApiClientOptions = {}): ApiClient {
  const platformFetch = (globalThis as { fetch?: unknown }).fetch;
  const fetchImpl: ApiFetch | undefined =
    options.fetch ??
    (typeof platformFetch === 'function' ? (platformFetch as ApiFetch) : undefined);
  return createApiClient({
    baseUrl: normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()),
    credentials: options.credentials ?? 'include',
    getCsrfToken: options.getCsrfToken ?? readCsrfToken,
    // Refresh-once-then-sign-out wraps whatever fetch the client
    // uses, so every section inherits it without per-call wiring.
    fetch:
      fetchImpl === undefined
        ? undefined
        : sessionAwareFetch(fetchImpl, () =>
            options.sessionHooks === undefined ? sessionHooks : options.sessionHooks,
          ),
  });
}

/** Upload PUTs move file bytes, so they get a longer deadline than JSON calls. */
export const UPLOAD_TIMEOUT_MS = 60_000;

/**
 * Direct-fetch escape hatch with the same refresh-once discipline,
 * for the upload-grant PUTs that bypass the typed client (their body
 * is file bytes, not JSON). The `File`/`Blob` body is replayable,
 * and the replay carries the fresh CSRF header. One 60s deadline
 * spans the attempt, any refresh and the replay.
 */
export async function fetchWithSessionRefresh(
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: BodyInit;
    credentials?: RequestCredentials;
  },
): Promise<Response> {
  const wrapped = sessionAwareFetch(
    (target, requestInit) =>
      fetch(target, {
        method: requestInit.method,
        headers: requestInit.headers,
        body: init.body,
        credentials: requestInit.credentials,
        signal: requestInit.signal as AbortSignal | undefined,
      }),
    () => sessionHooks,
  );
  const response = await wrapped(url, {
    method: init.method,
    headers: init.headers,
    credentials: init.credentials,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  return response as Response;
}

let sharedClient: ApiClient | null = null;

/**
 * The app-wide client. Lazy singleton: creating it touches no network, but
 * deferring construction keeps module import side-effect-free for SSR and
 * tests.
 */
export function getApiClient(): ApiClient {
  sharedClient ??= createWebApiClient();
  return sharedClient;
}
