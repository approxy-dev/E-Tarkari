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
import { Platform } from 'react-native';
import { apiBaseUrl, appVersion, getApiClient, registerSessionHooks, setAccessToken } from './api';
import { decideConfigGate, type AppConfig, type ConfigGateDecision } from './config-gate';
import {
  DEFAULT_LOCALE,
  loadStoredLocale,
  storeLocale,
  translatorFor,
  type Locale,
  type Translator,
} from './i18n';
import type { SessionStatus } from './routing';
import { SessionRefreshCoordinator, type RefreshOutcome } from './session-refresh';
import { tokenStore, type StoredSession } from './token-store';

/**
 * App-wide state (T10.01): language, the cold-start config gate and
 * the bearer session, in one provider because they interlock —
 * the config's `defaultLanguage` seeds the first-run language, the
 * profile's `preferredLanguage` overrides it at sign-in, and the
 * gate must pass before any auth screen shows.
 *
 * Session lifecycle: sign-in stores the token pair (token-store.ts;
 * memory-only until expo-secure-store lands) and resets the refresh
 * coordinator for a new episode. A 401 anywhere refreshes once via
 * the coordinator and replays (session-refresh.ts); a refused
 * refresh clears the session and raises `sessionExpiredNotice` so
 * the login screen can say why. Explicit logout calls
 * `POST /auth/logout` best-effort (the local session ends either
 * way) and clears storage.
 */

export type MobileUser = StoredSession['user'];

interface AppState {
  locale: Locale;
  t: Translator;
  /** False until the user picks a language (first run) or one was stored. */
  languageChosen: boolean;
  setLocale: (locale: Locale) => void;
  gate: ConfigGateDecision;
  retryConfig: () => void;
  config: AppConfig | null;
  sessionStatus: SessionStatus;
  user: MobileUser | null;
  sessionExpiredNotice: boolean;
  clearSessionExpiredNotice: () => void;
  signIn: (auth: ApiSchema<'MobileAuthResponse'>) => Promise<void>;
  signOut: () => Promise<void>;
}

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (state === null) throw new Error('useApp outside AppProvider');
  return state;
}

type ConfigInput =
  { status: 'loading' } | { status: 'error' } | { status: 'loaded'; config: AppConfig };

export function AppProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => loadStoredLocale() ?? DEFAULT_LOCALE);
  const [languageChosen, setLanguageChosen] = useState<boolean>(() => loadStoredLocale() !== null);
  const [configInput, setConfigInput] = useState<ConfigInput>({ status: 'loading' });
  const [configAttempt, setConfigAttempt] = useState(0);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<MobileUser | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const sessionRef = useRef<StoredSession | null>(null);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setLanguageChosen(true);
    storeLocale(next);
  }, []);

  // Config gate fetch (cold start + retry).
  useEffect(() => {
    let cancelled = false;
    setConfigInput({ status: 'loading' });
    getApiClient()
      .operations.getAppConfig()
      .then((config) => {
        if (cancelled) return;
        setConfigInput({ status: 'loaded', config });
        // First-run language seed: only until the user chooses.
        setLanguageChosen((chosen) => {
          if (!chosen) setLocaleState(config.defaultLanguage);
          return chosen;
        });
      })
      .catch(() => {
        if (!cancelled) setConfigInput({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [configAttempt]);

  const retryConfig = useCallback(() => setConfigAttempt((n) => n + 1), []);

  const endSession = useCallback(async (expired: boolean) => {
    sessionRef.current = null;
    setAccessToken(null);
    setUser(null);
    setSessionStatus('signed-out');
    if (expired) setSessionExpiredNotice(true);
    await tokenStore.clear();
  }, []);

  const coordinatorRef = useRef<SessionRefreshCoordinator | null>(null);
  coordinatorRef.current ??= new SessionRefreshCoordinator(() => {
    void endSession(true);
  });

  const doRefresh = useCallback(async (): Promise<RefreshOutcome> => {
    const current = sessionRef.current;
    if (current === null) return 'not-authenticated';
    try {
      const pair = await getApiClient().operations.refreshSession({
        body: { refreshToken: current.refreshToken },
      });
      const next: StoredSession = {
        ...current,
        accessToken: pair.accessToken,
        refreshToken: pair.refreshToken,
        accessExpiresAt: Date.now() + pair.expiresIn * 1000,
      };
      sessionRef.current = next;
      setAccessToken(next.accessToken);
      await tokenStore.save(next);
      return 'refreshed';
    } catch (error) {
      // A 401 here is the API definitively refusing (REFRESH_INVALID /
      // REFRESH_REUSED / ACCOUNT_UNAVAILABLE): the session is gone.
      // Anything else (network, 5xx, 429) keeps the session.
      if (error instanceof ApiClientError && error.status === 401) return 'expired';
      return 'unavailable';
    }
  }, []);

  // Register refresh hooks for the app-wide client's fetch seam.
  useEffect(() => {
    const coordinator = coordinatorRef.current;
    if (coordinator === null) return;
    registerSessionHooks({
      refresh: () => coordinator.attempt(doRefresh),
      expireNow: () => coordinator.expireNow(),
      getAccessToken: () => sessionRef.current?.accessToken ?? null,
    });
    return () => registerSessionHooks(null);
  }, [doRefresh]);

  // Restore a stored session on cold start (memory store: always
  // empty until secure store lands — see token-store.ts).
  useEffect(() => {
    let cancelled = false;
    void tokenStore.load().then((stored) => {
      if (cancelled) return;
      if (stored === null) {
        setSessionStatus('signed-out');
        return;
      }
      sessionRef.current = stored;
      setAccessToken(stored.accessToken);
      setUser(stored.user);
      setSessionStatus('signed-in');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(async (auth: ApiSchema<'MobileAuthResponse'>) => {
    const session: StoredSession = {
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      accessExpiresAt: Date.now() + auth.expiresIn * 1000,
      user: auth.user,
    };
    sessionRef.current = session;
    setAccessToken(session.accessToken);
    setUser(session.user);
    setSessionStatus('signed-in');
    setSessionExpiredNotice(false);
    coordinatorRef.current?.reset();
    setLocaleState(auth.user.preferredLanguage);
    await tokenStore.save(session);
  }, []);

  const signOut = useCallback(async () => {
    const current = sessionRef.current;
    coordinatorRef.current?.reset();
    if (current !== null) {
      try {
        await getApiClient().operations.logout({
          body: { refreshToken: current.refreshToken },
        });
      } catch {
        // Best-effort: the local session ends regardless of the wire.
      }
    }
    await endSession(false);
  }, [endSession]);

  const gate = useMemo(
    () => decideConfigGate(configInput, appVersion(), Platform.OS),
    [configInput],
  );

  const value = useMemo<AppState>(
    () => ({
      locale,
      t: translatorFor(locale),
      languageChosen,
      setLocale,
      gate,
      retryConfig,
      config: configInput.status === 'loaded' ? configInput.config : null,
      sessionStatus,
      user,
      sessionExpiredNotice,
      clearSessionExpiredNotice: () => setSessionExpiredNotice(false),
      signIn,
      signOut,
    }),
    [
      locale,
      languageChosen,
      setLocale,
      gate,
      retryConfig,
      configInput,
      sessionStatus,
      user,
      sessionExpiredNotice,
      signIn,
      signOut,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

/** Re-exported for the gate screen's diagnostics line (never tokens). */
export { apiBaseUrl };
