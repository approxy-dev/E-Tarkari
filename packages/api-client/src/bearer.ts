import type { ApiFetch, ApiFetchInit, ApiFetchResponse } from '@etarkari/shared/api-types';
import type { RefreshOutcome } from './session';

/**
 * Refresh-on-401 for bearer sessions (E-Tarkari + E-Rider apps),
 * moved here from the combined mobile app in redesign Phase E so
 * both split apps share one seam next to the cookie variant
 * (`session.ts`). No cookies, no CSRF: the replay carries the fresh
 * `Authorization: Bearer …` header. The single-flight/latch
 * discipline is {@link SessionRefreshCoordinator} in `session.ts`;
 * a transient refresh failure (`unavailable`) never logs the user
 * out, only a definitively refused refresh (`expired`) does.
 */

/**
 * Auth endpoints whose 401 must never trigger a refresh: credential
 * checks (OTP request/verify), the refresh itself (loop), and
 * logout (the provider owns its ending). Everything else with a
 * bearer token is eligible — including `GET /me`, which on mobile
 * is an ordinary authenticated read (unlike the console, there is
 * no cookie bootstrap probe to protect from self-await).
 */
const REFRESH_EXCLUDED_SUFFIXES = [
  '/auth/otp/request',
  '/auth/otp/verify',
  '/auth/refresh',
  '/auth/logout',
  '/auth/logout-all',
  '/auth/console/login',
  '/auth/console/refresh',
  '/auth/web/otp/verify',
  '/auth/web/refresh',
  '/auth/web/logout',
] as const;

export function isBearerRefreshExcludedUrl(url: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0] ?? url;
  }
  return REFRESH_EXCLUDED_SUFFIXES.some((suffix) => pathname.endsWith(suffix));
}

export interface BearerSessionHooks {
  /** One shared refresh attempt; see {@link SessionRefreshCoordinator}. */
  refresh: () => Promise<RefreshOutcome>;
  /** Refresh succeeded but the replay still 401'd: end the session. */
  expireNow: () => void;
  /** Fresh access token for the replay's header, read after rotation. */
  getAccessToken: () => string | null;
}

function replayInit(init: ApiFetchInit, accessToken: string | null): ApiFetchInit {
  const headers = { ...init.headers };
  const existing = Object.keys(headers).find((name) => name.toLowerCase() === 'authorization');
  if (existing !== undefined) delete headers[existing];
  if (accessToken !== null && accessToken !== '') {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return { ...init, headers };
}

/**
 * Wraps a fetch implementation with refresh-once-then-logout. Hooks
 * are read through a getter so the app-wide client (created before
 * the session provider mounts) picks up the provider's handler when
 * it registers; with no handler every response passes through.
 */
export function bearerSessionFetch(
  fetchImpl: ApiFetch,
  hooks: () => BearerSessionHooks | null,
): ApiFetch {
  return async (url, init) => {
    const response: ApiFetchResponse = await fetchImpl(url, init);
    if (response.status !== 401) return response;
    const active = hooks();
    if (active === null || isBearerRefreshExcludedUrl(url)) return response;

    const outcome = await active.refresh();
    if (outcome !== 'refreshed') return response;

    const replayed = await fetchImpl(url, replayInit(init, active.getAccessToken()));
    if (replayed.status === 401) active.expireNow();
    return replayed;
  };
}
