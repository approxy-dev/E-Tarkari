import {
  ApiClientError,
  createApiClient,
  normalizeApiBaseUrl,
  sessionAwareFetch,
  type ApiClient,
  type ApiClientConfig,
  type ApiFetch,
  type SessionFetchHooks,
} from '@etarkari/api-client';
import { isErrorCode } from '@etarkari/shared/constants';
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

export type ApiRequestMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

const UNSAFE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Typed escape hatch for endpoints the generated client does not
 * carry yet (the rider deletion-request contract landed ahead of
 * its OpenAPI operations). Same discipline as the typed client:
 * cookie credentials, CSRF echoed on unsafe methods,
 * refresh-once replay via {@link sessionAwareFetch}, 15s deadline,
 * error envelope → {@link ApiClientError} so `renderApiError`
 * works unchanged. `path` is the full API path including
 * `/api/v1`. Callers wrap this in a local typed function (see
 * lib/rider-deletion.ts); once the operation is generated, delete
 * the wrapper.
 */
export async function apiRequest<T>(
  method: ApiRequestMethod,
  path: string,
  body?: unknown,
  options: ConsoleApiClientOptions = {},
): Promise<T> {
  const platformFetch = (globalThis as { fetch?: unknown }).fetch;
  const rawFetch: ApiFetch | undefined =
    options.fetch ??
    (typeof platformFetch === 'function' ? (platformFetch as ApiFetch) : undefined);
  if (rawFetch === undefined) {
    throw new ApiClientError({
      status: 0,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
    });
  }
  const fetchImpl = sessionAwareFetch(rawFetch, () =>
    options.sessionHooks === undefined ? sessionHooks : options.sessionHooks,
  );
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (UNSAFE_METHODS.has(method)) {
    const csrf = await (options.getCsrfToken ?? readCsrfToken)();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const base = normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()).replace(/\/+$/, '');
  let response: Awaited<ReturnType<ApiFetch>>;
  let text: string;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: options.credentials ?? 'include',
      signal: AbortSignal.timeout(15_000),
    });
    text = await response.text();
  } catch (error) {
    throw new ApiClientError({
      status: 0,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
      cause: error,
    });
  }
  let parsed: unknown;
  if (text !== '') {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new ApiClientError({
        status: response.status,
        code: 'INTERNAL_ERROR',
        messageKey: 'errors.INTERNAL_ERROR',
        requestId: response.headers.get('x-request-id'),
        body: text,
      });
    }
  }
  if (response.status < 200 || response.status >= 300) {
    const envelope =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
    if (
      envelope !== null &&
      isErrorCode(envelope.code) &&
      typeof envelope.messageKey === 'string'
    ) {
      throw new ApiClientError({
        status: response.status,
        code: envelope.code,
        messageKey: envelope.messageKey,
        params: envelope.params as never,
        requestId: typeof envelope.requestId === 'string' ? envelope.requestId : null,
        body: parsed,
      });
    }
    throw new ApiClientError({
      status: response.status,
      code: 'INTERNAL_ERROR',
      messageKey: 'errors.INTERNAL_ERROR',
      requestId: response.headers.get('x-request-id'),
      body: parsed,
    });
  }
  return parsed as T;
}
