'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiBaseUrl, getApiClient } from '../lib/api';
import { formatCardMoney, localizedName, resolveImageUrl } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import {
  ORDER_STATUSES,
  buildOrdersQuery,
  formatCount,
  formatOrderDate,
  mergeOrdersPage,
  parseOrderFilter,
  type CustomerOrderSummary,
  type OrderFilter,
  type OrderStatus,
} from '../lib/orders';
import { EmptyState, SectionError, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';

/**
 * Orders list (T8.06): status filter chips (one status per API
 * query, mirrored into `?status=`), keyset load-more, and order
 * cards. The API order (newest placed first) renders verbatim.
 * Guarded by the route's RequireAuth; the API enforces ownership.
 */
export function statusBadgeClass(status: OrderStatus): string {
  switch (status) {
    case 'delivered':
      return 'bg-brand-100 text-brand-900';
    case 'cancelled':
    case 'rejected':
      return 'bg-danger-50 text-danger-700';
    case 'picked_up':
    case 'rider_assigned':
      return 'bg-accent-100 text-accent-700';
    default:
      return 'bg-brand-50 text-brand-900';
  }
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useI18n();
  return (
    <span
      className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(status)}`}
    >
      {t(`order.status.${status}`)}
    </span>
  );
}

export function OrderCard({ order }: { order: CustomerOrderSummary }) {
  const { locale, t } = useI18n();
  const storeName = localizedName(order.store.nameEn, order.store.nameNe, locale);
  const logo = resolveImageUrl(order.store.logoUrl, apiBaseUrl());
  const orderNumber = formatCount(Number(order.orderNumber), locale);
  return (
    <li className="rounded-2xl border border-line bg-surface p-4 shadow-card transition hover:border-brand-200 hover:shadow-card-hover sm:p-5">
      <div className="flex items-start gap-3">
        {logo !== null ? (
          <Image
            src={logo}
            alt=""
            width={44}
            height={44}
            className="h-11 w-11 shrink-0 rounded-lg object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand-100 text-lg font-bold text-brand-900"
          >
            {storeName.slice(0, 1)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-ink">{storeName}</p>
            <StatusBadge status={order.status} />
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            {t('web.orders.orderNumber', { orderNumber })}
            {' · '}
            {t('web.orders.placedOn', { date: formatOrderDate(order.placedAt, locale) })}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {order.itemCount === 1
              ? t('web.orders.itemCountOne')
              : t('web.orders.itemsCount', { count: formatCount(order.itemCount, locale) })}
            {' · '}
            {t(`order.${order.paymentMethod}`)}
            {order.scheduledFor !== null
              ? ` · ${t('web.orders.scheduledFor', {
                  date: formatOrderDate(order.scheduledFor, locale),
                })}`
              : ''}
          </p>
        </div>
        <p className="shrink-0 text-lg font-extrabold tabular-nums text-ink">
          {formatCardMoney(order.total, locale)}
        </p>
      </div>
      <Link
        href={localePath(locale, `/orders/${order.id}`)}
        aria-label={`${t('web.orders.viewOrder')}: ${t('web.orders.orderNumber', { orderNumber })}`}
        className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-brand-600 px-4 py-2 text-sm font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.orders.viewOrder')}
      </Link>
    </li>
  );
}

export function OrdersList() {
  // The filter starts null until mount reads `?status=`: the route
  // prerenders as a static shell, so the query is client truth
  // (reading it during first render would mismatch hydration).
  const { locale, t } = useI18n();
  const [filter, setFilter] = useState<OrderFilter | null>(null);
  const [orders, setOrders] = useState<CustomerOrderSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<RenderedApiError | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (nextFilter: OrderFilter, cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor === null) setState('loading');
      else setLoadingMore(true);
      try {
        const page = await getApiClient().operations.listOrders({
          query: buildOrdersQuery(nextFilter, cursor),
        });
        if (mine !== seq.current) return;
        setOrders((current) =>
          cursor === null ? page.items : mergeOrdersPage(current, page.items),
        );
        setNextCursor(page.nextCursor);
        setError(null);
        setLoadMoreError(null);
        setState('ready');
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor !== null) {
          // A failed load-more keeps the loaded cards; only the
          // first page failure replaces the list with an error.
          setLoadMoreError(renderApiError(caught, locale));
        } else {
          setError(renderApiError(caught, locale));
          setState('error');
        }
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    setFilter(
      parseOrderFilter(new URLSearchParams(window.location.search).get('status') ?? undefined),
    );
  }, []);

  useEffect(() => {
    if (filter === null) return;
    void load(filter, null);
    // Filter changes restart the walk; load is stable per locale.
  }, [filter]);

  const chooseFilter = (next: OrderFilter) => {
    setFilter(next);
    const url = new URL(window.location.href);
    if (next === 'all') url.searchParams.delete('status');
    else url.searchParams.set('status', next);
    window.history.replaceState(null, '', url);
  };

  const filters: OrderFilter[] = ['all', ...ORDER_STATUSES];
  const activeFilter: OrderFilter = filter ?? 'all';

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t('web.orders.title')}
      </h1>

      <div
        role="group"
        aria-label={t('web.orders.filterLabel')}
        className="mt-5 flex flex-wrap gap-2 pb-1"
      >
        {filters.map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-pressed={activeFilter === candidate}
            onClick={() => chooseFilter(candidate)}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3.5 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
              activeFilter === candidate
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-line bg-surface text-ink hover:bg-brand-50'
            }`}
          >
            {candidate === 'all' ? t('web.orders.filterAll') : t(`order.status.${candidate}`)}
          </button>
        ))}
      </div>

      <p aria-live="polite" className="mt-4 text-sm text-ink-muted">
        {state === 'ready'
          ? orders.length === 1
            ? t('web.orders.countOne')
            : t('web.orders.count', { count: formatCount(orders.length, locale) })
          : ''}
      </p>

      {state === 'loading' ? (
        <p role="status" className="mt-6 text-ink-muted">
          {t('web.orders.loading')}
        </p>
      ) : state === 'error' && error !== null ? (
        <div className="mt-6">
          <SectionError
            title={t('web.orders.errorTitle')}
            error={error}
            onRetry={() => void load(activeFilter, null)}
          />
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title={
              filter === 'all' ? t('web.orders.emptyTitle') : t('web.orders.emptyFilteredTitle')
            }
            description={
              activeFilter === 'all'
                ? t('web.orders.emptyDescription')
                : t('web.orders.emptyFilteredDescription')
            }
          >
            <Link
              href={localePath(locale, '/stores')}
              className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-5 py-2 font-bold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.cart.continueShopping')}
            </Link>
          </EmptyState>
        </div>
      ) : (
        <>
          <ul className="mt-4 space-y-3">
            {orders.map((order) => (
              <OrderCard key={order.id} order={order} />
            ))}
          </ul>
          {loadMoreError !== null ? (
            <p role="alert" className="mt-4 text-sm text-danger-700">
              {loadMoreError.message}
            </p>
          ) : null}
          {nextCursor !== null ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void load(activeFilter, nextCursor)}
              className={`${secondaryButtonClass} mt-6 w-full disabled:opacity-60`}
            >
              {loadingMore ? t('web.orders.loadingMore') : t('web.orders.loadMore')}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
