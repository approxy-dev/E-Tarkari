'use client';

import { StatCard } from '@etarkari/ui/web';
import { Chip } from '@etarkari/ui/web';
import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  ORDER_POLL_INTERVAL_MS,
  groupQueue,
  shouldPoll,
  type StoreOrderSummary,
} from '../lib/orders';
import { secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { OrderStatusBadge, useOrderFormatters } from './orders-shared';
import { usePendingOrders } from './pending-orders';
import { ReturnsReview } from './returns-review';
import { useStoreSection } from './store-section';

/**
 * Order operations (T9.04): the live queue grouped by status, polling
 * every 12 s while the tab is visible (ADR 0022; the store queue has
 * no ETag yet, so each poll is a plain re-read), with the returns
 * review as the second tab. New-pending sound/badge/announcement live
 * in the shell-level PendingOrdersProvider so they work console-wide;
 * the mute toggle is here. Cards link to the order detail bench.
 */

async function fetchQueue(storeId: string): Promise<StoreOrderSummary[]> {
  const api = getApiClient();
  const orders: StoreOrderSummary[] = [];
  let cursor: string | undefined;
  // Walk the whole queue (bounded) so grouping is complete, not page 1.
  for (let page = 0; page < 5; page += 1) {
    const result = await api.operations.listStoreOrders({
      path: { id: storeId },
      query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
    });
    orders.push(...result.items);
    cursor = result.nextCursor ?? undefined;
    if (cursor === undefined) break;
  }
  return orders;
}

function OrderQueue({ storeId }: { storeId: string }) {
  const { locale, t } = useI18n();
  const fmt = useOrderFormatters();
  const { soundEnabled, setSoundEnabled } = usePendingOrders();
  const [orders, setOrders] = useState<StoreOrderSummary[] | null>(null);
  const [filter, setFilter] = useState<
    'all' | 'new' | 'packing' | 'out' | 'delivered' | 'cancelled' | 'cod'
  >('all');
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const items = await fetchQueue(storeId);
      setOrders(items);
      setError(null);
      setUpdatedAt(new Date());
    } catch (err) {
      setError(renderApiError(err, locale));
    } finally {
      inFlight.current = false;
    }
  }, [storeId, locale]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (shouldPoll(document.visibilityState)) void load();
    }, ORDER_POLL_INTERVAL_MS);
    const onVisible = () => {
      if (shouldPoll(document.visibilityState)) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const filtered =
    orders === null
      ? []
      : orders.filter((order) => {
          switch (filter) {
            case 'new':
              return order.status === 'pending';
            case 'packing':
              return ['accepted', 'preparing', 'ready_for_pickup'].includes(order.status);
            case 'out':
              return ['rider_assigned', 'picked_up'].includes(order.status);
            case 'delivered':
              return order.status === 'delivered';
            case 'cancelled':
              return order.status === 'cancelled' || order.status === 'rejected';
            case 'cod':
              return order.paymentMethod === 'cod';
            default:
              return true;
          }
        });
  const groups = groupQueue(filtered);
  const count = (statuses: string[]) =>
    orders === null ? 0 : orders.filter((order) => statuses.includes(order.status)).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void load()} className={secondaryButtonClassName}>
          {t('console.orders.refresh')}
        </button>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={soundEnabled}
            onChange={(event) => setSoundEnabled(event.target.checked)}
            className="h-4 w-4 accent-brand-600"
          />
          {t(soundEnabled ? 'console.orders.soundOn' : 'console.orders.soundOff')}
        </label>
        {updatedAt !== null ? (
          <span className="text-xs text-ink-muted">
            {t('console.orders.lastUpdated', { time: fmt.timestamp(updatedAt.toISOString()) })}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-ink-muted">{t('console.orders.soundHelp')}</p>
      {orders !== null ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              tone="dark"
              label={t('console.orders.statsNew')}
              value={fmt.digits(String(count(['pending'])))}
              deltaLabel={t('console.orders.statsNewHelp')}
            />
            <StatCard
              label={t('console.orders.statsPacking')}
              value={fmt.digits(String(count(['accepted', 'preparing'])))}
            />
            <StatCard
              label={t('console.orders.statsReady')}
              value={fmt.digits(String(count(['ready_for_pickup'])))}
            />
            <StatCard
              label={t('console.orders.statsOut')}
              value={fmt.digits(String(count(['rider_assigned', 'picked_up'])))}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('console.orders.title')}>
            {(
              [
                ['all', t('console.orders.filterAll')],
                ['new', t('console.orders.statsNew')],
                ['packing', t('console.orders.statsPacking')],
                ['out', t('console.orders.statsOut')],
                ['delivered', t('console.orders.status.delivered')],
                ['cancelled', t('console.orders.status.cancelled')],
                ['cod', t('console.orders.filterCod')],
              ] as const
            ).map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                selected={filter === value}
                onPress={() => setFilter(value)}
              />
            ))}
          </div>
        </>
      ) : null}
      <ErrorState error={error} onRetry={() => void load()} />
      {orders === null ? (
        error === null ? (
          <LoadingState message={t('console.orders.loading')} />
        ) : null
      ) : orders.length === 0 ? (
        <EmptyState>{t('console.orders.empty')}</EmptyState>
      ) : groups.length === 0 ? (
        <EmptyState>{t('console.admin.common.emptyFiltered')}</EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.status} aria-label={t(`console.orders.groups.${group.status}`)}>
            <h2 className="mb-2 flex items-center gap-2 text-base font-bold">
              {t(`console.orders.groups.${group.status}`)}
              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted">
                {group.orders.length}
              </span>
            </h2>
            <ul className="space-y-2">
              {group.orders.map((order) => (
                <li key={order.id}>
                  <Link
                    href={`/orders/${order.id}`}
                    aria-label={t('console.orders.openOrder', { number: order.orderNumber })}
                    className="block rounded-[18px] border border-line bg-surface p-4 shadow-card transition hover:border-brand-600/50 focus:outline-none focus:ring-2 focus:ring-brand-600/50"
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-bold">
                        {t('console.orders.orderNumber', { number: fmt.digits(order.orderNumber) })}
                      </span>
                      <OrderStatusBadge status={order.status} />
                      <span className="text-sm text-ink-muted">
                        {t('console.orders.recipient', { name: order.recipientName })}
                      </span>
                      <span className="ml-auto font-bold text-brand-900">
                        {fmt.money(order.total)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">
                      {order.itemCount === 1
                        ? t('console.orders.itemsCountOne')
                        : t('console.orders.itemsCount', { count: order.itemCount })}
                      {' · '}
                      {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                      {' · '}
                      {t(`console.orders.paymentStatus.${order.paymentStatus}`)}
                      {' · '}
                      {t('console.orders.placedAt', { time: fmt.timestamp(order.placedAt) })}
                      {order.scheduledFor !== null
                        ? ` · ${t('console.orders.scheduledFor', { time: fmt.timestamp(order.scheduledFor) })}`
                        : ''}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export function Orders() {
  const { locale, t } = useI18n();
  const { store, panel } = useStoreSection('orders');
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab') === 'returns' ? 'returns' : 'queue';

  if (panel !== null || store === null) return panel;

  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-semibold transition ${
      active ? 'bg-brand-600 text-white' : 'border border-line bg-white text-ink hover:bg-brand-50'
    }`;

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-[26px] font-extrabold tracking-tight">{t('console.orders.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {t('console.orders.subtitle', {
            name: pickLocalized(locale, store.nameEn, store.nameNe),
          })}
        </p>
      </header>
      <nav aria-label={t('console.orders.title')} className="flex gap-2">
        <Link
          href="/orders"
          aria-current={tab === 'queue' ? 'page' : undefined}
          className={tabClass(tab === 'queue')}
        >
          {t('console.orders.tabs.queue')}
        </Link>
        <Link
          href="/orders?tab=returns"
          aria-current={tab === 'returns' ? 'page' : undefined}
          className={tabClass(tab === 'returns')}
        >
          {t('console.orders.tabs.returns')}
        </Link>
      </nav>
      {tab === 'returns' ? (
        <ReturnsReview
          key={store.id}
          storeId={store.id}
          storeName={pickLocalized(locale, store.nameEn, store.nameNe)}
        />
      ) : (
        <OrderQueue key={store.id} storeId={store.id} />
      )}
    </div>
  );
}
