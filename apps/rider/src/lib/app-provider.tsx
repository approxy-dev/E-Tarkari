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
import {
  apiBaseUrl,
  appVersion,
  easProjectId,
  getApiClient,
  registerSessionHooks,
  setAccessToken,
} from './api';
import { maskPhone, type Profile } from './account';
import { performSignOut, signupRoleMismatch, type AuthRole } from './auth-flow';
import {
  APP_CONFIG_STORAGE_KEY,
  decideConfigGate,
  gateProceeds,
  parseCachedAppConfig,
  serializeCachedAppConfig,
  type AppConfig,
  type ConfigGateDecision,
  type ConfigGateInput,
} from './config-gate';
import { subscribeRequestOutcomes } from './connectivity-bus';
import { readCache, READ_CACHE_STORAGE_KEY } from './offline';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  loadStoredLocale,
  storeLocale,
  translatorFor,
  type Locale,
  type Translator,
} from './i18n';
import {
  ExpoPushTokenProvider,
  loadExpoNotificationsModule,
  loadIsDevice,
} from './expo-push-provider';
import {
  DeviceRegistrationCoordinator,
  devicePlatformFor,
  type PushPromptState,
  type PushPromptTrigger,
  type RegistrationOutcome,
} from './push';
import type { SessionStatus } from './routing';
import { SessionRefreshCoordinator, type RefreshOutcome } from '@etarkari/api-client';
import { clearOfflineData, getPersistentStore } from './persistent-store';
import { tokenStore, type StoredSession } from './token-store';

/**
 * App-wide state (T10.01): language, the cold-start config gate and
 * the bearer session, in one provider because they interlock —
 * the config's `defaultLanguage` seeds the first-run language, the
 * profile's `preferredLanguage` overrides it at sign-in, and the
 * gate must pass before any auth screen shows.
 *
 * Session lifecycle: sign-in stores the token pair (token-store.ts,
 * expo-secure-store on native) and resets the refresh
 * coordinator for a new episode. A 401 anywhere refreshes once via
 * the coordinator and replays (@etarkari/api-client bearer seam); a refused
 * refresh clears the session and raises `sessionExpiredNotice` so
 * the login screen can say why.
 *
 * Device registration (T10.02, push.ts): sign-in syncs the push
 * token only when permission was already granted — the prompt
 * itself is deferred to the first order/assignment
 * (`requestPushPermission`, called by T10.04/T10.07) or the
 * settings toggle. Logout unregisters the device while still
 * authenticated, then revokes the session (which also carries the
 * push token as a second chance); neither failure blocks the local
 * sign-out. On a runtime without the notifications native module
 * the provider reports unavailable and all of this degrades
 * silently — no token is ever invented.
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
  /**
   * Signup landed in an existing account with a different role
   * (the API logs into the existing account instead of creating
   * the requested one); the home shell says so once.
   */
  existingAccountNotice: boolean;
  clearExistingAccountNotice: () => void;
  signIn: (auth: ApiSchema<'MobileAuthResponse'>, expectedRole?: AuthRole) => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * A saved profile (T10.05): refreshes the signed-in user and
   * switches the app language to the profile's preference. The
   * phone stays masked locally even though `GET /me` returns it
   * full — nothing in the app needs the digits.
   */
  applyProfile: (profile: Profile) => void;
  /**
   * After `DELETE /me` succeeds the server session is already
   * revoked and device rows removed: drop the local session
   * without a logout call (T10.05 danger zone).
   */
  clearSessionAfterDeletion: () => Promise<void>;
  /** Deferred push-permission state (push.ts); never prompts at login. */
  pushPromptState: PushPromptState;
  /**
   * The deferred ask: T10.04 calls with 'first-order', T10.07 with
   * 'first-assignment', the settings toggle with 'settings'.
   */
  requestPushPermission: (trigger: PushPromptTrigger) => Promise<RegistrationOutcome>;
}

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (state === null) throw new Error('useApp outside AppProvider');
  return state;
}

type ConfigInput = ConfigGateInput;

