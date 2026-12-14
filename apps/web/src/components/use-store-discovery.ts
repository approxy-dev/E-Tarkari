'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { buildStoresQuery, type PublicStore } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { InitialStores } from '../lib/server-discovery';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';

/**
 * Client store discovery (T8.03): `GET /stores` with the visitor's pin,
 * search and category filters, keyset "load more", and the
 * loading/error/retry states both the home section and the store list
 * render. API order is preserved verbatim (bucket, then distance — or
 * rating without a pin); the client never re-sorts.
 *
 * `initial` is the server-rendered first page for exactly these filters
 * without a pin. It is shown as-is until the pin hydrates: if a pin
 * exists, one refetch prices the list for it; if not, no duplicate call
 * is made. Any filter/pin change restarts the cursor walk, as the API
 * contract requires. In-flight requests are aborted on change so a slow
 * earlier response can never overwrite a newer one.
 */
export interface StoreDiscovery {
  items: PublicStore[];
  status: 'loading' | 'ready' | 'error';
  error: RenderedApiError | null;
  /** True while a refetch keeps the previous list on screen. */
  refreshing: boolean;
  hasPin: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: RenderedApiError | null;
  retry: () => void;
  loadMore: () => void;
}

export function useStoreDiscovery(input: {
  query?: string;
  categoryId?: string | null;
  limit: number;
  initial?: InitialStores | null;
}): StoreDiscovery {
  const { locale } = useI18n();
  const { location, hydrated } = useLocation();
  const query = input.query ?? '';
  const categoryId = input.categoryId ?? null;
  const { limit, initial } = input;

  const [items, setItems] = useState<PublicStore[]>(initial?.items ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initial?.nextCursor ?? null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    initial ? 'ready' : 'loading',
  );
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // The initial page answers exactly one question: these filters, no pin,
  // first attempt. Anything else fetches.
  const initialKey = useRef<string | null>(
    initial ? JSON.stringify([null, null, query, categoryId, limit, 0]) : null,
  );
  const requestSeq = useRef(0);

  const lat = location?.lat ?? null;
  const lng = location?.lng ?? null;

  useEffect(() => {
    if (!hydrated) return;
    const key = JSON.stringify([lat, lng, query, categoryId, limit, retryNonce]);
    if (key === initialKey.current) return;
    initialKey.current = null;

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setRefreshing(true);
    setLoadMoreError(null);
    getApiClient()
      .operations.listStores({
        query: buildStoresQuery({ location, query, categoryId, limit }),
        signal: controller.signal,
      })
      .then((page) => {
        if (requestSeq.current !== seq) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
        setStatus('ready');
        setError(null);
      })
      .catch((fetchError: unknown) => {
        if (requestSeq.current !== seq || controller.signal.aborted) return;
        setStatus('error');
        setError(renderApiError(fetchError, locale));
      })
      .finally(() => {
        if (requestSeq.current === seq) setRefreshing(false);
      });
    return () => controller.abort();
    // `location` identity changes on every set; lat/lng are the inputs.
  }, [hydrated, lat, lng, query, categoryId, limit, retryNonce, locale]);

  const loadMore = useCallback(() => {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    getApiClient()
      .operations.listStores({
        query: buildStoresQuery({ location, query, categoryId, cursor: nextCursor, limit }),
      })
      .then((page) => {
        if (requestSeq.current !== seq) return;
        setItems((current) => [...current, ...page.items]);
        setNextCursor(page.nextCursor);
      })
      .catch((fetchError: unknown) => {
        if (requestSeq.current !== seq) return;
        setLoadMoreError(renderApiError(fetchError, locale));
      })
      .finally(() => setLoadingMore(false));
  }, [nextCursor, loadingMore, location, query, categoryId, limit, locale]);

  const retry = useCallback(() => {
    initialKey.current = null;
    setStatus('loading');
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  return {
    items,
    status: !hydrated && !initial ? 'loading' : status,
    error,
    refreshing,
    hasPin: location !== null,
    hasMore: nextCursor !== null,
    loadingMore,
    loadMoreError,
    retry,
    loadMore,
  };
}
