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
 * Typed-client wiring for the admin/store console (T9.01).
 *
 * Same contract as the web store (T8.01/T8.02), adapted for the console
 * origin: `NEXT_PUBLIC_API_URL` is the API *origin* (the generated
 * operation paths already carry `/api/v1`; a trailing `/api/v1` in a
 * deployed env is stripped so the Phase 0 spelling keeps working), and
 * auth is the console cookie session from T2.13 — httpOnly `et_at`/`et_rt`
 * plus the readable `et_csrf`, echoed as `X-CSRF-Token` on unsafe methods
 * by the shared client. No token is ever held in JS.
 *
 * Origin note: credentialled CORS is allowlisted per origin on the API
 * (`CONSOLE_ORIGINS`, default `http://localhost:3001`). Serving this app
 * from any other origin without adding it there makes every call fail in
 * the browser even though curl works — the classic console smoke trap,
 * recorded in phase9-notes §1.
 *
 * Same-origin mode: `NEXT_PUBLIC_API_URL=same-origin` (the Render
 * pilot, where admin/API are separate `*.onrender.com` sites and
 * Strict cookies could never cross) makes {@link apiBaseUrl} empty, so
 * calls are relative `/api/v1/...` on this origin and the Next.js
 * rewrite proxy forwards them to `API_INTERNAL_URL` — cookies
 * first-party and host-only, CSRF readable here, no CORS involved.
 * See `packages/api-client/src/base-url.ts`.
 */
export function apiBaseUrl(): string {
  return normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);
}

/**
 * The session provider's refresh hooks (T9.09), registered on mount.
 * The app-wide client is created lazily and may exist before the
 * provider mounts, so the fetch wrapper reads the hooks through this
 * registry at call time instead of capturing them at construction.
 * With nothing registered (SSR, tests that do not opt in) responses
 * pass through untouched.
 */
let sessionHooks: SessionFetchHooks | null = null;

export function setSessionFetchHooks(hooks: SessionFetchHooks | null): void {
  sessionHooks = hooks;
}

export interface ConsoleApiClientOptions {
  /** Overrides the env-derived base URL (tests, SSR to an internal host). */
  baseUrl?: string;
  /** CSRF cookie reader override (tests); defaults to reading `et_csrf`. */
  getCsrfToken?: ApiClientConfig['getCsrfToken'];
  /** Fetch seam for tests; defaults to the platform fetch. */
  fetch?: ApiClientConfig['fetch'];
  /** Credentials mode override; defaults to `'include'` (cookie session). */
  credentials?: ApiClientConfig['credentials'];
  /**
   * Session-expiry hooks override (tests). Defaults to the registry
   * the session provider fills; pass `null` to disable refresh-replay.
   */
  sessionHooks?: SessionFetchHooks | null;
}

export function createConsoleApiClient(options: ConsoleApiClientOptions = {}): ApiClient {
  const platformFetch = (globalThis as { fetch?: unknown }).fetch;
  const fetchImpl: ApiFetch | undefined =
    options.fetch ??
    (typeof platformFetch === 'function' ? (platformFetch as ApiFetch) : undefined);
  return createApiClient({
    baseUrl: normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()),
    credentials: options.credentials ?? 'include',
    getCsrfToken: options.getCsrfToken ?? readCsrfToken,
    // Refresh-once-then-login wraps whatever fetch the client uses,
    // so every section inherits it without per-call wiring (T9.09).
    fetch:
      fetchImpl === undefined
        ? undefined
        : sessionAwareFetch(fetchImpl, () =>
            options.sessionHooks === undefined ? sessionHooks : options.sessionHooks,
          ),
  });
}

/**
 * Direct-fetch escape hatch with the same refresh-once discipline
 * (T9.09), for the upload-grant PUTs that bypass the typed client
 * (their body is file bytes, not JSON). The `File`/`Blob` body is
 * replayable, and the replay carries the fresh CSRF header.
 */
/** Upload PUTs move file bytes, so they get a longer deadline than JSON calls. */
export const UPLOAD_TIMEOUT_MS = 60_000;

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
    // One deadline across the attempt, any refresh and the replay:
    // a hung upload must surface as an error, not spin forever.
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  return response as Response;
}

let sharedClient: ApiClient | null = null;

/** The app-wide client. Lazy so module import stays side-effect-free. */
export function getApiClient(): ApiClient {
  sharedClient ??= createConsoleApiClient();
  return sharedClient;
}
