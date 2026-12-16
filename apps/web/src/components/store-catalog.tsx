'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { buildCatalogQuery, type CatalogProduct } from '../lib/catalog';
import { findCategory, localizedName, type CategoryTreeNode } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import type { InitialCatalog } from '../lib/server-catalog';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { ProductCard, ProductGridSkeleton } from './product-card';
import { useFavorites } from './use-favorites';

const PAGE_LIMIT = 20;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Store catalog island (T8.04): in-store trigram search, category
 * chips, product grid, keyset load-more. The first page arrives
 * server-rendered for exactly the URL's filters; typing/filtering
 * refetches client-side and mirrors state into the URL with
 * `history.replaceState` (shareable, language-switcher-safe, no
 * RSC refetch per keystroke — the T8.03 pattern). Any filter
 * change restarts the cursor walk, as the API contract requires,
 * and in-flight requests abort so a slow earlier answer can never
 * overwrite a newer one. API order (relevance with a query, shelf
 * order without) renders verbatim.
 */
export function StoreCatalog({
  storeId,
  storeSlug,
  initial,
  initialError,
  initialQuery,
  initialCategoryId,
  highlightOfferId,
  categories,
}: {
  storeId: string;
  storeSlug: string;
  initial: InitialCatalog | null;
  initialError: RenderedApiError | null;
  initialQuery: string;
  initialCategoryId: string | null;
  /** Offer deep link (`?offer=`) to preserve in the URL; highlighted SSR-side. */
  highlightOfferId?: string | null;
  categories: CategoryTreeNode[];
}) {
  const { locale, t } = useI18n();
  const favorites = useFavorites();
  const [queryInput, setQueryInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [categoryId, setCategoryId] = useState<string | null>(initialCategoryId);
  const [items, setItems] = useState<CatalogProduct[]>(initial?.items ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initial?.nextCursor ?? null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    initial ? 'ready' : 'loading',
  );
  const [error, setError] = useState<RenderedApiError | null>(initialError);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const initialKey = useRef<string | null>(
    initial ? JSON.stringify([initialQuery, initialCategoryId, 0]) : null,
  );
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query !== '') params.set('q', query);
    if (categoryId !== null) params.set('category', categoryId);
    if (highlightOfferId) params.set('offer', highlightOfferId);
    const search = params.toString();
    window.history.replaceState(
      null,
      '',
      `${localePath(locale, `/stores/${storeSlug}`)}${search === '' ? '' : `?${search}`}`,
    );
  }, [query, categoryId, locale, storeSlug, highlightOfferId]);

  useEffect(() => {
    const key = JSON.stringify([query, categoryId, retryNonce]);
    if (key === initialKey.current) return;
    initialKey.current = null;
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setRefreshing(true);
    setLoadMoreError(null);
    getApiClient()
      .operations.getStoreCatalog({
        path: { id: storeId },
        query: buildCatalogQuery({ query, categoryId, limit: PAGE_LIMIT }),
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
  }, [storeId, query, categoryId, retryNonce, locale]);

  const loadMore = () => {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    getApiClient()
      .operations.getStoreCatalog({
        path: { id: storeId },
        query: buildCatalogQuery({ query, categoryId, cursor: nextCursor, limit: PAGE_LIMIT }),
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
  };

  const retry = () => {
    initialKey.current = null;
    setStatus('loading');
    setRetryNonce((nonce) => nonce + 1);
  };

  const clearFilters = () => {
    setQueryInput('');
    setQuery('');
    setCategoryId(null);
  };

  const filtered = query !== '' || categoryId !== null;
  const selectedNode = categoryId === null ? null : findCategory(categories, categoryId);
  const chipNodes =
    selectedNode !== null && !categories.some((node) => node.id === selectedNode.id)
      ? [selectedNode, ...categories]
      : categories;

  const chipClass = (selected: boolean) =>
    `inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
      selected
        ? 'border-brand-700 bg-brand-700 text-white'
        : 'border-line bg-surface text-ink hover:bg-neutral-100'
    }`;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setQuery(queryInput.trim());
  };

  return (
    <div>
      <form onSubmit={submitSearch} role="search" className="flex gap-2">
        <label htmlFor="catalog-search" className="sr-only">
          {t('web.catalog.searchLabel')}
        </label>
        <input
          id="catalog-search"
          type="search"
          value={queryInput}
          onChange={(event) => setQueryInput(event.target.value)}
          placeholder={t('web.catalog.searchPlaceholder')}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3 text-base shadow-sm placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        />
        <button type="submit" className={primaryButtonClass}>
          {t('common.search')}
        </button>
      </form>

      {categories.length > 0 ? (
        <div
          role="group"
          aria-label={t('web.catalog.categoryFilterLabel')}
          className="mt-4 flex flex-wrap gap-2"
        >
          <button
            type="button"
            aria-pressed={categoryId === null}
            onClick={() => setCategoryId(null)}
            className={chipClass(categoryId === null)}
          >
            {t('web.catalog.allCategories')}
          </button>
          {chipNodes.map((node) => (
            <button
              key={node.id}
              type="button"
              aria-pressed={categoryId === node.id}
              onClick={() => setCategoryId(categoryId === node.id ? null : node.id)}
              className={chipClass(categoryId === node.id)}
            >
              {localizedName(node.nameEn, node.nameNe, locale)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-6" aria-busy={refreshing || status === 'loading'}>
        {status === 'loading' ? (
          <>
            <p role="status" className="sr-only">
              {t('web.catalog.loading')}
            </p>
            <ProductGridSkeleton count={6} />
          </>
        ) : status === 'error' && error !== null ? (
          <SectionError title={t('web.catalog.errorTitle')} error={error} onRetry={retry} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('web.catalog.emptyTitle')}
            description={t(filtered ? 'web.catalog.emptyFiltered' : 'web.catalog.emptyStore')}
          >
            {filtered ? (
              <p className="mt-4">
                <button type="button" onClick={clearFilters} className={secondaryButtonClass}>
                  {t('web.catalog.clearFilters')}
                </button>
              </p>
            ) : null}
          </EmptyState>
        ) : (
          <>
            <p role="status" className="text-sm text-ink-muted">
              {items.length === 1
                ? t('web.catalog.resultsCountOne')
                : t('web.catalog.resultsCount', {
                    count: localizeDigits(String(items.length), locale === 'ne'),
                  })}
            </p>
            <div
              className={`mt-3 grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 xl:grid-cols-4 ${
                refreshing ? 'opacity-60' : ''
              }`}
            >
              {items.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  storeId={storeId}
                  storeSlug={storeSlug}
                  locale={locale}
                  favorites={favorites}
                />
              ))}
            </div>
            {loadMoreError !== null ? (
              <div className="mt-6">
                <SectionError
                  title={t('web.catalog.errorTitle')}
                  error={loadMoreError}
                  onRetry={loadMore}
                />
              </div>
            ) : nextCursor !== null ? (
              <p className="mt-6 text-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className={secondaryButtonClass}
                >
                  {loadingMore ? t('common.loading') : t('web.catalog.loadMore')}
                </button>
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
