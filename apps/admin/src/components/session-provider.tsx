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
  SELECTED_STORE_KEY,
  SESSION_HINT_KEY,
  bootstrapSession,
  isConsoleRole,
  readCsrfToken,
  shouldRebootstrapOnReconnect,
  type ConsoleUser,
  type SessionStatus,
  type SessionUser,
} from '../lib/auth';
import type { StoreMembershipRole } from '../lib/nav';
import { SessionRefreshCoordinator, type RefreshOutcome } from '../lib/session-expiry';
import { useI18n } from './i18n-provider';

/**
 * Console session bootstrap (T9.01), adapted from the web store's
 * T8.02 provider with console endpoints and two additions:
 *   - role gating: a customer/rider profile behind the cookie is a
 *     wrong-role anonymous state the login page explains, never a
 *     signed-in console;
 *   - store membership: owner/staff sessions load `GET /stores/mine`
 *     and keep a selected store (the §11 store picker), whose `myRole`
 *     drives nav visibility. A failed stores load is non-fatal — nav
 *     falls back to account-role standing and the picker retries on
 *     the next sign-in.
 *
 * Refresh discipline is the web store's: one rotation on 401 only when
 * the localStorage hint says this browser signed in before, a timer
 * ahead of access-cookie expiry, and Web Locks serialisation across
 * tabs so two tabs never present the same single-use refresh token
 * (which the API treats as reuse and revokes the family).
 *
 * T9.09 closes the mid-session hole: any signed-in request that meets
 * a 401 (or CSRF 403) now goes through the same coordinator via the
 * typed client's fetch wrapper — one shared refresh attempt, one
 * replay, and only a definitively refused refresh ends the session
 * (the shell guard then redirects to login with the return path and
 * an expired notice). A transient refresh failure keeps the session
 * and lets the section show its retryable error state.
 */

export type ConsoleStore = ApiSchema<'StoreResponse'>;

export interface SessionContextValue {
  status: SessionStatus;
  user: SessionUser | null;
  /** True when a session exists but its role is not a console role. */
  wrongRole: boolean;
  stores: ConsoleStore[];
  /** True when `GET /stores/mine` failed; the picker may be incomplete. */
  storesLoadFailed: boolean;
  /** True when the last session ended by expiry, for the login notice. */
  sessionExpired: boolean;
  selectedStore: ConsoleStore | null;
  /** Membership role on the selected store, or null (admin / no store). */
  membership: StoreMembershipRole | null;
  selectStore: (storeId: string) => void;
  /** Records a just-completed login/enrollment as the session. */
  signIn: (user: ConsoleUser, expiresIn: number) => void;
  refresh: () => Promise<boolean>;
  logout: () => Promise<void>;
  reloadStores: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const REFRESH_MARGIN_MS = 60_000;
const BOOTSTRAP_REFRESH_MS = 7 * 60_000;
const RECENT_ROTATION_MS = 60_000;

function readHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) !== null;
  } catch {
    return false;
  }
}

