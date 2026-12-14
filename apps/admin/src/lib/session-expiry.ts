import type { ApiFetch, ApiFetchInit, ApiFetchResponse } from '@etarkari/shared/api-types';

/**
 * Session-expiry handling for the console (T9.09): refresh once, then
 * login — for requests made *after* sign-in, not just the bootstrap.
 *
 * Before this, only the bootstrap (`GET /me` on load) and the
 * pre-expiry timer rotated the session. A request that met an expired
 * access cookie mid-session (timer throttled in a background tab,
 * laptop slept, family revoked) surfaced as a raw 401 error banner on
 * whatever section happened to poll first, and every later poll kept
 * failing the same way until a manual reload.
 *
 * The shape here:
 *   - {@link SessionRefreshCoordinator} owns the one in-flight refresh
 *     attempt. Concurrent 401s (queue poll + badge poll + a save) all
 *     await the same attempt — no stampede, and the single-use refresh
 *     token is presented once. A failed attempt that proves the
 *     session is gone (`expired`) latches: later callers short-circuit
 *     instead of re-presenting a dead token, and `onExpired` fires
 *     exactly once per episode. `reset()` (sign-in, successful
 *     bootstrap) starts a new episode; an attempt orphaned by a reset
 *     can no longer expire the new session.
 *   - {@link sessionAwareFetch} wraps the typed client's fetch seam:
 *     a 401 (or a 403 `CSRF_INVALID`, the same expiry seen from the
 *     CSRF cookie's side) on a session request triggers one refresh
 *     and one replay of the original request with the fresh CSRF
 *     header. Replay is safe because both refusals come from guards
 *     that run before any handler — the request had no effect. Auth
 *     endpoints themselves (login, refresh, logout, OTP, register,
 *     password reset) never trigger a refresh: their 401 means "bad
 *     credentials/token", and refreshing there would loop or mask it.
 *   - A refresh that fails transiently (`unavailable`: network, 5xx,
 *     429) does not log the user out; the original 401 stands as the
 *     section's error state with retry, and the next attempt may
 *     refresh again. Only a refresh the API definitively refuses
 *     (`expired`) ends the session, via the provider's `onExpired`,
 *     after which the shell guard redirects to login carrying the
 *     return path.
 */

export type RefreshOutcome =
  /** Session rotated; the original request may be replayed. */
  | 'refreshed'
  /** The API refused the refresh: the session is gone, log out. */
  | 'expired'
  /** Refresh could not complete (network/5xx/429); keep the session. */
  | 'unavailable'
  /** No signed-in session to refresh (bootstrap/login own those 401s). */
  | 'not-authenticated';

export class SessionRefreshCoordinator {
  private inFlight: Promise<RefreshOutcome> | null = null;
  private expiredLatched = false;
  private generation = 0;

  constructor(private readonly onExpired: () => void) {}

  /**
   * Runs `doRefresh` once, sharing the attempt between concurrent
   * callers. `doRefresh` performs the rotation and reports the
   * outcome; side effects of success (new expiry timer, profile) are
   * its job, side effects of expiry are this coordinator's (latch +
   * one `onExpired`).
   */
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
        // failure here; never log the user out on an exception shape
        // we did not classify.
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

  /**
   * The refresh succeeded but the replayed request still answered
   * 401: the session was revoked between rotation and replay. Ends
   * the episode exactly like a refused refresh.
   */
  expireNow(): void {
    if (this.expiredLatched) return;
    this.expiredLatched = true;
    this.onExpired();
  }

