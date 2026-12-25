'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { formatQuantity } from '@etarkari/shared/quantity';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { activeOrders, boardColumn, isStale, type BoardOrder } from '../lib/admin-orders';
import { getApiClient } from '../lib/api';
import type { InventoryItem } from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { StoreMembershipRole } from '../lib/nav';
import type { AdminOpsSummary } from '../lib/ops-summary';
import type { StoreOrderSummary } from '../lib/orders';
import { chartBarPercents, kathmanduDayOffset, type RiderAdminList } from '../lib/rider-admin';
import { fetchAdminBoardOrders, statusPillTone } from './admin-orders-board';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SheetHeader, SheetPill, SheetStats } from './sheet-ui';
import { ErrorState, LoadingState } from './states';

/**
 * Dashboard headline, sheet-exact: joined stat strip, 7-day chart
 * (Volume/GMV) beside Needs attention, live-orders table with
 * status tabs. Every number is a real API value — deltas compare
 * today's overview report with yesterday's, live rows come from
 * each store's queue (admin-authorised), stale is the 30-minute
 * SLA. Store home mirrors the Store console sheet: stat strip,
 * orders-to-confirm table with real Confirm, inventory alerts,
 * weekly sales chart (money only for owner/manager).
 */

interface DayPoint {
  day: string;
  orders: number;
  gmv: string;
}

function dayLabel(locale: string, day: string, style: 'short' | 'axis'): string {
  return new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
    timeZone: 'UTC',
    ...(style === 'axis' ? { day: 'numeric', month: 'short' } : { weekday: 'short' }),
  }).format(new Date(`${day}T00:00:00.000Z`));
}

