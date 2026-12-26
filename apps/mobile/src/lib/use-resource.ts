import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useConnectivity } from './connectivity-provider';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';
import { readCache, shouldRefreshOnReconnect, withRetry } from './offline';

/**
 * One async resource with the app's classified states (T10.03,
 * following admin T9.09): loading / ready / error+retry, where the
 * error is the rendered envelope (network failures read as
 * `common.networkError`, never raw exception text). `refresh` is
 * the pull-to-refresh path: it keeps current data on screen while
 * refetching and only replaces it on success. A changing `key`
 * (filter signature, pin, locale-independent inputs) restarts the
 * load; stale responses are dropped by sequence number.
 *
 * Offline surfing: with a `cacheKey`, a saved copy renders
 * immediately (stale-while-revalidate), survives a failed refresh
 * and a cold start with no connection — the state says
 * `fromCache` + `savedAtMs` so the screen can show the
 * saved-data note instead of pretending the figures are live.
 * `cacheTransform` adapts the saved copy to the current filter
 * (offline search over the cached catalog); `cacheWrite: false`
 * serves the saved copy without overwriting it with a filtered
 * result. On reconnect (and on return to foreground while
 * showing saved data) the resource revalidates by itself.
 * Reads retry transport/server failures automatically with
 * backoff (`withRetry`, offline.ts); classified refusals do not.
 */
export type ResourceState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; fromCache?: boolean; savedAtMs?: number }
  | { status: 'error'; error: RenderedApiError };

export interface Resource<T> {
  state: ResourceState<T>;
  refreshing: boolean;
  reload: () => void;
  refresh: () => void;
}

export interface ResourceOptions<T = unknown> {
  /** Read-cache key (offline.ts allowlist); omit to never cache. */
  cacheKey?: string;
  cacheTtlMs?: number;
  /** False parks the resource in loading without firing (guest screens). */
  enabled?: boolean;
  /** False serves the saved copy but never overwrites it (filtered views). */
  cacheWrite?: boolean;
  /** Adapts the saved copy to the current filter for offline serving. */
  cacheTransform?: (data: T) => T;
}

export function useResource<T>(
  key: string,
  loader: () => Promise<T>,
  locale: Locale,
  options: ResourceOptions<T> = {},
): Resource<T> {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const sequence = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const stateRef = useRef(state);
  stateRef.current = state;
  const { state: connectivity } = useConnectivity();

  const cachedState = useCallback((): ResourceState<T> | null => {
    const { cacheKey, cacheTtlMs, cacheTransform } = optionsRef.current;
    if (cacheKey === undefined) return null;
    const hit = readCache.get<T>(cacheKey, cacheTtlMs);
    if (hit === null) return null;
    return {
      status: 'ready',
      data: cacheTransform === undefined ? hit.data : cacheTransform(hit.data),
      fromCache: true,
      savedAtMs: hit.storedAtMs,
    };
  }, []);

  const run = useCallback(
    (mode: 'load' | 'refresh') => {
      const ticket = ++sequence.current;
      const { cacheKey, cacheWrite } = optionsRef.current;
      if (mode === 'load') {
        // Saved copy first (never a spinner over data we already
        // have), then revalidate underneath it.
        setState(cachedState() ?? { status: 'loading' });
      } else setRefreshing(true);
      withRetry('read', () => loaderRef.current())
        .then((data) => {
          if (sequence.current !== ticket) return;
          if (cacheKey !== undefined && cacheWrite !== false) readCache.set(cacheKey, data);
          setState({ status: 'ready', data });
        })
        .catch((error: unknown) => {
          if (sequence.current !== ticket) return;
          // A failed refresh keeps the data already on screen; a
          // saved copy (possibly hydrated after load started)
          // beats the error state; the classified error only
          // replaces a truly empty screen.
          setState((previous) => {
            if (previous.status === 'ready') return previous;
            return (
              cachedState() ?? {
                status: 'error',
                error: renderApiError(error, localeRef.current),
              }
            );
          });
        })
        .finally(() => {
          if (sequence.current === ticket) setRefreshing(false);
        });
    },
    [cachedState],
  );

  const enabled = options.enabled ?? true;
  useEffect(() => {
    if (enabled) run('load');
  }, [key, run, enabled]);

  // The persisted cache hydrates asynchronously on cold start;
  // if it lands after this screen's first load failed offline,
  // adopt the saved copy instead of staying on the error state.
  useEffect(() => {
    const { cacheKey } = optionsRef.current;
    if (cacheKey === undefined) return;
    return readCache.subscribe(() => {
      setState((previous) => {
        if (previous.status === 'ready' && !previous.fromCache) return previous;
        const next = cachedState();
        if (next === null || next.status !== 'ready') return previous;
        if (previous.status === 'ready' && previous.savedAtMs === next.savedAtMs) {
          return previous;
        }
        return next;
      });
    });
  }, [key, cachedState]);

  // Auto-refresh on reconnect: saved/error surfaces revalidate
  // the moment the link demonstrably returns.
  const previousConnectivityRef = useRef(connectivity.status);
  useEffect(() => {
    const previous = previousConnectivityRef.current;
    previousConnectivityRef.current = connectivity.status;
    if (!enabled || !shouldRefreshOnReconnect(previous, connectivity.status)) return;
    const current = stateRef.current;
    if (current.status === 'error' || (current.status === 'ready' && current.fromCache)) {
      run('refresh');
    }
  }, [connectivity.status, enabled, run]);

  // Return to foreground while showing saved data: revalidate.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !(optionsRef.current.enabled ?? true)) return;
      const current = stateRef.current;
      if (current.status === 'ready' && current.fromCache) run('refresh');
    });
    return () => subscription.remove();
  }, [run]);

  const reload = useCallback(() => run('load'), [run]);
  const refresh = useCallback(() => run('refresh'), [run]);

  return { state, refreshing, reload, refresh };
}
