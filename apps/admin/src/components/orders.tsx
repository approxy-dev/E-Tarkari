'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { ORDER_POLL_INTERVAL_MS, shouldPoll, type StoreOrderSummary } from '../lib/orders';
import { secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { OrderStatusBadge, useOrderFormatters } from './orders-shared';
import { usePendingOrders } from './pending-orders';
import { AdminOrdersBoard } from './admin-orders-board';
import { ReturnsReview } from './returns-review';
import { useSession } from './session-provider';
import { SheetPill } from './sheet-ui';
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
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [view, setView] = useState<'board' | 'table'>('board');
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

  const filtered = orders ?? [];
  const boardGroups: Array<{ key: string; label: string; orders: StoreOrderSummary[] }> = [
    {
      key: 'placed',
      label: t('console.sheet.placed'),
      orders: filtered.filter((order) => order.status === 'pending'),
    },
    {
      key: 'preparing',
      label: t('console.sheet.preparing'),
      orders: filtered.filter((order) =>
        ['accepted', 'preparing', 'ready_for_pickup'].includes(order.status),
      ),
    },
    {
      key: 'onTheWay',
      label: t('console.sheet.onTheWay'),
      orders: filtered.filter((order) => ['rider_assigned', 'picked_up'].includes(order.status)),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          className="flex rounded-full border border-line bg-white p-1"
          role="group"
          aria-label={t('console.sheet.board')}
        >
          {(['board', 'table'] as const).map((candidate) => (
            <button
              key={candidate}
              type="button"
              aria-pressed={view === candidate}
              onClick={() => setView(candidate)}
              className={`min-h-9 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                view === candidate ? 'bg-brand-900 text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t(candidate === 'board' ? 'console.sheet.board' : 'console.sheet.table')}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => void load()} className={secondaryButtonClassName}>
          <span aria-hidden="true">↻</span> {t('console.sheet.refresh')}
        </button>
        <label className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-10 cursor-pointer gap-2 bg-white text-sm">
          <input
            type="checkbox"
            checked={soundEnabled}
            onChange={(event) => setSoundEnabled(event.target.checked)}
            className="h-4 w-4 accent-brand-700"
          />
          {t(soundEnabled ? 'console.orders.soundOn' : 'console.orders.soundOff')}
        </label>
        {updatedAt !== null ? (
          <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
            {t('console.orders.lastUpdated', { time: fmt.timestamp(updatedAt.toISOString()) })}
          </span>
        ) : null}
      </div>
      <ErrorState error={error} onRetry={() => void load()} />
      {orders === null ? (
        error === null ? (
          <LoadingState message={t('console.orders.loading')} />
        ) : null
      ) : orders.length === 0 ? (
        <EmptyState>{t('console.orders.empty')}</EmptyState>
      ) : view === 'table' ? (
        <div className="console-card overflow-x-auto">
          <table className="min-w-[720px]">
            <thead>
              <tr>
                <th scope="col">{t('console.orders.tableOrder')}</th>
                <th scope="col">{t('console.orders.tableCustomer')}</th>
                <th scope="col">{t('console.orders.tableItems')}</th>
                <th scope="col">{t('console.orders.tablePayment')}</th>
                <th scope="col">{t('console.orders.tableStatus')}</th>
                <th scope="col" className="text-right">
                  {t('console.orders.tableTotal')}
                </th>
                <th scope="col">{t('console.admin.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((order) => (
                <tr key={order.id}>
                  <td className="whitespace-nowrap font-bold">
                    {t('console.orders.orderNumber', { number: fmt.digits(order.orderNumber) })}
                    <span className="block text-xs font-medium text-ink-muted">
                      {t('console.orders.placedAt', { time: fmt.timestamp(order.placedAt) })}
                    </span>
                  </td>
                  <td className="max-w-48 truncate">{order.recipientName}</td>
                  <td className="whitespace-nowrap">
                    {order.itemCount === 1
                      ? t('console.orders.itemsCountOne')
                      : t('console.orders.itemsCount', { count: order.itemCount })}
                  </td>
                  <td>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink whitespace-nowrap">
                      {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                    </span>
                    <span className="block text-xs text-ink-muted">
                      {t(`console.orders.paymentStatus.${order.paymentStatus}`)}
                    </span>
                  </td>
                  <td>
                    <OrderStatusBadge status={order.status} />
                  </td>
                  <td className="whitespace-nowrap text-right font-bold text-accent-700">
                    {fmt.money(order.total)}
                  </td>
                  <td>
                    <Link
                      href={`/orders/${order.id}`}
                      aria-label={t('console.orders.openOrder', {
                        number: order.orderNumber,
                      })}
                      className="sheet-btn-secondary min-h-11 whitespace-nowrap"
                    >
                      {t('console.admin.common.details')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-3">
          {boardGroups.map((group) => (
            <section
              key={group.key}
              aria-label={group.label}
              className="md:min-h-[380px] rounded-[18px] border border-line bg-brand-cream p-3"
            >
              <h2 className="flex items-center gap-2 px-1.5 pb-3 pt-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                {group.label}
                <span className="rounded-full bg-[#e2e6de] px-2 py-0.5 text-[11px] font-bold text-ink">
                  {fmt.digits(String(group.orders.length))}
                </span>
              </h2>
              <ul className="space-y-2.5">
                {group.orders.map((order) => (
                  <li key={order.id}>
                    <Link
                      href={`/orders/${order.id}`}
                      aria-label={t('console.orders.openOrder', { number: order.orderNumber })}
                      className="block rounded-[18px] border border-line bg-white p-4 shadow-card transition hover:border-brand-600/50"
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-bold">#{fmt.digits(order.orderNumber)}</span>
                        <span className="whitespace-nowrap font-bold text-accent-700">
                          {fmt.moneySheet(order.total)}
                        </span>
                      </span>
                      <span className="mt-1 block truncate text-sm">{order.recipientName}</span>
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                          {order.itemCount === 1
                            ? t('console.orders.itemsCountOne')
                            : t('console.orders.itemsCount', { count: order.itemCount })}
                        </span>
                        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                          {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                        </span>
                      </span>
                      <span className="mt-3 flex items-center justify-between gap-2">
                        <SheetPill tone={order.status === 'pending' ? 'warn' : 'ok'}>
                          {t(`console.orders.status.${order.status}`)}
                        </SheetPill>
                        <span className="text-xs text-ink-muted">
                          {fmt.timestamp(order.placedAt)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function Orders() {
  const { locale, t } = useI18n();
  const { user } = useSession();
  const { store, panel } = useStoreSection('orders');
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab') === 'returns' ? 'returns' : 'queue';

  // Platform admin: the all-stores board (sheet Orders).
  if (user?.role === 'admin') return <AdminOrdersBoard />;
  if (panel !== null || store === null) return panel;

  const tabClass = (active: boolean) => `sheet-tab ${active ? 'sheet-tab-active' : ''}`;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="console-page-title">{t('console.orders.title')}</h1>
        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
          {pickLocalized(locale, store.nameEn, store.nameNe)}
        </span>
      </header>
      <nav aria-label={t('console.orders.title')} className="sheet-tabs">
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
