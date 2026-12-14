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
import { AppState, Platform } from 'react-native';
import { getApiClient } from './api';
import { subscribeRequestOutcomes } from './connectivity-bus';
import {
  connectivityReduce,
  initialConnectivityState,
  offlineBannerVisible,
  readCache,
  READ_CACHE_STORAGE_KEY,
  type ConnectivityState,
} from './offline';
import { getPersistentStore } from './persistent-store';

/**
 * Connectivity (T10.09): online / suspect / offline with
 * hysteresis (offline.ts), fed by three honest signals:
 *
 *   1. request outcomes — every answered request proves the link,
 *      two consecutive transport failures declare offline. This
 *      is the only signal on native today;
 *   2. a platform source when one exists — the web
 *      online/offline events now, NetInfo behind a guarded
 *      require when `@react-native-community/netinfo` lands
 *      (not installed; installs forbidden here, §9 of the phase
 *      notes). A source "offline" declares at once; "online"
 *      only reaches suspect until a request actually succeeds;
 *   3. an explicit probe (`GET /app/config`, idempotent and
 *      cheap) from the banner's retry and on return to
 *      foreground while offline/suspect.
 *
 * The provider also owns read-cache persistence: hydrate once on
 * mount, snapshot (debounced) on change, through the
 * persistent-store seam.
 */

interface NetInfoStateLike {
  isConnected: boolean | null;
  isInternetReachable?: boolean | null;
}

interface NetInfoModuleLike {
  addEventListener(listener: (state: NetInfoStateLike) => void): () => void;
  fetch(): Promise<NetInfoStateLike>;
}

declare const require: (id: string) => unknown;

/** Loads NetInfo when present, null while the package is absent. */
export function loadNetInfoModule(): NetInfoModuleLike | null {
  try {
    const loaded = require('@react-native-community/netinfo') as
      ({ default?: Partial<NetInfoModuleLike> } & Partial<NetInfoModuleLike>) | null;
    const candidate: Partial<NetInfoModuleLike> | null | undefined = loaded?.default ?? loaded;
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate.addEventListener !== 'function' ||
      typeof candidate.fetch !== 'function'
    ) {
      return null;
    }
    return candidate as NetInfoModuleLike;
  } catch {
    return null;
  }
}

/** NetInfo truth: connected and (when known) internet-reachable. */
export function netInfoConnected(state: NetInfoStateLike): boolean | null {
  if (state.isConnected === null) return null;
  if (!state.isConnected) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

interface Connectivity {
  state: ConnectivityState;
  /** Declared offline (banner + queueing); suspect is not offline. */
  offline: boolean;
  /** Probe the API now; resolves true when it answered. */
  probe: () => Promise<boolean>;
}

const ConnectivityContext = createContext<Connectivity | null>(null);

export function useConnectivity(): Connectivity {
  const value = useContext(ConnectivityContext);
  if (value === null) throw new Error('useConnectivity outside ConnectivityProvider');
  return value;
}

const PROBE_MIN_INTERVAL_MS = 3_000;

export function ConnectivityProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConnectivityState>(initialConnectivityState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastProbeAtRef = useRef(0);
  const probeInFlightRef = useRef<Promise<boolean> | null>(null);

  const dispatch = useCallback((event: Parameters<typeof connectivityReduce>[1]) => {
    setState((previous) => connectivityReduce(previous, event));
  }, []);

  // Signal 1: request outcomes from the API fetch seam.
  useEffect(
    () =>
      subscribeRequestOutcomes((outcome) => {
        dispatch({
          type: outcome === 'answered' ? 'request-success' : 'request-network-failure',
          atMs: Date.now(),
        });
      }),
    [dispatch],
  );

  // Signal 2a: NetInfo, when the package lands.
  useEffect(() => {
    const netInfo = loadNetInfoModule();
    if (netInfo === null) return;
    let cancelled = false;
    void netInfo
      .fetch()
      .then((snapshot) => {
        if (!cancelled) {
          dispatch({ type: 'source', connected: netInfoConnected(snapshot), atMs: Date.now() });
        }
      })
      .catch(() => undefined);
    const unsubscribe = netInfo.addEventListener((snapshot) => {
      dispatch({ type: 'source', connected: netInfoConnected(snapshot), atMs: Date.now() });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [dispatch]);

  // Signal 2b: web online/offline events (real today on web).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const target = globalThis as {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
      navigator?: { onLine?: boolean };
    };
    if (typeof target.addEventListener !== 'function') return;
    const onOnline = () => dispatch({ type: 'source', connected: true, atMs: Date.now() });
    const onOffline = () => dispatch({ type: 'source', connected: false, atMs: Date.now() });
    if (target.navigator?.onLine === false) onOffline();
    target.addEventListener('online', onOnline);
    target.addEventListener('offline', onOffline);
    return () => {
      target.removeEventListener?.('online', onOnline);
      target.removeEventListener?.('offline', onOffline);
    };
  }, [dispatch]);

  // Signal 3: explicit probe. The config read is idempotent; its
  // outcome also flows through the request bus, so success clears
  // offline and failure counts toward it — no parallel bookkeeping.
  const probe = useCallback(async (): Promise<boolean> => {
    if (probeInFlightRef.current !== null) return probeInFlightRef.current;
    const now = Date.now();
    if (now - lastProbeAtRef.current < PROBE_MIN_INTERVAL_MS) {
      return stateRef.current.status === 'online';
    }
    lastProbeAtRef.current = now;
    const run = getApiClient()
      .operations.getAppConfig()
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        probeInFlightRef.current = null;
      });
    probeInFlightRef.current = run;
    return run;
  }, []);

  // Returning to the foreground while not-online re-checks the
  // link at once instead of waiting for the next user action.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && stateRef.current.status !== 'online') void probe();
    });
    return () => subscription.remove();
  }, [probe]);

  // Read-cache persistence: hydrate once, snapshot on change.
  useEffect(() => {
    let cancelled = false;
    void getPersistentStore()
      .getItem(READ_CACHE_STORAGE_KEY)
      .then((raw) => {
        if (!cancelled) readCache.hydrate(raw);
      })
      .catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = readCache.subscribe(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        void getPersistentStore()
          .setItem(READ_CACHE_STORAGE_KEY, readCache.serialize())
          .catch(() => undefined);
      }, 500);
    });
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const value = useMemo<Connectivity>(
    () => ({ state, offline: offlineBannerVisible(state), probe }),
    [state, probe],
  );

  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>;
}
