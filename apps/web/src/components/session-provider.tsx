'use client';

import { ApiClientError, type ApiSchema } from '@etarkari/shared/api-types';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getApiClient, setSessionFetchHooks } from '../lib/api';
import {
  SESSION_HINT_KEY,
  bootstrapSession,
  readCsrfToken,
  shouldRebootstrapOnReconnect,
  type SessionStatus,
  type SessionUser,
} from '../lib/auth';
import { SessionRefreshCoordinator, type RefreshOutcome } from '../lib/session-expiry';

/**
 * Session bootstrap for the customer web store (T8.02).
 *
 * On mount, only if this browser has signed in before (the
 * localStorage hint): `GET /me` with the cookie session; on 401,
 * one refresh rotation and a retry. Anonymous visitors make no
 * auth call at all — no console 401 on public pages, and the
 * refresh endpoint's per-IP rate limit stays for real sessions.
 *
 * While authenticated, a timer refreshes ahead of the access cookie's
 * expiry (the verify/refresh responses carry `expiresIn`; after a plain
 * bootstrap the age of the access cookie is unknown, so the first timer
 * is a conservative half-TTL and a failed refresh falls back to the
 * bootstrap path on the next navigation). Refreshes are serialised
 * across tabs with the Web Locks API where available, coordinated by the
 * hint timestamp: two tabs refreshing the same single-use refresh token
 * concurrently would otherwise trip the API's reuse detection and revoke
 * the family for both.
 */