  /** New episode (sign-in / successful bootstrap / explicit logout). */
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
 * Auth endpoints whose 401/403 must never trigger a session refresh:
 * credential checks (login, TOTP step, register, OTP, password
 * reset), the refresh itself (loop), and logout (its own rotate-once
 * dance lives in the provider). Authenticated account endpoints
 * (password change, TOTP enrollment for a signed-in owner) are
 * deliberately eligible — the provider additionally gates on a
 * signed-in status, so a pre-session enrollment token's 401 still
 * cannot trigger anything.
 */
const REFRESH_EXCLUDED_SUFFIXES = [
  '/auth/console/login',
  '/auth/console/login/totp',
  '/auth/console/register',
  '/auth/console/refresh',
  '/auth/console/logout',
  '/auth/console/password/reset',
  '/auth/otp/request',
  '/auth/otp/verify',
  '/auth/refresh',
  '/auth/logout',
  '/auth/logout-all',
  '/auth/web/refresh',
  '/auth/web/logout',
  '/auth/web/otp/verify',
] as const;

export function isRefreshExcludedUrl(url: string, method = 'GET'): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0] ?? url;
  }
  // `GET /me` is the session layer's own probe (bootstrap, refresh
  // verification): its 401 is classified there, and refreshing from
  // inside the refresh attempt would await itself. `PATCH /me`
  // (profile/language writes) stays eligible.
  if (method.toUpperCase() === 'GET' && pathname.endsWith('/api/v1/me')) return true;
  return REFRESH_EXCLUDED_SUFFIXES.some((suffix) => pathname.endsWith(suffix));
}

export interface SessionFetchHooks {
  /** One shared refresh attempt; see {@link SessionRefreshCoordinator}. */
  refresh: () => Promise<RefreshOutcome>;
  /** Refresh succeeded but the replay still 401'd: end the session. */
  expireNow: () => void;
  /** Fresh CSRF token for the replay's header, read after rotation. */
  getCsrfToken: () => string | null;
}

function replayInit(init: ApiFetchInit, csrfToken: string | null): ApiFetchInit {
  const headers = { ...init.headers };
  const existing = Object.keys(headers).find((name) => name.toLowerCase() === 'x-csrf-token');
  if (existing !== undefined) {
    if (csrfToken === null) delete headers[existing];
    else headers[existing] = csrfToken;
  } else if (csrfToken !== null && init.method.toUpperCase() !== 'GET') {
    headers['X-CSRF-Token'] = csrfToken;
  }
  return { ...init, headers };
}

/** True when a 403 body is the CSRF guard refusing a stale cookie. */
function isCsrfInvalidBody(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text);
    return (
      typeof body === 'object' &&
      body !== null &&
      (body as Record<string, unknown>).code === 'CSRF_INVALID'
    );
  } catch {
    return false;
  }
}

/**
 * Wraps a fetch implementation with refresh-once-then-login. The
 * hooks are read through a getter so the app-wide client (created
 * before the session provider mounts) picks up the provider's
 * handler when it registers, and stops when it unregisters; with no
 * handler registered every response passes through untouched.
 */
export function sessionAwareFetch(
  fetchImpl: ApiFetch,
  hooks: () => SessionFetchHooks | null,
): ApiFetch {
  return async (url, init) => {
    const response = await fetchImpl(url, init);
    if (response.status !== 401 && response.status !== 403) return response;
    const active = hooks();
    if (active === null || isRefreshExcludedUrl(url, init.method)) return response;

    let original = response;
    if (response.status === 403) {
      // Only the CSRF guard's refusal is refreshable; a role 403 is a
      // real answer. Reading the body consumes it, so hand the caller
      // a buffered copy when we do not replay.
      const text = await response.text();
      // Buffered copy keeps `ok`/`json` for direct-fetch callers
      // (upload PUTs) that read the platform Response shape.
      const buffered = Object.assign(
        {
          status: response.status,
          headers: response.headers,
          text: async () => text,
        },
        {
          ok: response.status >= 200 && response.status < 300,
          json: async () => JSON.parse(text) as unknown,
        },
      ) as ApiFetchResponse;
      if (!isCsrfInvalidBody(text)) return buffered;
      original = buffered;
    }

    const outcome = await active.refresh();
    if (outcome !== 'refreshed') return original;

    const replayed = await fetchImpl(url, replayInit(init, active.getCsrfToken()));
    if (replayed.status === 401) active.expireNow();
    return replayed;
  };
}
