import { useCallback, useEffect, useRef, useState } from 'react';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';
import { readCache, withRetry } from './offline';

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
 * Offline (T10.09): with a `cacheKey`, a saved copy renders
 * immediately (stale-while-revalidate) and survives a failed
 * refresh — the state says `fromCache` so the screen can show the
 * saved-data note instead of pretending the figures are live.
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

export interface ResourceOptions {
  /** Read-cache key (offline.ts allowlist); omit to never cache. */
  cacheKey?: string;
  cacheTtlMs?: number;
  /** False parks the resource in loading without firing (guest screens). */
  enabled?: boolean;
}

export function useResource<T>(
  key: string,
  loader: () => Promise<T>,
  locale: Locale,
  options: ResourceOptions = {},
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

  const run = useCallback((mode: 'load' | 'refresh') => {
    const ticket = ++sequence.current;
    const { cacheKey, cacheTtlMs } = optionsRef.current;
    const cached = cacheKey === undefined ? null : readCache.get<T>(cacheKey, cacheTtlMs);
    if (mode === 'load') {
      // Saved copy first (never a spinner over data we already
      // have), then revalidate underneath it.
      setState(
        cached === null
          ? { status: 'loading' }
          : { status: 'ready', data: cached.data, fromCache: true, savedAtMs: cached.storedAtMs },
      );
    } else setRefreshing(true);
    withRetry('read', () => loaderRef.current())
      .then((data) => {
        if (sequence.current !== ticket) return;
        if (cacheKey !== undefined) readCache.set(cacheKey, data);
        setState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (sequence.current !== ticket) return;
        // A failed refresh keeps the data already on screen; the
        // classified error only replaces an empty screen. Callers
        // that need the failure surfaced use their own banner.
        setState((previous) =>
          previous.status === 'ready'
            ? previous
            : { status: 'error', error: renderApiError(error, localeRef.current) },
        );
      })
      .finally(() => {
        if (sequence.current === ticket) setRefreshing(false);
      });
  }, []);

  const enabled = options.enabled ?? true;
  useEffect(() => {
    if (enabled) run('load');
  }, [key, run, enabled]);

  // The persisted cache hydrates asynchronously on cold start;
  // if it lands after this screen's first load failed offline,
  // adopt the saved copy instead of staying on the error state.
  useEffect(() => {
    const { cacheKey, cacheTtlMs } = optionsRef.current;
    if (cacheKey === undefined) return;
    return readCache.subscribe(() => {
      setState((previous) => {
        if (previous.status === 'ready' && !previous.fromCache) return previous;
        const hit = readCache.get<T>(cacheKey, cacheTtlMs);
        if (hit === null) return previous;
        if (previous.status === 'ready' && previous.savedAtMs === hit.storedAtMs) {
          return previous;
        }
        return { status: 'ready', data: hit.data, fromCache: true, savedAtMs: hit.storedAtMs };
      });
    });
  }, [key]);

  const reload = useCallback(() => run('load'), [run]);
  const refresh = useCallback(() => run('refresh'), [run]);

  return { state, refreshing, reload, refresh };
}
