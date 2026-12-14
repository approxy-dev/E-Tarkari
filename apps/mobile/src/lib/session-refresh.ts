import type { ApiFetch, ApiFetchInit, ApiFetchResponse } from '@etarkari/shared/api-types';

/**
 * Refresh-on-401 for bearer sessions (T10.01), adapted from the
 * console's T9.09 coordinator (apps/admin/src/lib/session-expiry.ts)
 * to mobile's shape: no cookies, no CSRF — the replay carries the
 * fresh `Authorization: Bearer …` header instead.
 *
 * The shape, same as the console's:
 *   - {@link SessionRefreshCoordinator} owns the one in-flight
 *     refresh. Concurrent 401s await the same attempt — no stampede,
 *     and the single-use rotating refresh token is presented once
 *     (presenting it twice would trip the API's reuse detection and
 *     revoke the family). A definitively refused refresh (`expired`)
 *     latches and fires `onExpired` exactly once per episode;
 *     `reset()` (sign-in) starts a new episode and orphans any
 *     in-flight attempt so it cannot expire the new session.
 *   - {@link bearerSessionFetch} wraps the typed client's fetch
 *     seam: a 401 on a non-auth request triggers one refresh and one
 *     replay with the new access token. Replay is safe because the
 *     401 comes from the auth guard before any handler — the request
 *     had no effect. Auth endpoints never trigger a refresh: their
 *     401 means bad credentials/token and refreshing would loop.
 *   - A transient refresh failure (`unavailable`: network/5xx/429)
 *     never logs the user out; the original 401 stands and the next
 *     request may refresh again. Only `expired` ends the session.
 */

export type RefreshOutcome =
  /** Session rotated; the original request may be replayed. */
  | 'refreshed'
  /** The API refused the refresh: the session is gone, log out. */
  | 'expired'
  /** Refresh could not complete (network/5xx/429); keep the session. */
  | 'unavailable'
  /** No signed-in session to refresh (login/bootstrap own those 401s). */
  | 'not-authenticated';

export class SessionRefreshCoordinator {
  private inFlight: Promise<RefreshOutcome> | null = null;
  private expiredLatched = false;
  private generation = 0;

  constructor(private readonly onExpired: () => void) {}

  attempt(doRefresh: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
    if (this.expiredLatched) return Promise.resolve('expired');
    if (this.inFlight !== null) return this.inFlight;
    const generation = this.generation;
    const run = (async (): Promise<RefreshOutcome> => {
      let outcome: RefreshOutcome;
      try {
        outcome = await doRefresh();
      } catch {
        // A throwing refresh is indistinguishable from a transport
        // failure; never log the user out on an unclassified shape.
        outcome = 'unavailable';
      }
      if (outcome === 'expired' && generation === this.generation) {
        this.expiredLatched = true;
        this.onExpired();
      }
      return outcome;
    })();
    this.inFlight = run;
    void run.finally(() => {
      if (this.inFlight === run) this.inFlight = null;
    });
    return run;
  }

  /** Refresh succeeded but the replay still 401'd: session revoked mid-flight. */
  expireNow(): void {
    if (this.expiredLatched) return;
    this.expiredLatched = true;
    this.onExpired();
  }

  /** New episode (sign-in / explicit logout). */
  reset(): void {
    this.generation += 1;
    this.expiredLatched = false;
    this.inFlight = null;
  }

  get isExpiredLatched(): boolean {
    return this.expiredLatched;
  }
}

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

export function isRefreshExcludedUrl(url: string): boolean {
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
    if (active === null || isRefreshExcludedUrl(url)) return response;

    const outcome = await active.refresh();
    if (outcome !== 'refreshed') return response;

    const replayed = await fetchImpl(url, replayInit(init, active.getAccessToken()));
    if (replayed.status === 401) active.expireNow();
    return replayed;
  };
}
