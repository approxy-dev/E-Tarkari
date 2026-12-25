import { useCallback, useEffect, useRef, useState } from 'react';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';
import { readCache, withRetry } from './offline';

/**
 * Keyset-paginated list (T10.03): first page, load-more appending
 * within the same filter signature, pull-to-refresh restarting the
 * walk. Changing `key` (pin, query, category) restarts from page
 * one — a cursor is a position in one ordering, never reused
 * across filters (API contract). Errors are classified like
 * everywhere else (admin T9.09): a first-page failure is the
 * error+retry state; a load-more/refresh failure keeps the items
 * already shown and reports through `pageError`. With a
 * `cacheKey` the first page is stale-while-revalidate from the
 * read cache (T10.09) and reads auto-retry transport failures.
 */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type PagedState<T> =
  | { status: 'loading' }
  | { status: 'ready'; items: T[]; nextCursor: string | null; fromCache?: boolean }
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

export interface PagedListOptions {
  /** Read-cache key for the first page only (offline.ts allowlist). */
  cacheKey?: string;
  cacheTtlMs?: number;
  /** False parks the list in loading without firing (guest screens). */
  enabled?: boolean;
}

export function usePagedList<T>(
  key: string,
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  locale: Locale,
  options: PagedListOptions = {},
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

  const firstPage = useCallback((mode: 'load' | 'refresh') => {
    const ticket = ++sequence.current;
    const { cacheKey, cacheTtlMs } = optionsRef.current;
    const cached = cacheKey === undefined ? null : readCache.get<Page<T>>(cacheKey, cacheTtlMs);
    if (mode === 'load') {
      // Saved first page renders at once (T10.09); the fresh page
      // replaces it when it lands, and a failed revalidate keeps
      // the saved copy with its fromCache flag for the note.
      setState(
        cached === null
          ? { status: 'loading' }
          : {
              status: 'ready',
              items: cached.data.items,
              nextCursor: cached.data.nextCursor,
              fromCache: true,
            },
      );
    } else setRefreshing(true);
    setPageError(null);
    withRetry('read', () => fetchRef.current(null))
      .then((page) => {
        if (sequence.current !== ticket) return;
        if (cacheKey !== undefined) readCache.set(cacheKey, page);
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
          return { status: 'error', error: rendered };
        });
      })
      .finally(() => {
        if (sequence.current === ticket) setRefreshing(false);
      });
  }, []);

  const enabled = options.enabled ?? true;
  useEffect(() => {
    if (enabled) firstPage('load');
  }, [key, firstPage, enabled]);

  // Adopt the persisted first page if hydration lands after an
  // offline first-load failure (see use-resource.ts).
  useEffect(() => {
    const { cacheKey, cacheTtlMs } = optionsRef.current;
    if (cacheKey === undefined) return;
    return readCache.subscribe(() => {
      setState((previous) => {
        if (previous.status === 'ready' && !previous.fromCache) return previous;
        const hit = readCache.get<Page<T>>(cacheKey, cacheTtlMs);
        if (hit === null) return previous;
        return {
          status: 'ready',
          items: hit.data.items,
          nextCursor: hit.data.nextCursor,
          fromCache: true,
        };
      });
    });
  }, [key]);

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
