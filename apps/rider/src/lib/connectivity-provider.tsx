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
 *      two consecutive transport failures declare offline;
 *   2. a platform source — NetInfo
 *      (`@react-native-community/netinfo`, installed) on native,
 *      loaded behind a guarded require so a runtime without the
 *      native module degrades to signal 1, and the web
 *      online/offline events on web. A source "offline" declares
 *      at once; "online" only reaches suspect until a request
 *      actually succeeds;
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

/** Loads NetInfo, or null when this runtime lacks the native module. */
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
  const probeRef = useRef<(() => Promise<boolean>) | null>(null);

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

  // Signal 2a: NetInfo (native; absent only without the native module).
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
      const connected = netInfoConnected(snapshot);
      const wasOffline = stateRef.current.status === 'offline';
      dispatch({ type: 'source', connected, atMs: Date.now() });
      // Link claims to be back: probe at once so the machine can
      // reach online and every saved surface auto-refreshes,
      // instead of waiting for the next user action.
      if (connected === true && wasOffline) void probeRef.current?.();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [dispatch]);

  // Signal 2b: web online/offline events.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const target = globalThis as {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
      navigator?: { onLine?: boolean };
    };
    if (typeof target.addEventListener !== 'function') return;
    const onOnline = () => {
      const wasOffline = stateRef.current.status === 'offline';
      dispatch({ type: 'source', connected: true, atMs: Date.now() });
      if (wasOffline) void probeRef.current?.();
    };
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
  probeRef.current = probe;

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
    const flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      void getPersistentStore()
        .setItem(READ_CACHE_STORAGE_KEY, readCache.serialize())
        .catch(() => undefined);
    };
    const unsubscribe = readCache.subscribe(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, 250);
    });
    // Backgrounding is the last reliable moment before a kill:
    // saved data must already be on disk for the offline start.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') flush();
    });
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      subscription.remove();
      unsubscribe();
    };
  }, []);

  const value = useMemo<Connectivity>(
    () => ({ state, offline: offlineBannerVisible(state), probe }),
    [state, probe],
  );

  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>;
}