export function AppProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => loadStoredLocale() ?? DEFAULT_LOCALE);
  const [languageChosen, setLanguageChosen] = useState<boolean>(() => loadStoredLocale() !== null);
  const [configInput, setConfigInput] = useState<ConfigInput>({ status: 'loading' });
  const [configAttempt, setConfigAttempt] = useState(0);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<MobileUser | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [existingAccountNotice, setExistingAccountNotice] = useState(false);
  const [pushPromptState, setPushPromptState] = useState<PushPromptState>('not-asked');
  const sessionRef = useRef<StoredSession | null>(null);

  const pushCoordinatorRef = useRef<DeviceRegistrationCoordinator | null>(null);
  pushCoordinatorRef.current ??= new DeviceRegistrationCoordinator(
    new ExpoPushTokenProvider({
      notifications: loadExpoNotificationsModule(),
      platform: devicePlatformFor(Platform.OS),
      projectId: easProjectId(),
      isDevice: loadIsDevice(),
    }),
    {
      register: (body) => getApiClient().operations.registerDevice({ body }),
      unregister: (body) => getApiClient().operations.unregisterDevice({ body }),
    },
    devicePlatformFor(Platform.OS),
  );
  const pushCoordinator = pushCoordinatorRef.current;

  const syncPushOnLogin = useCallback(
    (userId: string) => {
      // Fire-and-forget: push registration must never delay or
      // break sign-in, and degrades silently when unavailable.
      void pushCoordinator.syncOnLogin(userId).then(() => {
        setPushPromptState(pushCoordinator.pushPromptState);
      });
    },
    [pushCoordinator],
  );

  const languageChosenRef = useRef(languageChosen);
  languageChosenRef.current = languageChosen;

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setLanguageChosen(true);
    storeLocale(next);
    // Native persistence (web already wrote localStorage above;
    // writing both keeps one key across platforms).
    void getPersistentStore()
      .setItem(LOCALE_STORAGE_KEY, next)
      .catch(() => undefined);
  }, []);

  // Hydrate the native language preference (AsyncStorage seam).
  // Only until the user chooses in this process; a stored choice
  // also suppresses the first-run language pick.
  useEffect(() => {
    let cancelled = false;
    void getPersistentStore()
      .getItem(LOCALE_STORAGE_KEY)
      .then((stored) => {
        if (cancelled || languageChosenRef.current) return;
        if (stored === 'en' || stored === 'ne') {
          setLocaleState(stored);
          setLanguageChosen(true);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Config gate fetch (cold start + retry + reconnect re-check).
  // A background re-check while already inside the app (proceed /
  // proceed-offline) never drops back to the loading gate: the
  // navigator stays mounted and only the verdict updates.
  const gateRef = useRef<ConfigGateDecision>({ kind: 'loading' });
  useEffect(() => {
    let cancelled = false;
    if (!gateProceeds(gateRef.current)) setConfigInput({ status: 'loading' });
    getApiClient()
      .operations.getAppConfig()
      .then((config) => {
        if (cancelled) return;
        setConfigInput({ status: 'loaded', config });
        // Last-known config: the offline cold-start verdict.
        void getPersistentStore()
          .setItem(APP_CONFIG_STORAGE_KEY, serializeCachedAppConfig(config, Date.now()))
          .catch(() => undefined);
        // First-run language seed: only until the user chooses.
        setLanguageChosen((chosen) => {
          if (!chosen) setLocaleState(config.defaultLanguage);
          return chosen;
        });
      })
      .catch(() => {
        if (cancelled) return;
        // Offline cold start: proceed over saved data when the
        // phone holds any (config-gate.ts). Hydrate the read
        // cache here too — the connectivity provider does the
        // same, but the gate decision cannot wait for it.
        void (async () => {
          const store = getPersistentStore();
          const [configRaw, cacheRaw] = await Promise.all([
            store.getItem(APP_CONFIG_STORAGE_KEY).catch(() => null),
            store.getItem(READ_CACHE_STORAGE_KEY).catch(() => null),
          ]);
          if (cancelled) return;
          readCache.hydrate(cacheRaw);
          setConfigInput({
            status: 'error',
            cachedConfig: parseCachedAppConfig(configRaw)?.config ?? null,
            hasSavedData: readCache.hasSavedData,
          });
        })();
      });
    return () => {
      cancelled = true;
    };
  }, [configAttempt]);

  const retryConfig = useCallback(() => setConfigAttempt((n) => n + 1), []);

  // Reconnect re-check: any answered request while gated or
  // proceeding offline re-reads config (throttled), so a lifted
  // maintenance / new force-update / fresh flags land without a
  // manual retry. The probe in connectivity-provider supplies
  // the answered request on NetInfo reconnect + foreground.
  const lastConfigRetryAtRef = useRef(0);
  useEffect(
    () =>
      subscribeRequestOutcomes((outcome) => {
        if (outcome !== 'answered') return;
        const kind = gateRef.current.kind;
        if (kind === 'proceed' || kind === 'loading') return;
        const now = Date.now();
        if (now - lastConfigRetryAtRef.current < 15_000) return;
        lastConfigRetryAtRef.current = now;
        retryConfig();
      }),
    [retryConfig],
  );

  const endSession = useCallback(
    async (expired: boolean) => {
      // On expiry there is no valid access token left to unregister
      // the device with; the row is reassigned on the next login or
      // pruned server-side. Explicit logout unregisters first.
      pushCoordinator.reset();
      setPushPromptState(pushCoordinator.pushPromptState);
      // Saved catalog/cart intent belongs to the departing
      // customer; a shared phone must not leak it (T10.09).
      void clearOfflineData().catch(() => undefined);
      setExistingAccountNotice(false);
      sessionRef.current = null;
      setAccessToken(null);
      setUser(null);
      setSessionStatus('signed-out');
      if (expired) setSessionExpiredNotice(true);
      await tokenStore.clear();
    },
    [pushCoordinator],
  );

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

  // Restore a stored session on cold start (expo-secure-store on
  // native — see token-store.ts).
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
      syncPushOnLogin(stored.user.id);
    });
    return () => {
      cancelled = true;
    };
  }, [syncPushOnLogin]);

  const signIn = useCallback(
    async (auth: ApiSchema<'MobileAuthResponse'>, expectedRole?: AuthRole) => {
      if (sessionRef.current !== null && sessionRef.current.user.id !== auth.user.id) {
        void clearOfflineData().catch(() => undefined);
      }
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
      setExistingAccountNotice(
        expectedRole !== undefined && signupRoleMismatch(expectedRole, auth.user.role),
      );
      await tokenStore.save(session);
      syncPushOnLogin(auth.user.id);
    },
    [syncPushOnLogin],
  );

  const signOut = useCallback(async () => {
    const current = sessionRef.current;
    coordinatorRef.current?.reset();
    // Captured before unregistering: the logout body carries the
    // token too, so the API unregisters it there if the DELETE
    // failed (owner-only, idempotent either way).
    const pushToken = pushCoordinator.registeredToken;
    await performSignOut({
      unregisterDevice: async () => {
        await pushCoordinator.unregisterForLogout();
      },
      logout: async () => {
        if (current === null) return;
        await getApiClient().operations.logout({
          body: {
            refreshToken: current.refreshToken,
            ...(pushToken !== null ? { pushToken } : {}),
          },
        });
      },
      endLocalSession: () => endSession(false),
    });
  }, [endSession, pushCoordinator]);

  const applyProfile = useCallback(
    (profile: Profile) => {
      setUser((current) =>
        current === null
          ? current
          : {
              ...current,
              fullName: profile.fullName,
              phone: maskPhone(profile.phone),
              preferredLanguage: profile.preferredLanguage,
            },
      );
      if (sessionRef.current !== null) {
        sessionRef.current = {
          ...sessionRef.current,
          user: {
            ...sessionRef.current.user,
            fullName: profile.fullName,
            phone: maskPhone(profile.phone),
            preferredLanguage: profile.preferredLanguage,
          },
        };
        void tokenStore.save(sessionRef.current).catch(() => undefined);
      }
      setLocale(profile.preferredLanguage);
    },
    [setLocale],
  );

  const clearSessionAfterDeletion = useCallback(() => endSession(false), [endSession]);

  const requestPushPermission = useCallback(
    async (trigger: PushPromptTrigger): Promise<RegistrationOutcome> => {
      const outcome = await pushCoordinator.promptAndRegister(trigger);
      setPushPromptState(pushCoordinator.pushPromptState);
      return outcome;
    },
    [pushCoordinator],
  );

  const gate = useMemo(
    () => decideConfigGate(configInput, appVersion(), Platform.OS),
    [configInput],
  );
  gateRef.current = gate;

  const value = useMemo<AppState>(
    () => ({
      locale,
      t: translatorFor(locale),
      languageChosen,
      setLocale,
      gate,
      retryConfig,
      config: gate.kind === 'proceed' || gate.kind === 'proceed-offline' ? gate.config : null,
      sessionStatus,
      user,
      sessionExpiredNotice,
      clearSessionExpiredNotice: () => setSessionExpiredNotice(false),
      existingAccountNotice,
      clearExistingAccountNotice: () => setExistingAccountNotice(false),
      signIn,
      signOut,
      applyProfile,
      clearSessionAfterDeletion,
      pushPromptState,
      requestPushPermission,
    }),
    [
      locale,
      languageChosen,
      setLocale,
      gate,
      retryConfig,
      sessionStatus,
      user,
      sessionExpiredNotice,
      existingAccountNotice,
      signIn,
      signOut,
      applyProfile,
      clearSessionAfterDeletion,
      pushPromptState,
      requestPushPermission,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

/** Re-exported for the gate screen's diagnostics line (never tokens). */
export { apiBaseUrl };
