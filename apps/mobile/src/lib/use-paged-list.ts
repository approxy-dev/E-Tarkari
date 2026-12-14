import { useCallback, useEffect, useRef, useState } from 'react';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';

/**
 * Keyset-paginated list (T10.03): first page, load-more appending
 * within the same filter signature, pull-to-refresh restarting the
 * walk. Changing `key` (pin, query, category) restarts from page
 * one — a cursor is a position in one ordering, never reused
 * across filters (API contract). Errors are classified like
 * everywhere else (admin T9.09): a first-page failure is the
 * error+retry state; a load-more/refresh failure keeps the items
 * already shown and reports through `pageError`.
 */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type PagedState<T> =
  | { status: 'loading' }
  | { status: 'ready'; items: T[]; nextCursor: string | null }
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

export function usePagedList<T>(
  key: string,
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  locale: Locale,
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

  const firstPage = useCallback((mode: 'load' | 'refresh') => {
    const ticket = ++sequence.current;
    if (mode === 'load') setState({ status: 'loading' });
    else setRefreshing(true);
    setPageError(null);
    fetchRef
      .current(null)
      .then((page) => {
        if (sequence.current !== ticket) return;
        setState({ status: 'ready', items: page.items, nextCursor: page.nextCursor });
      })
      .catch((error: unknown) => {
        if (sequence.current !== ticket) return;
        const rendered = renderApiError(error, localeRef.current);
        setState((previous) => {
          if (mode === 'refresh' && previous.status === 'ready') {
            setPageError(rendered);
            return previous;
          }
          return { status: 'error', error: rendered };
        });
      })
      .finally(() => {
        if (sequence.current === ticket) setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    firstPage('load');
  }, [key, firstPage]);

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
