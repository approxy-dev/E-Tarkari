import {
  bearerSessionFetch,
  createApiClient,
  type ApiClient,
  type ApiFetch,
  type BearerSessionHooks,
} from '@etarkari/api-client';
import Constants from 'expo-constants';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl } from './api-base';
import { reportRequestOutcome } from './connectivity-bus';

export { DEFAULT_API_BASE_URL, normalizeApiBaseUrl };

/**
 * Typed-client wiring for mobile (T10.01).
 *
 * `EXPO_PUBLIC_API_URL` is the API *origin* (scheme + host + port) —
 * generated operation paths already carry `/api/v1`, so a base URL
 * ending in `/api/v1` would double the prefix and 404 every call.
 * {@link normalizeApiBaseUrl} strips that suffix so either spelling
 * keeps working (the Phase 0 `.env.example` and `app.json` extra
 * spelled it with the suffix; both now show the origin form). On a
 * physical device `localhost` is the phone, not the dev machine:
 * set `EXPO_PUBLIC_API_URL=http://<dev-machine-LAN-IP>:4000` (or the
 * Android emulator's `http://10.0.2.2:4000`).
 *
 * Auth: bearer tokens. The session provider registers the current
 * access token and the refresh hooks here; the fetch seam
 * ({@link bearerSessionFetch}) refreshes once on a 401 and replays.
 * Tokens are never logged.
 */

export function apiBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv !== undefined && fromEnv.trim() !== '') return normalizeApiBaseUrl(fromEnv);
  const extra = Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined;
  return normalizeApiBaseUrl(
    typeof extra?.apiUrl === 'string' && extra.apiUrl.trim() !== '' ? extra.apiUrl : null,
  );
}

/** App version for the force-update gate, from Expo config. */
export function appVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

/**
 * EAS project id for push-token fetch (T10.02), from the EAS config
 * or `extra.eas.projectId` in app.json. Null until EAS is set up
 * (T11.06) — push registration then reports unavailable rather
 * than guessing an id.
 */
export function easProjectId(): string | null {
  const fromEasConfig = (Constants.easConfig as { projectId?: unknown } | null)?.projectId;
  if (typeof fromEasConfig === 'string' && fromEasConfig !== '') return fromEasConfig;
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined;
  const fromExtra = extra?.eas?.projectId;
  return typeof fromExtra === 'string' && fromExtra !== '' ? fromExtra : null;
}

let currentAccessToken: string | null = null;
let sessionHooks: BearerSessionHooks | null = null;

/** Called by the session provider whenever the access token changes. */
export function setAccessToken(token: string | null): void {
  currentAccessToken = token;
}

export function getAccessToken(): string | null {
  return currentAccessToken;
}

/** Called by the session provider on mount; pass null on unmount/logout. */
export function registerSessionHooks(hooks: BearerSessionHooks | null): void {
  sessionHooks = hooks;
}

export interface MobileApiClientOptions {
  baseUrl?: string;
  /** Fetch seam for tests; defaults to the platform fetch. */
  fetch?: ApiFetch;
  getAccessToken?: () => string | null;
  hooks?: () => BearerSessionHooks | null;
}

export function createMobileApiClient(options: MobileApiClientOptions = {}): ApiClient {
  const fetchImpl: ApiFetch =
    options.fetch ??
    (async (url, init) => {
      // Connectivity inference (T10.09): any answered request —
      // even a 500 — proves the link; only a transport throw
      // counts toward offline. Outcomes carry no payload.
      try {
        const response = await fetch(url, {
          method: init.method,
          headers: init.headers,
          body: init.body,
          // The shared client's combined caller+timeout signal must
          // reach the platform fetch or the deadline is fiction.
          signal: init.signal as AbortSignal | undefined,
        });
        reportRequestOutcome('answered');
        return response as Awaited<ReturnType<ApiFetch>>;
      } catch (error) {
        reportRequestOutcome('network-failure');
        throw error;
      }
    });
  return createApiClient({
    baseUrl: normalizeApiBaseUrl(options.baseUrl ?? apiBaseUrl()),
    credentials: 'omit',
    getAccessToken: options.getAccessToken ?? getAccessToken,
    fetch: bearerSessionFetch(fetchImpl, options.hooks ?? (() => sessionHooks)),
  });
}

/** Upload PUTs move file bytes, so they get a longer deadline than JSON calls. */
export const UPLOAD_TIMEOUT_MS = 60_000;

/**
 * A deadline signal for the direct-fetch upload PUTs, which bypass
 * the typed client (and its default timeout). `AbortSignal.timeout`
 * where the runtime has it; a controller + timer where it does not
 * (older Hermes), so a hung upload surfaces instead of spinning.
 */
export function uploadTimeoutSignal(timeoutMs: number = UPLOAD_TIMEOUT_MS): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs);
  return controller.signal;
}

let sharedClient: ApiClient | null = null;

/** The app-wide client (lazy singleton; construction touches no network). */
export function getApiClient(): ApiClient {
  sharedClient ??= createMobileApiClient();
  return sharedClient;
}
