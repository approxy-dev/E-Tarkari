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
import { getApiClient } from '../lib/api';
import {
  SELECTED_STORE_KEY,
  SESSION_HINT_KEY,
  bootstrapSession,
  isConsoleRole,
  type ConsoleUser,
  type SessionStatus,
  type SessionUser,
} from '../lib/auth';
import type { StoreMembershipRole } from '../lib/nav';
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
 */

export type ConsoleStore = ApiSchema<'StoreResponse'>;

export interface SessionContextValue {
  status: SessionStatus;
  user: SessionUser | null;
  /** True when a session exists but its role is not a console role. */
  wrongRole: boolean;
  stores: ConsoleStore[];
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
    setUser(null);
    setStores([]);
    setSelectedStoreId(null);
    setWrongRole(isWrongRole);
    setStatus('anonymous');
  }, []);

  const loadStores = useCallback(async (forUser: SessionUser) => {
    if (forUser.role === 'admin') {
      setStores([]);
      setSelectedStoreId(null);
      return;
    }
    try {
      const mine = await getApiClient().operations.listMyStores();
      if (statusRef.current !== 'authenticated') return;
      setStores(mine);
      setSelectedStoreId((current) => {
        const preferred = current ?? readSelectedStoreId();
        return mine.some((store) => store.id === preferred) ? preferred : (mine[0]?.id ?? null);
      });
    } catch {
      // Non-fatal: nav falls back to account-role standing.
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

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const { expiresIn } = await rotateLocked();
      const profile = await getApiClient().operations.getProfile();
      if (!isConsoleRole(profile.role)) {
        becomeAnonymous(true);
        return false;
      }
      becomeAuthenticated(profile, expiresIn, expiresIn !== null);
      return true;
    } catch (error) {
      if (!isUnauthorized(error) && statusRef.current === 'authenticated') {
        scheduleRefresh(BOOTSTRAP_REFRESH_MS);
        return false;
      }
      becomeAnonymous();
      return false;
    }
  }, [becomeAnonymous, becomeAuthenticated, rotateLocked, scheduleRefresh]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let cancelled = false;
    const api = getApiClient();
    void (async () => {
      const result = await bootstrapSession({
        fetchProfile: () => api.operations.getProfile(),
        refreshSession: () => rotateLocked(),
        hasSessionHint: readHint,
        isUnauthorized,
      });
      if (cancelled) return;
      if (result.status === 'authenticated') {
        becomeAuthenticated(result.user, null);
      } else if (result.status === 'wrong_role') {
        becomeAnonymous(true);
      } else {
        if (result.clearHint) writeHint(false);
        setUser(null);
        setStatus('anonymous');
      }
    })();
    return () => {
      cancelled = true;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
    // Bootstrap runs once per mount; callbacks are stable or refs.
  }, []);

  const signIn = useCallback(
    (consoleUser: ConsoleUser, expiresIn: number) => {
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
    [becomeAuthenticated],
  );

  const logout = useCallback(async (): Promise<void> => {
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
  }, [becomeAnonymous, rotateLocked]);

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
