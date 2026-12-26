'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import {
  activeOrders,
  ageMinutes,
  boardColumn,
  isStale,
  mergeBoardOrders,
  type BoardColumn,
  type BoardOrder,
} from '../lib/admin-orders';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { StoreOrderDetail } from '../lib/orders';
import type { RiderAdmin360 } from '../lib/rider-admin';
import { ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SheetHeader, SheetPill } from './sheet-ui';

/**
 * Platform Orders board (sheet Orders): every store's queue merged
 * into Placed / Preparing / On the way, with the detail drawer
 * (customer, items, COD total, timeline, assign an online rider
 * through the real admin-assign endpoint). Admin reads each store's
 * queue — the API authorises admin per store; bounded to the first
 * 100 stores / 100 orders each, which is the pilot's whole estate.
 */

export async function fetchAdminBoardOrders(): Promise<BoardOrder[]> {
  const api = getApiClient();
  const stores = await api.operations.listAdminStores({ query: { limit: 100 } });
  const perStore = await Promise.all(
    stores.items.map(async (store) => {
      try {
        const page = await api.operations.listStoreOrders({
          path: { id: store.id },
          query: { limit: 100 },
        });
        return {
          storeId: store.id,
          storeNameEn: store.nameEn,
          storeNameNe: store.nameNe,
          orders: page.items,
        };
      } catch {
        return {
          storeId: store.id,
          storeNameEn: store.nameEn,
          storeNameNe: store.nameNe,
          orders: [],
        };
      }
    }),
  );
  return mergeBoardOrders(perStore);
}

const COLUMNS: BoardColumn[] = ['placed', 'preparing', 'onTheWay'];
const COLUMN_LABEL: Record<BoardColumn, string> = {
  placed: 'console.sheet.placed',
  preparing: 'console.sheet.preparing',
  onTheWay: 'console.sheet.onTheWay',
};

export function statusPillTone(status: BoardOrder['status'], stale: boolean) {
  if (stale) return 'danger' as const;
  if (status === 'pending') return 'warn' as const;
  if (status === 'rider_assigned' || status === 'picked_up') return 'warn' as const;
  if (status === 'delivered') return 'ok' as const;
  if (status === 'cancelled' || status === 'rejected') return 'muted' as const;
  return 'ok' as const;
}

