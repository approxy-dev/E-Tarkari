'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { findCategory, localizedName, type CategoryTreeNode } from '../lib/discovery';
import type { RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import type { InitialStores } from '../lib/server-discovery';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { useLocation } from './location-provider';
import { StoreCard, StoreGridSkeleton } from './store-card';
import { useStoreDiscovery } from './use-store-discovery';

const PAGE_LIMIT = 20;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Store list island (T8.03): search + category chips + pin-priced cards
 * + keyset load-more. The first page arrives server-rendered (`initial`,
 * point-less) for first paint/SEO; this component takes over for the
 * pin, typing and filtering. Filter state mirrors into the URL with
 * `history.replaceState` — shareable/back-button-safe URLs without an
 * RSC refetch per keystroke (the language switcher reads
 * `window.location.search`, so it preserves these filters too).
 */
export function StoreList({
  initial,
  initialError,
  initialQuery,
  initialCategoryId,
  categories,
}: {
  initial: InitialStores | null;
  initialError: RenderedApiError | null;
  initialQuery: string;
  initialCategoryId: string | null;
  categories: CategoryTreeNode[];
}) {
  const { locale, t } = useI18n();
  const { clearLocation } = useLocation();
  const [queryInput, setQueryInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [categoryId, setCategoryId] = useState<string | null>(initialCategoryId);
  const [quick, setQuick] = useState<'all' | 'open' | 'free' | 'rating'>('all');

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query !== '') params.set('q', query);
    if (categoryId !== null) params.set('category', categoryId);
    const search = params.toString();
    window.history.replaceState(
      null,
      '',
      `${localePath(locale, '/stores')}${search === '' ? '' : `?${search}`}`,
    );
  }, [query, categoryId, locale]);

  const discovery = useStoreDiscovery({ query, categoryId, limit: PAGE_LIMIT, initial });
  const { items, status, error, hasPin } = discovery;
  const filtered = query !== '' || categoryId !== null;
  // Nearest first whenever distances are known (the API orders this
  // way with a pin; this keeps the promise after quick filters too).
  const visibleItems = [...items]
    .sort(
      (a, b) => (a.distanceM ?? Number.MAX_SAFE_INTEGER) - (b.distanceM ?? Number.MAX_SAFE_INTEGER),
    )
    .filter((store) =>
      quick === 'open'
        ? store.openNow
        : quick === 'free'
          ? store.freeDeliveryAbove !== null
          : quick === 'rating'
            ? Number(store.ratingAvg) >= 4.5
            : true,
    );

  // Chips are the roots; a leaf selected via banner/tile deep link still
  // gets its chip so the active filter is visible and removable.
  const selectedNode = categoryId === null ? null : findCategory(categories, categoryId);
  const chipNodes =
    selectedNode !== null && !categories.some((node) => node.id === selectedNode.id)
      ? [selectedNode, ...categories]
      : categories;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setQuery(queryInput.trim());
  };

  const clearFilters = () => {
    setQueryInput('');
    setQuery('');
    setCategoryId(null);
  };

  const chipClass = (selected: boolean) =>
    `inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
      selected
        ? 'border-brand-600 bg-brand-600 text-white'
        : 'border-line bg-surface text-ink hover:bg-brand-50'
    }`;

  return (
    <div>
      <form onSubmit={submitSearch} role="search" className="flex gap-2">
        <label htmlFor="stores-search" className="sr-only">
          {t('web.stores.searchLabel')}
        </label>
        <input
          id="stores-search"
          type="search"
          value={queryInput}
          onChange={(event) => setQueryInput(event.target.value)}
          placeholder={t('web.stores.searchPlaceholder')}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-4 py-3 text-base shadow-sm placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        />
        <button type="submit" className={primaryButtonClass}>
          {t('common.search')}
        </button>
      </form>

      {categories.length > 0 ? (
        <div
          role="group"
          aria-label={t('web.stores.categoryFilterLabel')}
          className="mt-4 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible"
        >
          <button
            type="button"
            aria-pressed={categoryId === null}
            onClick={() => setCategoryId(null)}
            className={chipClass(categoryId === null)}
          >
            {t('web.stores.allCategories')}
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

      <div role="group" aria-label={t('web.stores.title')} className="mt-3 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
        {(
          [
            ['all', t('web.stores.filterAll')],
            ['open', t('web.stores.filterOpen')],
            ['free', t('web.stores.filterFreeDelivery')],
            ['rating', t('web.stores.filterRating')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={quick === value}
            onClick={() => setQuick(value)}
            className={chipClass(quick === value)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-5" aria-busy={discovery.refreshing || status === 'loading'}>
        {status === 'loading' ? (
          <>
            <p role="status" className="sr-only">
              {t('web.stores.loading')}
            </p>
            <StoreGridSkeleton count={6} />
          </>
        ) : status === 'error' && (error ?? initialError) !== null ? (
          <SectionError
            title={t('web.stores.errorTitle')}
            error={(error ?? initialError) as RenderedApiError}
            onRetry={discovery.retry}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('web.stores.emptyTitle')}
            description={t(
              filtered
                ? 'web.stores.emptyFiltered'
                : hasPin
                  ? 'web.stores.emptyNearPin'
                  : 'web.stores.emptyNoStores',
            )}
          >
            {filtered ? (
              <p className="mt-4">
                <button type="button" onClick={clearFilters} className={secondaryButtonClass}>
                  {t('web.stores.clearFilters')}
                </button>
              </p>
            ) : hasPin ? (
              <p className="mt-4">
                <button type="button" onClick={clearLocation} className={secondaryButtonClass}>
                  {t('web.stores.browseAllStores')}
                </button>
              </p>
            ) : null}
          </EmptyState>
        ) : (
          <>
            <p role="status" className="text-sm text-ink-muted">
              {visibleItems.length === 1
                ? t('web.stores.resultsCountOne')
                : t('web.stores.resultsCount', {
                    count: localizeDigits(String(visibleItems.length), locale === 'ne'),
                  })}
            </p>
            <div
              className={`mt-3 grid gap-4 md:grid-cols-2 ${
                discovery.refreshing ? 'opacity-60' : ''
              }`}
            >
              {visibleItems.map((store) => (
                <StoreCard key={store.id} store={store} locale={locale} hasPin={hasPin} />
              ))}
            </div>
            {discovery.loadMoreError !== null ? (
              <div className="mt-6">
                <SectionError
                  title={t('web.stores.errorTitle')}
                  error={discovery.loadMoreError}
                  onRetry={discovery.loadMore}
                />
              </div>
            ) : discovery.hasMore ? (
              <p className="mt-6 text-center">
                <button
                  type="button"
                  onClick={discovery.loadMore}
                  disabled={discovery.loadingMore}
                  className={secondaryButtonClass}
                >
                  {discovery.loadingMore ? t('common.loading') : t('web.stores.loadMore')}
                </button>
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
