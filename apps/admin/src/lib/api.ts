import { createApiClient, type ApiClient, type ApiClientConfig } from '@etarkari/shared/api-types';
import { readCsrfToken } from './auth';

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

export interface ConsoleApiClientOptions {
  /** Overrides the env-derived base URL (tests, SSR to an internal host). */
  baseUrl?: string;
  /** CSRF cookie reader override (tests); defaults to reading `et_csrf`. */
  getCsrfToken?: ApiClientConfig['getCsrfToken'];
  /** Fetch seam for tests; defaults to the platform fetch. */
  fetch?: ApiClientConfig['fetch'];
  /** Credentials mode override; defaults to `'include'` (cookie session). */
  credentials?: ApiClientConfig['credentials'];
}

export function createConsoleApiClient(options: ConsoleApiClientOptions = {}): ApiClient {
  return createApiClient({
    baseUrl: normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()),
    credentials: options.credentials ?? 'include',
    getCsrfToken: options.getCsrfToken ?? readCsrfToken,
    fetch: options.fetch,
  });
}

let sharedClient: ApiClient | null = null;

/** The app-wide client. Lazy so module import stays side-effect-free. */
export function getApiClient(): ApiClient {
  sharedClient ??= createConsoleApiClient();
  return sharedClient;
}
