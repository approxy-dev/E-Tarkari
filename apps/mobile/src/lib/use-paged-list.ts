import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useConnectivity } from './connectivity-provider';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';
import { readCache, shouldRefreshOnReconnect, withRetry } from './offline';

/**
 * Keyset-paginated list (T10.03): first page, load-more appending
 * within the same filter signature, pull-to-refresh restarting the
 * walk. Changing `key` (pin, query, category) restarts from page
 * one — a cursor is a position in one ordering, never reused
 * across filters (API contract). Errors are classified like
 * everywhere else (admin T9.09): a first-page failure is the
 * error+retry state; a load-more/refresh failure keeps the items
 * already shown and reports through `pageError`.
 *
 * Offline surfing: with a `cacheKey` the first page is
 * stale-while-revalidate from the read cache and survives a
 * cold start with no connection (`fromCache` + `savedAtMs` for
 * the saved-data note). `cacheTransform` filters the saved page
 * for offline search; `cacheWrite: false` keeps a filtered
 * result from overwriting the saved unfiltered page. Saved/error
 * surfaces auto-refresh on reconnect and on foreground return.
 * Reads auto-retry transport failures.
 */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type PagedState<T> =
  | { status: 'loading' }
  | {
      status: 'ready';
      items: T[];
      nextCursor: string | null;
      fromCache?: boolean;
      savedAtMs?: number;
    }
  | { status: 'error'; error: RenderedApiError };

export interface PagedList<T> {
  state: PagedState<T>;
  refreshing: boolean;
  loadingMore: boolean;
  pageError: RenderedApiError | null;
  reload: () => void;
  refresh: () => void;
  loadMore: () => void;
}

export interface PagedListOptions<T = unknown> {
  /** Read-cache key for the first page only (offline.ts allowlist). */
  cacheKey?: string;
  cacheTtlMs?: number;
  /** False parks the list in loading without firing (guest screens). */
  enabled?: boolean;
  /** False serves the saved page but never overwrites it (filtered views). */
  cacheWrite?: boolean;
  /** Adapts the saved page to the current filter for offline serving. */
  cacheTransform?: (page: Page<T>) => Page<T>;
}

export function usePagedList<T>(
  key: string,
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  locale: Locale,
  options: PagedListOptions<T> = {},
): PagedList<T> {
  const [state, setState] = useState<PagedState<T>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<RenderedApiError | null>(null);
  const sequence = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const stateRef = useRef(state);
  stateRef.current = state;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const { state: connectivity } = useConnectivity();

  const cachedState = useCallback((): PagedState<T> | null => {
    const { cacheKey, cacheTtlMs, cacheTransform } = optionsRef.current;
    if (cacheKey === undefined) return null;
    const hit = readCache.get<Page<T>>(cacheKey, cacheTtlMs);
    if (hit === null) return null;
    const page = cacheTransform === undefined ? hit.data : cacheTransform(hit.data);
    return {
      status: 'ready',
      items: page.items,
      nextCursor: page.nextCursor,
      fromCache: true,
      savedAtMs: hit.storedAtMs,
    };
  }, []);

  const firstPage = useCallback(
    (mode: 'load' | 'refresh') => {
      const ticket = ++sequence.current;
      const { cacheKey, cacheWrite } = optionsRef.current;
      if (mode === 'load') {
        // Saved first page renders at once; the fresh page
        // replaces it when it lands, and a failed revalidate
        // keeps the saved copy with its fromCache flag.
        setState(cachedState() ?? { status: 'loading' });
      } else setRefreshing(true);
      setPageError(null);
      withRetry('read', () => fetchRef.current(null))
        .then((page) => {
          if (sequence.current !== ticket) return;
          if (cacheKey !== undefined && cacheWrite !== false) readCache.set(cacheKey, page);
          setState({ status: 'ready', items: page.items, nextCursor: page.nextCursor });
        })
        .catch((error: unknown) => {
          if (sequence.current !== ticket) return;
          const rendered = renderApiError(error, localeRef.current);
          setState((previous) => {
            if (previous.status === 'ready') {
              if (mode === 'refresh') setPageError(rendered);
              return previous;
            }
            return cachedState() ?? { status: 'error', error: rendered };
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
    if (enabled) firstPage('load');
  }, [key, firstPage, enabled]);

  // Adopt the persisted first page if hydration lands after an
  // offline first-load failure (see use-resource.ts).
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

  // Auto-refresh on reconnect + foreground return (saved data).
  const previousConnectivityRef = useRef(connectivity.status);
  useEffect(() => {
    const previous = previousConnectivityRef.current;
    previousConnectivityRef.current = connectivity.status;
    if (!enabled || !shouldRefreshOnReconnect(previous, connectivity.status)) return;
    const current = stateRef.current;
    if (current.status === 'error' || (current.status === 'ready' && current.fromCache)) {
      firstPage('refresh');
    }
  }, [connectivity.status, enabled, firstPage]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !(optionsRef.current.enabled ?? true)) return;
      const current = stateRef.current;
      if (current.status === 'ready' && current.fromCache) firstPage('refresh');
    });
    return () => subscription.remove();
  }, [firstPage]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'ready' || current.nextCursor === null || loadingMore) return;
    const ticket = sequence.current;
    setLoadingMore(true);
    setPageError(null);
    fetchRef
      .current(current.nextCursor)
      .then((page) => {
        if (sequence.current !== ticket) return;
        setState((previous) =>
          previous.status === 'ready'
            ? {
                status: 'ready',
                items: [...previous.items, ...page.items],
                nextCursor: page.nextCursor,
              }
            : previous,
        );
      })
      .catch((error: unknown) => {
        if (sequence.current !== ticket) return;
        setPageError(renderApiError(error, localeRef.current));
      })
      .finally(() => setLoadingMore(false));
  }, [loadingMore]);

  const reload = useCallback(() => firstPage('load'), [firstPage]);
  const refresh = useCallback(() => firstPage('refresh'), [firstPage]);

  return { state, refreshing, loadingMore, pageError, reload, refresh, loadMore };
}
