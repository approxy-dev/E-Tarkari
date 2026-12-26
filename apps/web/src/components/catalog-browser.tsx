'use client';

import { useMemo, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { formatCardMoney } from '../lib/discovery';
import {
  EMPTY_CATALOG_FILTERS,
  filterCatalog,
  paginateCatalog,
  paginationWindow,
  sortCatalog,
  type CatalogEntry,
  type CatalogFilters,
  type CatalogSort,
  type FeedCategory,
} from '../lib/redesign';
import { EmptyState } from './discovery-states';
import { useFavorites } from './use-favorites';
import { useI18n } from './i18n-provider';
import { ProductCard } from './product-card';

const PAGE_SIZE = 12;
const MAX_PRICE_RS = 1000;

export interface CatalogInitial {
  query: string;
  categoryId: string | null;
  flashOnly: boolean;
  onOfferOnly: boolean;
}

/**
 * Cross-store catalog browser (redesign Phase C, w3): filter sidebar
 * (category, price ceiling, store, rating, offer/stock toggles),
 * sort bar, quick chips, product grid, pagination. Filtering is the
 * pure `lib/redesign` logic over the server-aggregated entries;
 * search synonyms arrive pre-expanded from the suggestions endpoint.
 */
export function CatalogBrowser({
  entries,
  categories,
  stores,
  expandedTerms,
  initial,
}: {
  entries: CatalogEntry[];
  categories: FeedCategory[];
  stores: Array<{ id: string; slug: string; nameEn: string; nameNe: string }>;
  expandedTerms: string[];
  initial: CatalogInitial;
}) {
  const { locale, t } = useI18n();
  const favorites = useFavorites();
  const [filters, setFilters] = useState<CatalogFilters>({
    ...EMPTY_CATALOG_FILTERS,
    query: initial.query,
    expandedTerms,
    categoryId: initial.categoryId,
    flashOnly: initial.flashOnly,
    onOfferOnly: initial.onOfferOnly,
  });
  const [sort, setSort] = useState<CatalogSort>('best');
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [maxPriceRs, setMaxPriceRs] = useState<number>(MAX_PRICE_RS);

  const update = (patch: Partial<CatalogFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  const filtered = useMemo(
    () => sortCatalog(filterCatalog(entries, filters), sort),
    [entries, filters, sort],
  );
  const paged = paginateCatalog(filtered, page, PAGE_SIZE);

  const sortOptions: Array<{ value: CatalogSort; label: string }> = [
    { value: 'best', label: t('web.catalog.sortBest') },
    { value: 'price-asc', label: t('web.catalog.sortPriceLow') },
    { value: 'price-desc', label: t('web.catalog.sortPriceHigh') },
    { value: 'rating', label: t('web.catalog.sortRating') },
  ];

  const chips: Array<{ label: string; active: boolean; onClick: () => void }> = [
    {
      label: t('web.catalog.filterAll'),
      active:
        !filters.flashOnly && !filters.onOfferOnly && !filters.organicOnly && !filters.inStockOnly,
      onClick: () =>
        update({ flashOnly: false, onOfferOnly: false, organicOnly: false, inStockOnly: false }),
    },
    {
      label: t('web.catalog.filterFlash'),
      active: filters.flashOnly,
      onClick: () => update({ flashOnly: !filters.flashOnly }),
    },
    {
      label: t('web.catalog.filterOnOffer'),
      active: filters.onOfferOnly,
      onClick: () => update({ onOfferOnly: !filters.onOfferOnly }),
    },
    {
      label: t('web.catalog.filterOrganic'),
      active: filters.organicOnly,
      onClick: () => update({ organicOnly: !filters.organicOnly }),
    },
    {
      label: t('web.catalog.onlyInStock'),
      active: filters.inStockOnly,
      onClick: () => update({ inStockOnly: !filters.inStockOnly }),
    },
    {
      label: t('web.catalog.filterUnder100'),
      active: filters.maxPricePaisa === 10000n,
      onClick: () => update({ maxPricePaisa: filters.maxPricePaisa === 10000n ? null : 10000n }),
    },
  ];

  const checkboxClass =
    'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[15px] text-ink hover:bg-brand-50';
  const inputClass = 'h-5 w-5 shrink-0 accent-[#0B5D2E]';

  const filterPanel = (
    <div className="space-y-5">
      {categories.length > 0 ? (
        <fieldset>
          <legend className="text-base font-bold text-ink">{t('web.nav.categories')}</legend>
          <div className="mt-1.5">
            <label className={checkboxClass}>
              <input
                type="radio"
                name="catalog-category"
                checked={filters.categoryId === null}
                onChange={() => update({ categoryId: null })}
                className={inputClass}
              />
              {t('web.stores.allCategories')}
            </label>
            {categories.map((category) => (
              <label key={category.id} className={checkboxClass}>
                <input
                  type="radio"
                  name="catalog-category"
                  checked={filters.categoryId === category.id}
                  onChange={() => update({ categoryId: category.id })}
                  className={inputClass}
                />
                <span className="min-w-0 truncate">
                  {locale === 'ne' ? category.nameNe : category.nameEn}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div>
        <label htmlFor="catalog-max-price" className="text-base font-bold text-ink">
          {t('web.catalog.priceTitle')}
        </label>
        <p className="mt-1 text-sm font-semibold text-ink">
          {formatCardMoney(`${maxPriceRs}.00`, locale)}
        </p>
        <input
          id="catalog-max-price"
          type="range"
          min={50}
          max={MAX_PRICE_RS}
          step={10}
          value={maxPriceRs}
          onChange={(event) => {
            const value = Number(event.target.value);
            setMaxPriceRs(value);
            update({ maxPricePaisa: value >= MAX_PRICE_RS ? null : BigInt(value) * 100n });
          }}
          className="mt-1 h-11 w-full accent-[#0B5D2E]"
        />
      </div>

      {stores.length > 0 ? (
        <fieldset>
          <legend className="text-base font-bold text-ink">{t('web.catalog.storeTitle')}</legend>
          <div className="mt-1.5">
            {stores.map((store) => {
              const checked = filters.storeIds.includes(store.id);
              return (
                <label key={store.id} className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      update({
                        storeIds: checked
                          ? filters.storeIds.filter((id) => id !== store.id)
                          : [...filters.storeIds, store.id],
                      })
                    }
                    className={inputClass}
                  />
                  <span className="min-w-0 truncate">
                    {locale === 'ne' ? store.nameNe : store.nameEn}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      <fieldset>
        <legend className="text-base font-bold text-ink">{t('web.catalog.ratingTitle')}</legend>
        <div className="mt-1.5">
          {[4.5, 4].map((value) => (
            <label key={value} className={checkboxClass}>
              <input
                type="radio"
                name="catalog-rating"
                checked={filters.minRating === value}
                onChange={() => update({ minRating: value })}
                className={inputClass}
              />
              <span aria-hidden="true" className="font-bold text-accent-700">
                {'★ '}
              </span>
              {t('web.catalog.ratingUp', {
                value: localizeDigits(value.toFixed(1), locale === 'ne'),
              })}
            </label>
          ))}
          <label className={checkboxClass}>
            <input
              type="checkbox"
              checked={filters.onOfferOnly}
              onChange={() => update({ onOfferOnly: !filters.onOfferOnly })}
              className={inputClass}
            />
            {t('web.catalog.filterOnOffer')}
          </label>
        </div>
      </fieldset>

      <button
        type="button"
        onClick={() => {
          setFilters({ ...EMPTY_CATALOG_FILTERS, expandedTerms });
          setMaxPriceRs(MAX_PRICE_RS);
          setPage(1);
        }}
        className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.catalog.clearFilters')}
      </button>
    </div>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      <aside className="sticky top-40 hidden h-fit rounded-[18px] border border-line bg-surface p-5 shadow-card lg:block">
        {filterPanel}
      </aside>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-line bg-surface p-4 shadow-card sm:p-5">
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold tracking-tight text-ink sm:text-2xl">
              {initial.query.trim() !== ''
                ? t('web.catalog.resultsFor', { query: initial.query.trim() })
                : t('web.catalog.pageTitle')}
            </h1>
            <p className="mt-0.5 text-sm text-ink-muted">
              {filtered.length === 1
                ? t('web.catalog.resultsCountOne')
                : t('web.catalog.resultsCount', {
                    count: localizeDigits(String(filtered.length), locale === 'ne'),
                  })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink-muted">{t('web.catalog.sortBy')}</span>
            {sortOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={sort === option.value}
                onClick={() => {
                  setSort(option.value);
                  setPage(1);
                }}
                className={`inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  sort === option.value
                    ? 'bg-brand-600 text-white'
                    : 'border border-line bg-surface text-ink hover:bg-brand-50'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {categories.length > 0 ? (
          <div
            role="group"
            aria-label={t('web.catalog.categoryFilterLabel')}
            className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              aria-pressed={filters.categoryId === null}
              onClick={() => update({ categoryId: null })}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                filters.categoryId === null
                  ? 'bg-brand-600 text-white'
                  : 'border border-line bg-surface text-ink hover:bg-brand-50'
              }`}
            >
              {t('web.catalog.allCategories')}
            </button>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={filters.categoryId === category.id}
                onClick={() => update({ categoryId: category.id })}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  filters.categoryId === category.id
                    ? 'bg-brand-600 text-white'
                    : 'border border-line bg-surface text-ink hover:bg-brand-50'
                }`}
              >
                {locale === 'ne' ? category.nameNe : category.nameEn}
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-4 text-sm font-bold text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 lg:hidden"
          >
            {filtersOpen ? t('web.catalog.hideFilters') : t('web.catalog.showFilters')}
          </button>
          {chips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              aria-pressed={chip.active}
              onClick={chip.onClick}
              className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                chip.active
                  ? 'bg-brand-600 text-white'
                  : 'border border-line bg-surface text-ink hover:bg-brand-50'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {filtersOpen ? (
          <div className="mt-3 rounded-[18px] border border-line bg-surface p-4 shadow-card lg:hidden">
            {filterPanel}
          </div>
        ) : null}

        {paged.items.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title={t('web.catalog.emptyMatchTitle')}
              description={t('web.catalog.emptyMatchBody')}
            />
          </div>
        ) : (
          <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 xl:grid-cols-4">
            {paged.items.map((entry) => (
              <li key={`${entry.storeId}-${entry.product.id}`} className="flex">
                <ProductCard
                  product={entry.product}
                  storeId={entry.storeId}
                  storeSlug={entry.storeSlug}
                  locale={locale}
                  favorites={favorites}
                  storeName={locale === 'ne' ? entry.storeNameNe : entry.storeNameEn}
                  isFlashDeal={entry.isFlashDeal}
                />
              </li>
            ))}
          </ul>
        )}

        {paged.pageCount > 1 ? (
          <nav
            aria-label={t('web.catalog.pageLabel')}
            className="mt-6 flex flex-wrap items-center justify-center gap-2"
          >
            <button
              type="button"
              disabled={paged.page <= 1}
              onClick={() => setPage(paged.page - 1)}
              aria-label={t('web.catalog.previousPage')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line bg-surface px-3 font-bold text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {'‹'}
            </button>
            {paginationWindow(paged.page, paged.pageCount).map((value, index) =>
              value === 'ellipsis' ? (
                <span
                  key={`ellipsis-${index}`}
                  aria-hidden="true"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center font-bold text-ink-muted"
                >
                  {'…'}
                </span>
              ) : (
                <button
                  key={value}
                  type="button"
                  aria-current={value === paged.page ? 'page' : undefined}
                  aria-label={t('web.catalog.pageNumber', {
                    page: localizeDigits(String(value), locale === 'ne'),
                  })}
                  onClick={() => setPage(value)}
                  className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl px-3 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                    value === paged.page
                      ? 'bg-brand-600 text-white'
                      : 'border border-line bg-surface text-ink hover:bg-brand-50'
                  }`}
                >
                  {localizeDigits(String(value), locale === 'ne')}
                </button>
              ),
            )}
            <button
              type="button"
              disabled={paged.page >= paged.pageCount}
              onClick={() => setPage(paged.page + 1)}
              aria-label={t('web.catalog.nextPage')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line bg-surface px-3 font-bold text-ink disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {'›'}
            </button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
