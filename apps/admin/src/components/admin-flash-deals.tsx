'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AdminStore } from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import type { Product, Variant } from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  flashDealBody,
  flashDealState,
  type FlashDeal,
  type FlashDealInput,
} from '../lib/rider-admin';
import { FilterSelect, useAdminSection } from './admin-shared';
import { ErrorBanner, Field, inputClassName, primaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { EmptyState, ErrorState, LoadingState } from './states';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Flash deals admin (redesign Phase D on Phase F API): list with
 * live/upcoming/ended state and sold counts, create via cascading
 * store → product → variant pickers (no raw IDs). The API has no
 * early-end/update endpoint yet — deals end at their end time, and
 * the screen says so instead of offering a dead button.
 */

const EMPTY: FlashDealInput = {
  storeId: '',
  variantId: '',
  titleEn: '',
  titleNe: '',
  dealPrice: '',
  startsAt: '',
  endsAt: '',
  stockLimit: '',
};

const STATE_TONES = { live: 'ok', upcoming: 'warn', ended: 'muted', inactive: 'danger' } as const;

export function AdminFlashDeals() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [deals, setDeals] = useState<FlashDeal[] | null>(null);
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [productId, setProductId] = useState('');
  const [input, setInput] = useState<FlashDealInput>(EMPTY);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const api = getApiClient();
      const [dealPage, storePage] = await Promise.all([
        api.operations.listFlashDeals(),
        api.operations.listAdminStores({ query: { limit: 100, status: 'approved' } }),
      ]);
      setDeals(dealPage.items);
      setStores(storePage.items);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  useEffect(() => {
    setProducts([]);
    setVariants([]);
    setProductId('');
    if (input.storeId === '') return;
    let cancelled = false;
    void getApiClient()
      .operations.listStoreProducts({ path: { id: input.storeId }, query: { limit: 100 } })
      .then((page) => {
        if (!cancelled) setProducts(page.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [input.storeId]);

  useEffect(() => {
    setVariants([]);
    if (input.storeId === '' || productId === '') return;
    let cancelled = false;
    void getApiClient()
      .operations.listProductVariants({ path: { id: input.storeId, productId }, query: {} })
      .then((page) => {
        if (!cancelled) setVariants(page.items.filter((variant) => variant.isActive));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [input.storeId, productId]);

  if (!allowed) return panel;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = flashDealBody(input);
    if (body === null) {
      setFormError(t('console.flashDeals.invalid'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      await getApiClient().operations.createFlashDeal({ body });
      setSaved(true);
      setInput(EMPTY);
      setProductId('');
      await load();
    } catch (caught) {
      setFormError(renderApiError(caught, locale).message);
    } finally {
      setBusy(false);
    }
  };

  const textField = (
    key: 'titleEn' | 'titleNe' | 'dealPrice' | 'stockLimit',
    labelKey: string,
    inputMode?: 'decimal' | 'numeric',
  ) => (
    <Field id={`deal-${key}`} label={t(labelKey)}>
      <input
        id={`deal-${key}`}
        className={inputClassName}
        inputMode={inputMode}
        value={input[key]}
        onChange={(event) => setInput((current) => ({ ...current, [key]: event.target.value }))}
      />
    </Field>
  );

  return (
    <div className="space-y-5">
      <h1 className="console-page-title">{t('console.flashDeals.title')}</h1>
      <SavedNote show={saved} message={t('console.flashDeals.saved')} />
      <ErrorState error={error} onRetry={() => void load()} />
      {deals === null ? (
        error === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : null
      ) : deals.length === 0 ? (
        <EmptyState>{t('console.flashDeals.empty')}</EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {deals.map((deal) => {
            const state = flashDealState(deal);
            return (
              <li key={deal.id} className="console-card min-w-0 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words font-extrabold">
                    {pickLocalized(locale, deal.titleEn, deal.titleNe)}
                  </span>
                  <StatusBadge tone={STATE_TONES[state]}>
                    {t(`console.flashDeals.state.${state}`)}
                  </StatusBadge>
                </div>
                <p className="mt-2">
                  <span className="text-xl font-extrabold text-accent-700">
                    {fmt.money(deal.dealPrice)}
                  </span>{' '}
                  <span className="text-sm text-ink-muted line-through">
                    {t('console.flashDeals.original', { amount: fmt.money(deal.originalPrice) })}
                  </span>
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t('console.flashDeals.window', {
                      start: fmt.timestamp(deal.startsAt),
                      end: fmt.timestamp(deal.endsAt),
                    })}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t('console.flashDeals.sold', { sold: fmt.digits(String(deal.soldCount)) })}
                    {deal.stockLimit !== null
                      ? ` ${t('console.flashDeals.stockOf', { limit: fmt.digits(String(deal.stockLimit)) })}`
                      : ''}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={(event) => void submit(event)} className="console-card space-y-4 p-4 sm:p-5">
        <h2 className="console-section-title">{t('console.flashDeals.create')}</h2>
        <ErrorBanner error={formError} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FilterSelect
            id="deal-store"
            label={t('console.flashDeals.store')}
            value={input.storeId}
            options={[
              { value: '', label: t('console.flashDeals.choose') },
              ...stores.map((store) => ({
                value: store.id,
                label: pickLocalized(locale, store.nameEn, store.nameNe),
              })),
            ]}
            onChange={(value) =>
              setInput((current) => ({ ...current, storeId: value, variantId: '' }))
            }
          />
          <FilterSelect
            id="deal-product"
            label={t('console.flashDeals.product')}
            value={productId}
            options={[
              { value: '', label: t('console.flashDeals.choose') },
              ...products.map((product) => ({
                value: product.id,
                label: pickLocalized(locale, product.nameEn, product.nameNe),
              })),
            ]}
            onChange={(value) => {
              setProductId(value);
              setInput((current) => ({ ...current, variantId: '' }));
            }}
          />
          <FilterSelect
            id="deal-variant"
            label={t('console.flashDeals.variant')}
            value={input.variantId}
            options={[
              { value: '', label: t('console.flashDeals.choose') },
              ...variants.map((variant) => ({
                value: variant.id,
                label: t('console.flashDeals.variantPrice', {
                  label: pickLocalized(locale, variant.nameEn, variant.nameNe),
                  price: fmt.money(variant.price),
                }),
              })),
            ]}
            onChange={(value) => setInput((current) => ({ ...current, variantId: value }))}
          />
          {textField('titleEn', 'console.flashDeals.titleEn')}
          {textField('titleNe', 'console.flashDeals.titleNe')}
          {textField('dealPrice', 'console.flashDeals.dealPrice', 'decimal')}
          <Field id="deal-startsAt" label={t('console.flashDeals.startsAt')}>
            <input
              id="deal-startsAt"
              type="datetime-local"
              className={inputClassName}
              value={input.startsAt}
              onChange={(event) =>
                setInput((current) => ({ ...current, startsAt: event.target.value }))
              }
            />
          </Field>
          <Field id="deal-endsAt" label={t('console.flashDeals.endsAt')}>
            <input
              id="deal-endsAt"
              type="datetime-local"
              className={inputClassName}
              value={input.endsAt}
              onChange={(event) =>
                setInput((current) => ({ ...current, endsAt: event.target.value }))
              }
            />
          </Field>
          {textField('stockLimit', 'console.flashDeals.stockLimit', 'numeric')}
        </div>
        <button
          type="submit"
          disabled={busy}
          className={`${primaryButtonClassName} sm:w-auto sm:min-w-48`}
        >
          {t('console.flashDeals.create')}
        </button>
      </form>
    </div>
  );
}