export interface SessionContextValue {
  status: SessionStatus;
  user: SessionUser | null;
  /** Records a just-completed login (verify response) as the session. */
  signIn: (user: ApiSchema<'WebAuthUser'>, expiresIn: number) => void;
  /** Rotates the session now; resolves false when it is gone. */
  refresh: () => Promise<boolean>;
  /** Ends the session server-side and locally. Never throws. */
  logout: () => Promise<void>;
  /** Adopts a just-saved profile (T8.07) so the header/hub agree. */
  applyProfile: (profile: SessionUser) => void;
  /**
   * Drops the local session without a server call — for account
   * deletion (T8.07), where the API already revoked every session.
   */
  clearSession: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** Refresh this long before the access cookie expires. */
const REFRESH_MARGIN_MS = 60_000;
/** First refresh delay after a bootstrap that did not reveal the TTL. */
const BOOTSTRAP_REFRESH_MS = 7 * 60_000;
/** A rotation this young was another tab's; do not rotate again. */
const RECENT_ROTATION_MS = 60_000;

function readHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The hint value is the last login/rotation time (ms). It is also the
 * cross-tab coordination signal: a tab that finds a rotation younger than
 * {@link RECENT_ROTATION_MS} knows another tab just refreshed the shared
 * cookie jar and must not present the (now rotated) refresh token again.
 */
function writeHint(present: boolean): void {
  try {
    if (present) window.localStorage.setItem(SESSION_HINT_KEY, String(Date.now()));
    else window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Storage can be unavailable (private mode); the session still works,
    // bootstrap just cannot tell a returning user from a new visitor.
  }
}

function rotatedRecently(): boolean {
  try {
    const raw = window.localStorage.getItem(SESSION_HINT_KEY);
    const at = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(at) && Date.now() - at < RECENT_ROTATION_MS;
  } catch {
    return false;
  }
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 401;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const timer = useRef<number | null>(null);
  const statusRef = useRef<SessionStatus>('loading');
  statusRef.current = status;

  const scheduleRefresh = useCallback((delayMs: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        void refreshRef.current();
      },
      Math.max(5_000, delayMs),
    );
  }, []);

  const becomeAnonymous = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    writeHint(false);
    statusRef.current = 'anonymous';
    setUser(null);
    setStatus('anonymous');
  }, []);

  // One coordinator per provider mount: concurrent 401s share its
  // single refresh attempt, and its onExpired is the one place a
  // refused refresh turns into a sign-out.
  const coordinatorRef = useRef<SessionRefreshCoordinator | null>(null);
  coordinatorRef.current ??= new SessionRefreshCoordinator(() => {
    becomeAnonymous();
  });
  const coordinator = coordinatorRef.current;

  const becomeAuthenticated = useCallback(
    (nextUser: SessionUser, expiresInSeconds: number | null, rotated = false) => {
      // Only an actual login/rotation stamps the hint; a profile read
      // must not impersonate one for the other tabs' coordination.
      if (rotated || !readHint()) writeHint(true);
      setUser(nextUser);
      statusRef.current = 'authenticated';
      setStatus('authenticated');
      scheduleRefresh(
        expiresInSeconds === null
          ? BOOTSTRAP_REFRESH_MS
          : expiresInSeconds * 1000 - REFRESH_MARGIN_MS,
      );
    },
    [scheduleRefresh],
  );

  /**
   * One rotation, serialised across tabs. Inside the lock, a rotation
   * another tab just performed (fresh hint timestamp + working /me)
   * short-circuits: presenting the shared refresh cookie again would be
   * the rotated token, which the API treats as theft and revokes the
   * family for every tab.
   */
  const rotateLocked = useCallback(async (): Promise<{ expiresIn: number | null }> => {
    const api = getApiClient();
    const rotate = async (): Promise<{ expiresIn: number | null }> => {
      if (rotatedRecently()) {
        try {
          await api.operations.getProfile();
          return { expiresIn: null };
        } catch {
          // Hint was fresh but the session is not usable; rotate for real.
        }
      }
      const session = await api.operations.webRefresh({ body: {} });
      writeHint(true);
      return { expiresIn: session.expiresIn };
    };
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks) return locks.request('etarkari-session-refresh', rotate);
    return rotate();
  }, []);

  /**
   * One refresh attempt, classified for the coordinator. Only a 401
   * from the rotation/profile proves the session is gone (`expired`
   * → sign out); network/5xx/429 keep the session and retry on the
   * timer (`unavailable`). Signed-out callers get
   * `not-authenticated` so bootstrap/login 401s never refresh here.
   */
  const attemptRefresh = useCallback(async (): Promise<RefreshOutcome> => {
    if (statusRef.current !== 'authenticated') return 'not-authenticated';
    try {
      const { expiresIn } = await rotateLocked();
      const profile = await getApiClient().operations.getProfile();
      becomeAuthenticated(profile, expiresIn, expiresIn !== null);
      return 'refreshed';
    } catch (error) {
      if (isUnauthorized(error)) return 'expired';
      if (statusRef.current === 'authenticated') scheduleRefresh(BOOTSTRAP_REFRESH_MS);
      return 'unavailable';
    }
  }, [becomeAuthenticated, rotateLocked, scheduleRefresh]);

  const refresh = useCallback(
    async (): Promise<boolean> => (await coordinator.attempt(attemptRefresh)) === 'refreshed',
    [attemptRefresh, coordinator],
  );

  // Register the fetch-wrapper hooks so every typed-client request
  // inherits refresh-once-then-sign-out; unregister on unmount so a
  // torn-down provider never refreshes for a later mount.
  useEffect(() => {
    setSessionFetchHooks({
      refresh: () => coordinator.attempt(attemptRefresh),
      expireNow: () => {
        if (statusRef.current === 'authenticated') coordinator.expireNow();
      },
      getCsrfToken: readCsrfToken,
    });
    return () => setSessionFetchHooks(null);
  }, [attemptRefresh, coordinator]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const bootstrapInFlight = useRef(false);
  const runBootstrap = useCallback(async (): Promise<void> => {
    if (bootstrapInFlight.current) return;
    bootstrapInFlight.current = true;
    try {
      const api = getApiClient();
      const result = await bootstrapSession({
        fetchProfile: () => api.operations.getProfile(),
        refreshSession: () => rotateLocked(),
        hasSessionHint: readHint,
        isUnauthorized,
      });
      if (result.status === 'authenticated') {
        coordinator.reset();
        becomeAuthenticated(result.user, null);
      } else {
        if (result.clearHint) writeHint(false);
        setUser(null);
        statusRef.current = 'anonymous';
        setStatus('anonymous');
      }
    } finally {
      bootstrapInFlight.current = false;
    }
  }, [becomeAuthenticated, coordinator, rotateLocked]);

  useEffect(() => {
    void runBootstrap();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [runBootstrap]);

  // Reopened offline, the saved cookie session bootstraps to
  // anonymous on a transport failure (hint kept). When the link
  // returns, restore it automatically instead of stranding the
  // user on a logged-out UI until a manual reload/login.
  useEffect(() => {
    const onOnline = () => {
      if (shouldRebootstrapOnReconnect(statusRef.current, readHint())) void runBootstrap();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runBootstrap]);

  const signIn = useCallback(
    (webUser: ApiSchema<'WebAuthUser'>, expiresIn: number) => {
      coordinator.reset();
      // The verify body carries the masked phone; /me carries the full
      // profile. Show what we have immediately, then reconcile.
      becomeAuthenticated(
        {
          id: webUser.id,
          role: webUser.role,
          fullName: webUser.fullName,
          phone: webUser.phone,
          email: null,
          preferredLanguage: webUser.preferredLanguage,
          status: webUser.status,
          phoneVerified: true,
        },
        expiresIn,
        true,
      );
      void getApiClient()
        .operations.getProfile()
        .then((profile) => {
          if (statusRef.current === 'authenticated') {
            becomeAuthenticated(profile, expiresIn);
          }
        })
        .catch(() => undefined);
    },
    [becomeAuthenticated, coordinator],
  );

  const logout = useCallback(async (): Promise<void> => {
    coordinator.reset();
    const api = getApiClient();
    try {
      await api.operations.webLogout({ body: {} });
    } catch (error) {
      // An expired access cookie 401s the logout while the refresh family
      // is still alive: rotate once and retry, so logout actually ends
      // the server session instead of only the local UI.
      if (isUnauthorized(error)) {
        try {
          await rotateLocked();
          await api.operations.webLogout({ body: {} });
        } catch {
          // Fall through: local sign-out below either way.
        }
      }
      // The local session ends regardless: a failed logout call (offline,
      // dead refresh token) must not trap the user in a signed-in UI.
    }
    becomeAnonymous();
  }, [becomeAnonymous, coordinator, rotateLocked]);

  const applyProfile = useCallback((profile: SessionUser) => {
    if (statusRef.current === 'authenticated') setUser(profile);
  }, []);

  const clearSession = useCallback(() => {
    coordinator.reset();
    becomeAnonymous();
  }, [becomeAnonymous, coordinator]);

  const value = useMemo<SessionContextValue>(
    () => ({ status, user, signIn, refresh, logout, applyProfile, clearSession }),
    [status, user, signIn, refresh, logout, applyProfile, clearSession],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (value === null) {
    throw new Error('useSession must be used inside <SessionProvider>');
  }
  return value;
}