function WeekChart({
  week,
  mode,
  valueLabel,
  barTitle,
}: {
  week: DayPoint[];
  mode: 'volume' | 'gmv';
  valueLabel: (point: DayPoint) => string;
  barTitle: (point: DayPoint) => string;
}) {
  const { locale } = useI18n();
  const values = week.map((point) => (mode === 'volume' ? String(point.orders) : point.gmv));
  const percents = chartBarPercents(values);
  const max = Math.max(...values.map((value) => Number(value) || 0), 0);
  return (
    <div className="mt-4 flex gap-3">
      <div
        aria-hidden="true"
        className="flex h-52 w-10 shrink-0 flex-col justify-between pb-7 pt-1 text-right text-[11px] text-ink-muted"
      >
        {[1, 0.75, 0.5, 0.25, 0].map((fraction) => (
          <span key={fraction}>
            {mode === 'volume'
              ? Math.round(max * fraction)
              : fraction === 0
                ? 'Rs 0'
                : `${Math.round((max * fraction) / 1000)}k`}
          </span>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        {[0, 1, 2, 3, 4].map((line) => (
          <div
            key={line}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-line/80"
            style={{ top: `${(line / 4) * 82}%` }}
          />
        ))}
        <div
          className="relative flex h-52 items-end gap-2 sm:gap-4"
          role="img"
          aria-label={barTitle(week[week.length - 1] ?? week[0]!)}
        >
          {week.map((point, index) => (
            <div
              key={point.day}
              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
            >
              <span className="max-w-full truncate text-xs font-semibold text-ink">
                {valueLabel(point)}
              </span>
              <div
                title={barTitle(point)}
                className={`w-full max-w-16 rounded-t-[4px] ${
                  index === week.length - 1 ? 'bg-brand-900' : 'bg-[#c3d6c6]'
                }`}
                style={{ height: `${Math.max((percents[index] ?? 0) * 0.78, 1.5)}%`, minHeight: 3 }}
              />
              <span className="whitespace-nowrap text-xs text-ink-muted">
                {dayLabel(locale, point.day, 'axis')}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface AdminData {
  ops: AdminOpsSummary;
  riders: RiderAdminList['summary'];
  week: DayPoint[];
  yesterday: DayPoint;
  todayReport: { averageOrderValue: string };
  queues: { kyc: number; refunds: number; cod: number };
  board: BoardOrder[];
}

function pctDelta(today: number, yesterday: number): string | null {
  if (yesterday === 0) return null;
  const pct = Math.round(((today - yesterday) / yesterday) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}`;
}

export function AdminDashboardStats({ userName }: { userName: string }) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [mode, setMode] = useState<'volume' | 'gmv'>('volume');
  const [tab, setTab] = useState<'all' | 'placed' | 'preparing' | 'onTheWay' | 'stale'>('all');
  const [now] = useState(() => new Date());

  const load = useCallback(async () => {
    setError(null);
    try {
      const api = getApiClient();
      const days = Array.from({ length: 7 }, (_, index) => kathmanduDayOffset(index - 6));
      const [ops, riderList, queues, board, ...reports] = await Promise.all([
        api.operations.getAdminOpsSummary(),
        api.operations.listRiderAdminRiders({ query: { limit: 1 } }),
        api.operations.getAdminQueues(),
        fetchAdminBoardOrders(),
        ...days.map((day) =>
          api.operations.getAdminOverviewReport({ query: { from: day, to: day } }),
        ),
      ]);
      const week = days.map((day, index) => ({
        day,
        orders: reports[index]?.totalOrders ?? 0,
        gmv: reports[index]?.gmv ?? '0.00',
      }));
      setData({
        ops,
        riders: riderList.summary,
        week,
        yesterday: week[5] ?? { day: '', orders: 0, gmv: '0.00' },
        todayReport: { averageOrderValue: reports[6]?.averageOrderValue ?? '0.00' },
        queues: {
          kyc: queues.queues.riderKyc.count,
          refunds: queues.queues.refunds.count,
          cod: queues.queues.riderPayouts.count,
        },
        board,
      });
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  if (data === null) {
    return (
      <>
        <ErrorState error={error} onRetry={() => void load()} />
        {error === null ? <LoadingState message={t('console.admin.common.loading')} /> : null}
      </>
    );
  }

  const { ops, riders } = data;
  const active = activeOrders(data.board);
  const stale = active.filter((order) => isStale(order, now));
  const exceptionTotal = stale.length + data.queues.kyc + riders.codOverdue + data.queues.refunds;
  const ordersDelta = pctDelta(ops.today.ordersPlaced, data.yesterday.orders);
  const gmvDelta = pctDelta(Number(ops.today.gmv) || 0, Number(data.yesterday.gmv) || 0);
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kathmandu',
      hour: '2-digit',
      hour12: false,
    }).format(now),
  );
  const greeting = t(
    hour < 12
      ? 'console.sheet.goodMorning'
      : hour < 17
        ? 'console.sheet.goodAfternoon'
        : 'console.sheet.goodEvening',
    { name: userName.split(' ')[0] ?? userName },
  );
  const dateLine = `${new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(now)} · ${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now)} NPT`;

  const exportCsv = () => {
    const rows = [
      'day,orders,gmv_npr',
      ...data.week.map((point) => `${point.day},${point.orders},${point.gmv}`),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([rows], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'etarkari-dashboard-7d.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const attention = [
    {
      key: 'kyc',
      title: t('console.nav.kyc'),
      sub: t('console.sheet.kycPendingLine', { count: fmt.digits(String(data.queues.kyc)) }),
      action: t('console.sheet.review'),
      href: '/kyc',
      show: data.queues.kyc > 0,
    },
    {
      key: 'stale',
      title: t('console.sheet.staleOrders'),
      sub: stale.map((order) => `#${order.orderNumber}`).join(', '),
      action: t('console.sheet.open'),
      href: '/orders',
      show: stale.length > 0,
    },
    {
      key: 'cod',
      title: t('console.sheet.codVariance'),
      sub: t('console.dashboard.codOverdueRiders', {
        count: fmt.digits(String(riders.codOverdue)),
      }),
      action: t('console.sheet.resolve'),
      href: '/payouts',
      show: riders.codOverdue > 0,
    },
    {
      key: 'refunds',
      title: t('console.sheet.refundRequests'),
      sub: t('console.sheet.kycPendingLine', { count: fmt.digits(String(data.queues.refunds)) }),
      action: t('console.sheet.review'),
      href: '/refunds',
      show: data.queues.refunds > 0,
    },
  ].filter((row) => row.show);

  const tabCounts = {
    all: active.length,
    placed: active.filter((o) => boardColumn(o.status) === 'placed').length,
    preparing: active.filter((o) => boardColumn(o.status) === 'preparing').length,
    onTheWay: active.filter((o) => boardColumn(o.status) === 'onTheWay').length,
    stale: stale.length,
  };
  const liveRows = active.filter((order) =>
    tab === 'all'
      ? true
      : tab === 'stale'
        ? isStale(order, now)
        : boardColumn(order.status) === tab,
  );

  return (
    <div className="space-y-5">
      <SheetHeader
        title={t('console.dashboard.title')}
        subtitle={`${greeting} · ${dateLine} · ${t('console.sheet.codOnlyPilot')}`}
        actions={
          <>
            <button type="button" onClick={exportCsv} className="sheet-btn-secondary">
              {t('console.sheet.exportCsv')}
            </button>
            <Link href="/queues" className="sheet-btn-primary">
              {t('console.sheet.triageQueues')} →
            </Link>
          </>
        }
      />
      <SheetStats
        stats={[
          {
            label: t('console.sheet.ordersToday'),
            value: fmt.digits(String(ops.today.ordersPlaced)),
            delta:
              ordersDelta !== null
                ? t('console.sheet.vsYesterday', { pct: fmt.digits(ordersDelta) })
                : undefined,
            deltaTone: ordersDelta !== null && ordersDelta.startsWith('-') ? 'danger' : 'ok',
            sub: t('console.sheet.deliveredActive', {
              delivered: fmt.digits(String(ops.today.ordersDelivered)),
              active: fmt.digits(String(active.length)),
            }),
          },
          {
            label: t('console.sheet.gmvToday'),
            value: fmt.moneySheet(ops.today.gmv),
            delta:
              gmvDelta !== null
                ? t('console.sheet.vsYesterday', { pct: fmt.digits(gmvDelta) })
                : undefined,
            deltaTone: gmvDelta !== null && gmvDelta.startsWith('-') ? 'danger' : 'ok',
            sub: t('console.sheet.avgOrder', {
              amount: fmt.moneySheet(data.todayReport.averageOrderValue),
            }),
          },
          {
            label: t('console.sheet.activeRiders'),
            value: fmt.digits(String(riders.online)),
            delta: t('console.sheet.onTripIdle', {
              trip: fmt.digits(String(riders.busy)),
              idle: fmt.digits(String(Math.max(riders.online - riders.busy, 0))),
            }),
            deltaTone: 'warn',
            sub: t('console.sheet.offlineTotal', {
              offline: fmt.digits(String(Math.max(riders.riders - riders.online, 0))),
              total: fmt.digits(String(riders.riders)),
            }),
          },
          {
            label: t('console.sheet.exceptionQueue'),
            value: fmt.digits(String(exceptionTotal)),
            delta: t('console.sheet.exceptionBreakdown', {
              stale: fmt.digits(String(stale.length)),
              kyc: fmt.digits(String(data.queues.kyc)),
              cod: fmt.digits(String(riders.codOverdue)),
              ref: fmt.digits(String(data.queues.refunds)),
            }),
            deltaTone: exceptionTotal > 0 ? 'warn' : 'muted',
            sub: t('console.sheet.clickTriage'),
            href: '/queues',
          },
        ]}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <section className="console-card p-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="console-section-title">{t('console.sheet.orders7d')}</h2>
            <div
              className="flex rounded-lg bg-[#eceee8] p-1"
              role="group"
              aria-label={t('console.sheet.orders7d')}
            >
              {(['volume', 'gmv'] as const).map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  aria-pressed={mode === candidate}
                  onClick={() => setMode(candidate)}
                  className={`min-h-8 rounded-md px-3.5 py-1 text-sm font-semibold transition ${
                    mode === candidate
                      ? 'bg-white text-ink shadow-card'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {t(candidate === 'volume' ? 'console.sheet.volume' : 'console.sheet.gmv')}
                </button>
              ))}
            </div>
          </div>
          <WeekChart
            week={data.week}
            mode={mode}
            valueLabel={(point) =>
              mode === 'volume' ? fmt.digits(String(point.orders)) : fmt.moneySheet(point.gmv)
            }
            barTitle={(point) =>
              t('console.sheet.chartOrdersAmount', {
                day: dayLabel(locale, point.day, 'axis'),
                count: fmt.digits(String(point.orders)),
                amount: fmt.moneySheet(point.gmv),
              })
            }
          />
        </section>

        <section
          className="console-card overflow-hidden"
          aria-label={t('console.sheet.needsAttention')}
        >
          <div className="flex items-baseline justify-between gap-3 px-5 pb-3 pt-5">
            <h2 className="console-section-title">
              {t('console.sheet.needsAttention')}{' '}
              <span className="text-sm font-medium text-ink-muted">
                {t('console.sheet.openCount', { count: fmt.digits(String(exceptionTotal)) })}
              </span>
            </h2>
            <Link
              href="/queues"
              className="shrink-0 text-sm font-semibold text-brand-800 hover:underline"
            >
              {t('console.sheet.allQueues')} →
            </Link>
          </div>
          {attention.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-ink-muted">
              {t('console.dashboard.allClearAction')}
            </p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {attention.map((row) => (
                <li key={row.key} className="flex items-center gap-3 px-5 py-3.5">
                  <span
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-brand-900"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v5l3 2" />
                    </svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{row.title}</span>
                    <span className="block truncate text-sm text-ink-muted">{row.sub}</span>
                  </span>
                  <Link href={row.href} className="sheet-btn-secondary shrink-0 px-3.5">
                    {row.action}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="console-card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-5">
          <h2 className="console-section-title">
            {t('console.sheet.liveOrders')}{' '}
            <span className="text-sm font-medium text-ink-muted">
              {t('console.sheet.activeCount', { count: fmt.digits(String(active.length)) })}
            </span>
          </h2>
          <Link href="/orders" className="text-sm font-semibold text-brand-800 hover:underline">
            {t('console.sheet.openBoard')} →
          </Link>
        </div>
        <div
          className="sheet-tabs mt-3 px-5"
          role="tablist"
          aria-label={t('console.sheet.liveOrders')}
        >
          {(
            [
              ['all', t('console.sheet.all')],
              ['placed', t('console.sheet.placed')],
              ['preparing', t('console.sheet.preparing')],
              ['onTheWay', t('console.sheet.onTheWay')],
              ['stale', t('console.sheet.stale')],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`sheet-tab ${tab === key ? 'sheet-tab-active' : ''}`}
            >
              {label} ({fmt.digits(String(tabCounts[key]))})
            </button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-[860px]">
            <thead>
              <tr>
                <th scope="col">{t('console.sheet.colOrder')}</th>
                <th scope="col">{t('console.sheet.colCustomerZone')}</th>
                <th scope="col">{t('console.sheet.colStore')}</th>
                <th scope="col">{t('console.sheet.colRider')}</th>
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
              {liveRows.slice(0, 8).map((order) => {
                const orderStale = isStale(order, now);
                return (
                  <tr key={order.id}>
                    <td className="font-semibold">#{fmt.digits(order.orderNumber)}</td>
                    <td>{order.recipientName}</td>
                    <td>{pickLocalized(locale, order.storeNameEn, order.storeNameNe)}</td>
                    <td className="text-ink-muted">
                      {order.status === 'ready_for_pickup' ? t('console.sheet.unassigned') : '—'}
                    </td>
                    <td>
                      <SheetPill tone={statusPillTone(order.status, orderStale)}>
                        {orderStale
                          ? t('console.sheet.stale')
                          : t(`console.orders.status.${order.status}`)}
                      </SheetPill>
                    </td>
                    <td className="text-right font-semibold">
                      {fmt.moneySheet(order.total)}{' '}
                      <span className="text-xs font-medium text-ink-muted">
                        {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                      </span>
                    </td>
                    <td className="text-right">
                      <Link
                        href="/orders"
                        className="inline-flex min-h-10 items-center px-2 text-sm font-semibold text-brand-800 hover:underline"
                      >
                        {order.status === 'ready_for_pickup'
                          ? t('console.sheet.assign')
                          : t('console.sheet.details')}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {liveRows.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-muted">{t('console.sheet.noLiveOrders')}</p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

interface StoreHomeData {
  orders: StoreOrderSummary[];
  alerts: InventoryItem[];
  week: DayPoint[] | null;
  salesToday: string | null;
  pendingPickupTotal: string;
}

export function StoreQueueStats({
  storeId,
  membership,
}: {
  storeId: string;
  membership: StoreMembershipRole | null;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [data, setData] = useState<StoreHomeData | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const canSeeSales = membership === 'owner' || membership === 'manager';

  const load = useCallback(async () => {
    setError(null);
    try {
      const api = getApiClient();
      const days = Array.from({ length: 7 }, (_, index) => kathmanduDayOffset(index - 6));
      const [ordersPage, inventoryPage, sales] = await Promise.all([
        api.operations.listStoreOrders({ path: { id: storeId }, query: { limit: 100 } }),
        api.operations.listStoreInventory({
          path: { id: storeId },
          query: { limit: 100, lowStock: 'true' as const },
        }),
        canSeeSales
          ? api.operations.getStoreSalesReport({
              path: { id: storeId },
              query: { from: days[0] ?? '', to: days[6] ?? '' },
            })
          : Promise.resolve(null),
      ]);
      const byDay = new Map((sales?.daily ?? []).map((day) => [day.date, day]));
      setData({
        orders: ordersPage.items,
        alerts: inventoryPage.items.filter((item) => item.lowStock || !item.inStock),
        week:
          sales === null
            ? null
            : days.map((day) => ({
                day,
                orders: byDay.get(day)?.ordersPlaced ?? 0,
                gmv: byDay.get(day)?.revenue ?? '0.00',
              })),
        salesToday: sales === null ? null : (byDay.get(days[6] ?? '')?.revenue ?? '0.00'),
        pendingPickupTotal: ordersPage.items
          .filter((order) => order.status === 'ready_for_pickup')
          .reduce((sum, order) => sum + (Number(order.total) || 0), 0)
          .toFixed(2),
      });
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [canSeeSales, locale, storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (data === null) {
    return (
      <>
        <ErrorState error={error} onRetry={() => void load()} />
        {error === null ? <LoadingState message={t('console.orders.loading')} /> : null}
      </>
    );
  }

  const today = kathmanduDayOffset(0);
  const ordersToday = data.orders.filter(
    (order) => kathmanduDayOffset(0, new Date(order.placedAt)) === today,
  );
  const pending = data.orders.filter((order) => order.status === 'pending');
  const confirmedToday = ordersToday.filter((order) => order.status !== 'pending').length;
  const outOfStock = data.alerts.filter((item) => !item.inStock).length;
  const lowStock = data.alerts.length - outOfStock;
  const oldestPendingMin =
    pending.length === 0
      ? 0
      : Math.max(
          ...pending.map((order) =>
            Math.max(0, Math.floor((Date.now() - new Date(order.placedAt).getTime()) / 60_000)),
          ),
        );
  const avgOrder =
    ordersToday.length === 0
      ? '0.00'
      : (
          ordersToday.reduce((sum, order) => sum + (Number(order.total) || 0), 0) /
          ordersToday.length
        ).toFixed(2);

  const accept = async (orderId: string) => {
    setBusyOrderId(orderId);
    setError(null);
    try {
      await getApiClient().operations.acceptStoreOrder({ path: { id: storeId, orderId } });
      await load();
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <section aria-label={t('console.dashboard.storeQueueTitle')} className="space-y-5">
      <ErrorState error={error} onRetry={() => void load()} />
      <SheetStats
        stats={[
          {
            label: t('console.sheet.ordersToday'),
            value: fmt.digits(String(ordersToday.length)),
            sub: t('console.sheet.confirmedWaiting', {
              confirmed: fmt.digits(String(confirmedToday)),
              waiting: fmt.digits(String(pending.length)),
            }),
          },
          {
            label: t('console.sheet.toConfirm'),
            value: fmt.digits(String(pending.length)),
            delta:
              pending.length > 0
                ? t('console.sheet.oldestMin', { count: fmt.digits(String(oldestPendingMin)) })
                : undefined,
            deltaTone: 'warn',
            sub: t('console.sheet.confirmBeforeTimeout'),
          },
          {
            label: t('console.sheet.lowOutStock'),
            value: fmt.digits(String(data.alerts.length)),
            delta: t('console.sheet.outLow', {
              out: fmt.digits(String(outOfStock)),
              low: fmt.digits(String(lowStock)),
            }),
            deltaTone: data.alerts.length > 0 ? 'warn' : 'muted',
            sub: t('console.sheet.updateInventory'),
            href: '/inventory',
          },
          data.salesToday !== null
            ? {
                label: t('console.sheet.salesTodayCod'),
                value: fmt.moneySheet(data.salesToday),
                delta: t('console.sheet.pendingPickup', {
                  amount: fmt.moneySheet(data.pendingPickupTotal),
                }),
                sub: t('console.sheet.avgOrder', { amount: fmt.moneySheet(avgOrder) }),
              }
            : {
                label: t('console.dashboard.outDelivery'),
                value: fmt.digits(
                  String(
                    data.orders.filter((o) => ['rider_assigned', 'picked_up'].includes(o.status))
                      .length,
                  ),
                ),
                sub: t('console.dashboard.readyPickup'),
              },
        ]}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <section className="console-card overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pb-3 pt-5">
            <h2 className="console-section-title">
              {t('console.sheet.ordersToConfirm')}{' '}
              <span className="rounded-full bg-[#eef0ea] px-2.5 py-1 text-xs font-semibold text-ink-muted">
                {t('console.sheet.waitingCount', { count: fmt.digits(String(pending.length)) })}
              </span>
            </h2>
            <Link href="/orders" className="text-sm font-semibold text-brand-800 hover:underline">
              {t('console.sheet.openOrders')} →
            </Link>
          </div>
          <div className="overflow-x-auto border-t border-line">
            <table className="min-w-[560px]">
              <thead>
                <tr>
                  <th scope="col">{t('console.sheet.colOrder')}</th>
                  <th scope="col">{t('console.sheet.colItems')}</th>
                  <th scope="col">{t('console.sheet.colTotalRs')}</th>
                  <th scope="col" className="text-right">
                    {t('console.sheet.colAction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pending.slice(0, 6).map((order) => (
                  <tr key={order.id}>
                    <td>
                      <span className="block font-semibold">#{fmt.digits(order.orderNumber)}</span>
                      <span className="block text-xs text-ink-muted">
                        {t('console.sheet.minAgo', {
                          count: fmt.digits(
                            String(
                              Math.max(
                                0,
                                Math.floor(
                                  (Date.now() - new Date(order.placedAt).getTime()) / 60_000,
                                ),
                              ),
                            ),
                          ),
                        })}
                      </span>
                    </td>
                    <td className="text-ink-muted">
                      {order.recipientName} ·{' '}
                      {order.itemCount === 1
                        ? t('console.orders.itemsCountOne')
                        : t('console.orders.itemsCount', { count: order.itemCount })}
                    </td>
                    <td>
                      <span className="block font-semibold">{fmt.moneySheet(order.total)}</span>
                      <span className="block text-xs text-ink-muted">
                        {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => void accept(order.id)}
                          className="sheet-btn border border-brand-600 bg-white font-semibold text-brand-800 hover:bg-brand-50"
                        >
                          {t(
                            busyOrderId === order.id
                              ? 'console.orders.actions.working'
                              : 'console.sheet.confirm',
                          )}
                        </button>
                        <Link
                          href={`/orders/${order.id}`}
                          className="inline-flex min-h-10 items-center px-2 text-sm font-medium text-ink-muted hover:text-ink"
                        >
                          {t('console.sheet.cancel')}
                        </Link>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pending.length === 0 ? (
              <p className="px-5 py-6 text-sm text-ink-muted">
                {t('console.sheet.noPendingOrders')}
              </p>
            ) : null}
          </div>
        </section>

        <section
          className="console-card overflow-hidden"
          aria-label={t('console.sheet.inventoryAlerts')}
        >
          <div className="flex items-baseline justify-between gap-3 px-5 pb-3 pt-5">
            <h2 className="console-section-title">{t('console.sheet.inventoryAlerts')}</h2>
            <Link
              href="/inventory"
              className="text-sm font-semibold text-brand-800 hover:underline"
            >
              {t('console.sheet.inventory')} →
            </Link>
          </div>
          {data.alerts.length === 0 ? (
            <p className="border-t border-line px-5 py-5 text-sm text-ink-muted">
              {t('console.sheet.noAlerts')}
            </p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {data.alerts.slice(0, 6).map((item) => (
                <li key={item.productId} className="flex items-center gap-3 px-5 py-3.5">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {pickLocalized(locale, item.nameEn, item.nameNe)}
                  </span>
                  <SheetPill tone={item.inStock ? 'warn' : 'danger'}>
                    {item.inStock
                      ? t('console.sheet.leftQty', {
                          qty: fmt.digits(formatQuantity(item.availableQty)),
                          unit: t(`units.${item.baseUnit}`),
                        })
                      : t('console.sheet.outOfStock')}
                  </SheetPill>
                  <Link href="/inventory" className="sheet-btn-secondary shrink-0 px-3.5">
                    {t('console.sheet.restock')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {data.week !== null ? (
        <section className="console-card p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="console-section-title">{t('console.sheet.salesWeekCod')}</h2>
            <Link href="/sales" className="text-sm font-semibold text-brand-800 hover:underline">
              {t('console.sheet.salesReport')} →
            </Link>
          </div>
          <WeekChart
            week={data.week}
            mode="gmv"
            valueLabel={(point) => fmt.moneySheet(point.gmv)}
            barTitle={(point) =>
              t('console.sheet.chartOrdersAmount', {
                day: dayLabel(locale, point.day, 'short'),
                count: fmt.digits(String(point.orders)),
                amount: fmt.moneySheet(point.gmv),
              })
            }
          />
        </section>
      ) : null}
    </section>
  );
}