function writeHint(present: boolean): void {
  try {
    if (present) window.localStorage.setItem(SESSION_HINT_KEY, String(Date.now()));
    else window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Storage can be unavailable; the session still works.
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

function readSelectedStoreId(): string | null {
  try {
    return window.localStorage.getItem(SELECTED_STORE_KEY);
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { setLocale } = useI18n();
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [wrongRole, setWrongRole] = useState(false);
  const [stores, setStores] = useState<ConsoleStore[]>([]);
  const [storesLoadFailed, setStoresLoadFailed] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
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

  const becomeAnonymous = useCallback((isWrongRole = false) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    writeHint(false);
    statusRef.current = 'anonymous';
    setUser(null);
    setStores([]);
    setStoresLoadFailed(false);
    setSelectedStoreId(null);
    setWrongRole(isWrongRole);
    setStatus('anonymous');
  }, []);

  // One coordinator per provider mount: concurrent 401s share its
  // single refresh attempt, and its onExpired is the one place a
  // refused refresh turns into a logout + login notice (T9.09).
  const coordinatorRef = useRef<SessionRefreshCoordinator | null>(null);
  coordinatorRef.current ??= new SessionRefreshCoordinator(() => {
    setSessionExpired(true);
    becomeAnonymous();
  });
  const coordinator = coordinatorRef.current;

  const loadStores = useCallback(async (forUser: SessionUser) => {
    if (forUser.role === 'admin') {
      setStores([]);
      setStoresLoadFailed(false);
      setSelectedStoreId(null);
      return;
    }
    try {
      const mine = await getApiClient().operations.listMyStores();
      if (statusRef.current !== 'authenticated') return;
      setStoresLoadFailed(false);
      setStores(mine);
      setSelectedStoreId((current) => {
        const preferred = current ?? readSelectedStoreId();
        return mine.some((store) => store.id === preferred) ? preferred : (mine[0]?.id ?? null);
      });
    } catch {
      // Non-fatal for nav (account-role standing), but not silent
      // (T9.09): an owner whose stores failed to load must not be
      // told they have no store. The shell shows a retry banner.
      if (statusRef.current === 'authenticated') setStoresLoadFailed(true);
    }
  }, []);

  const becomeAuthenticated = useCallback(
    (nextUser: SessionUser, expiresInSeconds: number | null, rotated = false) => {
      if (rotated || !readHint()) writeHint(true);
      setUser(nextUser);
      setWrongRole(false);
      setStatus('authenticated');
      statusRef.current = 'authenticated';
      // Profile preference is the console locale record (§11).
      setLocale(nextUser.preferredLanguage, { persist: false });
      scheduleRefresh(
        expiresInSeconds === null
          ? BOOTSTRAP_REFRESH_MS
          : expiresInSeconds * 1000 - REFRESH_MARGIN_MS,
      );
      void loadStores(nextUser);
    },
    [loadStores, scheduleRefresh, setLocale],
  );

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
      const session = await api.operations.consoleRefresh({ body: {} });
      writeHint(true);
      return { expiresIn: session.expiresIn };
    };
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks) return locks.request('etarkari-console-session-refresh', rotate);
    return rotate();
  }, []);

  /**
   * One refresh attempt, classified for the coordinator. Only a 401
   * from the rotation/profile proves the session is gone (`expired`
   * → logout to login); network/5xx/429 keep the session and retry
   * on the timer (`unavailable`). Signed-out callers get
   * `not-authenticated` so bootstrap/login 401s never refresh here.
   */
  const attemptRefresh = useCallback(async (): Promise<RefreshOutcome> => {
    if (statusRef.current !== 'authenticated') return 'not-authenticated';
    try {
      const { expiresIn } = await rotateLocked();
      const profile = await getApiClient().operations.getProfile();
      if (!isConsoleRole(profile.role)) {
        becomeAnonymous(true);
        return 'not-authenticated';
      }
      becomeAuthenticated(profile, expiresIn, expiresIn !== null);
      return 'refreshed';
    } catch (error) {
      if (isUnauthorized(error)) return 'expired';
      if (statusRef.current === 'authenticated') scheduleRefresh(BOOTSTRAP_REFRESH_MS);
      return 'unavailable';
    }
  }, [becomeAnonymous, becomeAuthenticated, rotateLocked, scheduleRefresh]);

  const refresh = useCallback(
    async (): Promise<boolean> => (await coordinator.attempt(attemptRefresh)) === 'refreshed',
    [attemptRefresh, coordinator],
  );

  // Register the fetch-wrapper hooks so every typed-client request
  // inherits refresh-once-then-login (T9.09); unregister on unmount
  // so a torn-down provider never refreshes for a later mount.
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
        setSessionExpired(false);
        becomeAuthenticated(result.user, null);
      } else if (result.status === 'wrong_role') {
        becomeAnonymous(true);
      } else {
        // clearHint means a saved session's refresh was refused:
        // that is an expiry, and login should say so (T9.09). A
        // transport failure keeps the hint for the reconnect retry.
        if (result.clearHint) {
          writeHint(false);
          setSessionExpired(true);
        }
        setUser(null);
        statusRef.current = 'anonymous';
        setStatus('anonymous');
      }
    } finally {
      bootstrapInFlight.current = false;
    }
  }, [becomeAnonymous, becomeAuthenticated, coordinator, rotateLocked]);

  useEffect(() => {
    void runBootstrap();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [runBootstrap]);

  // Reopened offline, the saved cookie session bootstraps to
  // anonymous on a transport failure (hint kept). When the link
  // returns, restore it automatically instead of stranding the
  // user on the login page until a manual reload/login.
  useEffect(() => {
    const onOnline = () => {
      if (shouldRebootstrapOnReconnect(statusRef.current, readHint())) void runBootstrap();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runBootstrap]);

  const signIn = useCallback(
    (consoleUser: ConsoleUser, expiresIn: number) => {
      coordinator.reset();
      setSessionExpired(false);
      // The auth body carries the masked phone; /me carries the full
      // profile. Show what we have immediately, then reconcile.
      becomeAuthenticated({ ...consoleUser, phoneVerified: true }, expiresIn, true);
      void getApiClient()
        .operations.getProfile()
        .then((profile) => {
          if (statusRef.current === 'authenticated' && isConsoleRole(profile.role)) {
            becomeAuthenticated(profile, expiresIn);
          }
        })
        .catch(() => undefined);
    },
    [becomeAuthenticated, coordinator],
  );

  const logout = useCallback(async (): Promise<void> => {
    coordinator.reset();
    setSessionExpired(false);
    const api = getApiClient();
    try {
      await api.operations.consoleLogout({ body: {} });
    } catch (error) {
      if (isUnauthorized(error)) {
        try {
          await rotateLocked();
          await api.operations.consoleLogout({ body: {} });
        } catch {
          // Local sign-out below either way.
        }
      }
    }
    try {
      window.localStorage.removeItem(SELECTED_STORE_KEY);
    } catch {
      // Best-effort.
    }
    becomeAnonymous();
  }, [becomeAnonymous, coordinator, rotateLocked]);

  const selectStore = useCallback((storeId: string) => {
    setSelectedStoreId(storeId);
    try {
      window.localStorage.setItem(SELECTED_STORE_KEY, storeId);
    } catch {
      // Best-effort persistence.
    }
  }, []);

  const reloadStores = useCallback(async () => {
    if (user !== null) await loadStores(user);
  }, [loadStores, user]);

  const selectedStore = stores.find((store) => store.id === selectedStoreId) ?? null;
  const membership = (selectedStore?.myRole ?? null) as StoreMembershipRole | null;

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      user,
      wrongRole,
      stores,
      storesLoadFailed,
      sessionExpired,
      selectedStore,
      membership,
      selectStore,
      signIn,
      refresh,
      logout,
      reloadStores,
    }),
    [
      status,
      user,
      wrongRole,
      stores,
      storesLoadFailed,
      sessionExpired,
      selectedStore,
      membership,
      selectStore,
      signIn,
      refresh,
      logout,
      reloadStores,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (value === null) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