export function AdminOrdersBoard() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [orders, setOrders] = useState<BoardOrder[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [view, setView] = useState<'board' | 'table'>('board');
  const [storeFilter, setStoreFilter] = useState('');
  const [staleOnly, setStaleOnly] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<BoardOrder | null>(null);
  const [now] = useState(() => new Date());

  const load = useCallback(async () => {
    setError(null);
    try {
      setOrders(await fetchAdminBoardOrders());
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = orders === null ? [] : activeOrders(orders);
  const staleCount = active.filter((order) => isStale(order, now)).length;
  const todayCount =
    orders?.filter(
      (order) =>
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(
          new Date(order.placedAt),
        ) === new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(now),
    ).length ?? 0;
  const stores = [...new Map(active.map((o) => [o.storeId, o])).values()];
  const visible = active.filter(
    (order) =>
      (storeFilter === '' || order.storeId === storeFilter) && (!staleOnly || isStale(order, now)),
  );

  return (
    <div className="space-y-5">
      <SheetHeader
        title={t('console.nav.orders')}
        subtitle={t('console.sheet.todayActive', {
          today: fmt.digits(String(todayCount)),
          active: fmt.digits(String(active.length)),
        })}
        actions={
          <>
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
            <button
              type="button"
              aria-pressed={staleOnly}
              onClick={() => setStaleOnly((value) => !value)}
              className={`sheet-btn ${
                staleOnly
                  ? 'border border-[#f0c36d] bg-[#fdeecd] text-[#8a5a00]'
                  : 'border border-line bg-white text-ink hover:bg-surface-muted'
              }`}
            >
              {t('console.sheet.stale')} ({fmt.digits(String(staleCount))})
            </button>
            <label className="sr-only" htmlFor="board-store-filter">
              {t('console.sheet.colStore')}
            </label>
            <select
              id="board-store-filter"
              value={storeFilter}
              onChange={(event) => setStoreFilter(event.target.value)}
              className="min-h-10 max-w-full rounded-full border border-line bg-white px-3 py-2 text-sm font-medium"
            >
              <option value="">{t('console.sheet.storeAll')}</option>
              {stores.map((store) => (
                <option key={store.storeId} value={store.storeId}>
                  {pickLocalized(locale, store.storeNameEn, store.storeNameNe)}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void load()} className="sheet-btn-secondary">
              <span aria-hidden="true">↻</span> {t('console.sheet.refresh')}
            </button>
          </>
        }
      />
      <ErrorState error={error} onRetry={() => void load()} />
      {orders === null ? (
        error === null ? (
          <LoadingState message={t('console.orders.loading')} />
        ) : null
      ) : view === 'table' ? (
        <div className="console-card overflow-x-auto">
          <table className="min-w-[760px]">
            <thead>
              <tr>
                <th scope="col">{t('console.sheet.colOrder')}</th>
                <th scope="col">{t('console.sheet.colCustomerZone')}</th>
                <th scope="col">{t('console.sheet.colStore')}</th>
                <th scope="col">{t('console.sheet.colStatus')}</th>
                <th scope="col" className="text-right">
                  {t('console.sheet.colAmount')}
                </th>
                <th scope="col" className="text-right">
                  {t('console.sheet.colAction')}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((order) => (
                <tr key={order.id}>
                  <td className="font-semibold">#{fmt.digits(order.orderNumber)}</td>
                  <td className="max-w-48 truncate">{order.recipientName}</td>
                  <td className="max-w-48 truncate">
                    {pickLocalized(locale, order.storeNameEn, order.storeNameNe)}
                  </td>
                  <td>
                    <SheetPill tone={statusPillTone(order.status, isStale(order, now))}>
                      {isStale(order, now)
                        ? t('console.sheet.stale')
                        : t(`console.orders.status.${order.status}`)}
                    </SheetPill>
                  </td>
                  <td className="whitespace-nowrap text-right font-bold text-accent-700">
                    {fmt.moneySheet(order.total)}{' '}
                    <span className="ml-1 text-xs font-semibold text-ink-muted">
                      {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                    </span>
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(order)}
                      className="min-h-10 px-2 text-sm font-semibold text-brand-800 hover:underline"
                    >
                      {t('console.sheet.details')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 ? (
            <p className="p-8 text-center text-sm text-ink-muted">
              {t('console.sheet.noLiveOrders')}
            </p>
          ) : null}
        </div>
      ) : (
        <div
          className={`grid items-start gap-4 ${selected ? 'xl:grid-cols-[minmax(0,1fr)_400px]' : ''}`}
        >
          <div className="grid items-start gap-4 md:grid-cols-3">
            {COLUMNS.map((column) => {
              const columnOrders = visible.filter((order) => boardColumn(order.status) === column);
              const shown = expanded[column] ? columnOrders : columnOrders.slice(0, 6);
              return (
                <section
                  key={column}
                  aria-label={t(COLUMN_LABEL[column])}
                  className="md:min-h-[420px] rounded-[18px] border border-line bg-brand-cream p-3"
                >
                  <h2 className="flex items-center gap-2 px-1.5 pb-3 pt-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                    {t(COLUMN_LABEL[column])}
                    <span className="rounded-full bg-[#e2e6de] px-2 py-0.5 text-[11px] font-bold text-ink">
                      {fmt.digits(String(columnOrders.length))}
                    </span>
                  </h2>
                  <ul className="space-y-2.5">
                    {shown.map((order) => {
                      const stale = isStale(order, now);
                      const age = ageMinutes(order.placedAt, now);
                      const isSelected = selected?.id === order.id;
                      return (
                        <li key={order.id}>
                          <button
                            type="button"
                            onClick={() => setSelected(order)}
                            aria-current={isSelected || undefined}
                            className={`block w-full rounded-[18px] border bg-white p-4 text-left shadow-card transition hover:border-brand-600/50 ${
                              isSelected ? 'border-brand-900 ring-1 ring-brand-900' : 'border-line'
                            }`}
                          >
                            <span className="flex items-baseline justify-between gap-3">
                              <span className="font-bold">#{fmt.digits(order.orderNumber)}</span>
                              <span className="whitespace-nowrap font-bold text-accent-700">
                                {fmt.moneySheet(order.total)}
                              </span>
                            </span>
                            <span className="mt-1 block truncate text-sm">
                              {pickLocalized(locale, order.storeNameEn, order.storeNameNe)}
                            </span>
                            <span className="mt-2 flex flex-wrap gap-1.5">
                              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink max-w-full truncate">
                                {order.recipientName}
                              </span>
                              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                                {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                              </span>
                            </span>
                            <span className="mt-3 flex items-center justify-between gap-2">
                              {stale ? (
                                <SheetPill tone="danger">
                                  {t('console.sheet.staleMin', { count: fmt.digits(String(age)) })}
                                </SheetPill>
                              ) : (
                                <SheetPill tone={column === 'preparing' ? 'ok' : 'warn'}>
                                  ◷ {t('console.sheet.minAgo', { count: fmt.digits(String(age)) })}
                                </SheetPill>
                              )}
                              <span
                                className={`text-sm font-semibold ${
                                  order.status === 'ready_for_pickup'
                                    ? 'text-danger-700'
                                    : 'text-brand-800'
                                }`}
                              >
                                {order.status === 'ready_for_pickup'
                                  ? t('console.sheet.noRider')
                                  : column === 'placed'
                                    ? `${t('console.sheet.assign')} →`
                                    : t(`console.orders.status.${order.status}`)}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {columnOrders.length > shown.length ? (
                    <button
                      type="button"
                      onClick={() => setExpanded((current) => ({ ...current, [column]: true }))}
                      className="mt-3 min-h-10 w-full text-center text-sm font-medium text-ink-muted hover:text-ink"
                    >
                      {t('console.sheet.showMore', {
                        count: fmt.digits(String(columnOrders.length - shown.length)),
                      })}{' '}
                      →
                    </button>
                  ) : null}
                </section>
              );
            })}
          </div>
          {selected ? (
            <OrderDrawer
              key={selected.id}
              order={selected}
              now={now}
              onClose={() => setSelected(null)}
              onAssigned={() => void load()}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

function OrderDrawer({
  order,
  now,
  onClose,
  onAssigned,
}: {
  order: BoardOrder;
  now: Date;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [detail, setDetail] = useState<StoreOrderDetail | null>(null);
  const [riders, setRiders] = useState<RiderAdmin360[]>([]);
  const [riderId, setRiderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const stale = isStale(order, now);
  const canAssign = order.status === 'ready_for_pickup';

  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.getStoreOrder({ path: { id: order.storeId, orderId: order.id } })
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((caught) => {
        if (!cancelled) setError(renderApiError(caught, locale));
      });
    if (canAssign) {
      void getApiClient()
        .operations.listRiderAdminRiders({ query: { limit: 100, riderStatus: 'online' } })
        .then((result) => {
          if (cancelled) return;
          const eligible = result.items.filter((rider) => rider.kycStatus === 'approved');
          setRiders(eligible);
          setRiderId(eligible[0]?.riderId ?? '');
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [canAssign, locale, order.id, order.storeId]);

  const assign = async () => {
    if (riderId === '') return;
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.adminAssignOrder({
        path: { id: order.id },
        body: { riderId },
      });
      setSaved(true);
      onAssigned();
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="console-card overflow-hidden" aria-label={`#${order.orderNumber}`}>
      <div className="flex items-center gap-3 border-b border-line px-5 py-4">
        <h2 className="text-xl font-bold tracking-[-0.01em]">#{fmt.digits(order.orderNumber)}</h2>
        <SheetPill tone={statusPillTone(order.status, stale)}>
          {stale ? t('console.sheet.stale') : t(`console.orders.status.${order.status}`)}
        </SheetPill>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('console.sheet.close')}
          className="ml-auto flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full text-lg text-ink-muted hover:bg-brand-cream"
        >
          ×
        </button>
      </div>
      <div className="space-y-5 px-5 py-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="break-words font-semibold">
              {detail?.customerName ?? order.recipientName}
            </p>
            {detail ? (
              <p className="mt-1 break-words text-sm text-ink-muted">
                {detail.delivery.addressText}
              </p>
            ) : null}
            <p className="mt-1 text-sm text-ink-muted">
              {pickLocalized(locale, order.storeNameEn, order.storeNameNe)}
            </p>
          </div>
          {detail ? (
            <a href={`tel:${detail.customerPhone}`} className="sheet-btn-secondary shrink-0">
              ☎ {t('console.sheet.call')}
            </a>
          ) : null}
        </div>
        <ErrorState error={error} />
        {saved ? (
          <p
            role="status"
            className="rounded-[18px] border border-brand-600/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"
          >
            {t('console.sheet.assigned')}
          </p>
        ) : null}
        {detail ? (
          <>
            <section>
              <h3 className="text-sm font-semibold">{t('console.sheet.items')}</h3>
              <ul className="mt-2 divide-y divide-line/70">
                {detail.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-baseline justify-between gap-3 py-2 text-sm"
                  >
                    <span>
                      {pickLocalized(locale, item.productNameEn, item.productNameNe)}{' '}
                      <span className="text-ink-muted">×{fmt.digits(item.quantity)}</span>
                    </span>
                    <span className="whitespace-nowrap font-semibold text-accent-700">
                      {fmt.moneySheet(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="flex items-baseline justify-between border-t border-line pt-3 font-bold">
                <span>
                  {t('console.sheet.totalCod')} (
                  {t(`console.orders.paymentMethod.${detail.paymentMethod}`)})
                </span>
                <span className="whitespace-nowrap text-accent-700">
                  {fmt.moneySheet(detail.total)}
                </span>
              </p>
            </section>
            <section>
              <h3 className="text-sm font-semibold">{t('console.sheet.timeline')}</h3>
              <ol className="mt-3 space-y-3">
                {detail.statusHistory.map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="flex items-baseline gap-3 text-sm">
                    <span className="w-12 shrink-0 text-ink-muted">
                      {new Intl.DateTimeFormat('en-GB', {
                        timeZone: 'Asia/Kathmandu',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      }).format(new Date(entry.at))}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 translate-y-[-1px] rounded-full ${
                        stale && index === detail.statusHistory.length - 1
                          ? 'bg-[#dc2626]'
                          : 'bg-brand-600'
                      }`}
                    />
                    <span>{t(`console.orders.status.${entry.toStatus}`)}</span>
                  </li>
                ))}
              </ol>
            </section>
          </>
        ) : error === null ? (
          <LoadingState message={t('console.orders.loading')} />
        ) : null}
        {canAssign && !saved ? (
          <section className="border-t border-line pt-4">
            <h3 className="text-sm font-semibold">{t('console.sheet.assignRider')}</h3>
            {riders.length === 0 ? (
              <p className="mt-2 rounded-[18px] border border-dashed border-line bg-brand-cream p-5 text-center text-sm text-ink-muted">
                {t('console.sheet.noOnlineRiders')}
              </p>
            ) : (
              <div
                className="mt-3 space-y-2"
                role="radiogroup"
                aria-label={t('console.sheet.assignRider')}
              >
                {riders.slice(0, 4).map((rider) => (
                  <label
                    key={rider.riderId}
                    className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-[18px] border px-3.5 py-2.5 text-sm ${
                      riderId === rider.riderId
                        ? 'border-brand-600 bg-brand-50/60'
                        : 'border-line bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="assign-rider"
                      value={rider.riderId}
                      checked={riderId === rider.riderId}
                      onChange={() => setRiderId(rider.riderId)}
                      className="h-4 w-4 accent-brand-700"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">{rider.fullName}</span>
                    <span className="shrink-0 whitespace-nowrap text-ink-muted">
                      {t('console.sheet.held', { amount: fmt.moneySheet(rider.codHeld) })}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={busy || riderId === ''}
                onClick={() => void assign()}
                className="sheet-btn-primary"
              >
                {t('console.sheet.assignDispatch')}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </aside>
  );
}
