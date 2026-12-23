'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { formatQuantity } from '@etarkari/shared/quantity';
import { StatCard } from '@etarkari/ui/web';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import type { InventoryItem } from '../lib/catalog';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { StoreMembershipRole } from '../lib/nav';
import type { AdminOpsSummary } from '../lib/ops-summary';
import type { StoreOrderSummary } from '../lib/orders';
import { chartBarPercents, kathmanduDayOffset, type RiderAdminList } from '../lib/rider-admin';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { OrderStatusBadge } from './orders-shared';
import { ErrorState, LoadingState } from './states';
import { StatusBadge } from './store-section';

/**
 * Dashboard headline (Boss sheet 2026-12-23): white stat cards with
 * real sub-counts (no invented deltas — there is no "vs yesterday"
 * copy or series to label honestly), a 7-day revenue bar chart
 * (today in dark green, earlier days pale), a needs-attention rail
 * from the queues + pending COD deposits, and orders-by-status as a
 * calm table with status pills. There is no admin live-orders list
 * endpoint, so no order rows are fabricated here; the store queue
 * is the live order surface.
 *
 * Store console home: orders to confirm (real accept action;
 * reject-with-reason stays on the order detail), inventory alerts
 * from the low-stock read, and a 7-day sales chart for
 * owner/manager (plain staff never see money, mirroring nav).
 * Every number is a real API value; nothing is estimated.
 */

interface DayRevenue {
  day: string;
  gmv: string;
}

interface AdminDashboardData {
  ops: AdminOpsSummary;
  riders: RiderAdminList['summary'];
  week: DayRevenue[];
  ordersByStatus: Array<{ status: string; count: number }>;
  queueWaiting: number;
  kycWaiting: number;
  codPending: number;
}

function weekdayLabel(locale: string, day: string): string {
  return new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(new Date(`${day}T00:00:00.000Z`));
}

/** Shared 7-day bar chart: pale bars, today dark green, value on top. */
function WeekChart({
  week,
  ariaLabel,
  barTitle,
}: {
  week: DayRevenue[];
  ariaLabel: string;
  barTitle: (day: string, amount: string) => string;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const percents = chartBarPercents(week.map((day) => day.gmv));
  const total = week.reduce((sum, day) => sum + (Number(day.gmv) || 0), 0);
  if (total === 0) {
    return <p className="mt-6 text-sm text-ink-muted">{t('console.dashboard.noChartData')}</p>;
  }
  return (
    <div className="relative mt-5">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-6 border-t border-dashed border-line"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 border-t border-dashed border-line"
      />
      <div
        className="relative flex h-44 items-end gap-2 sm:gap-4"
        role="img"
        aria-label={ariaLabel}
      >
        {week.map((day, index) => (
          <div
            key={day.day}
            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2"
          >
            <span className="max-w-full truncate text-[11px] font-semibold text-ink-muted">
              {fmt.money(day.gmv)}
            </span>
            <div
              title={barTitle(weekdayLabel(locale, day.day), fmt.money(day.gmv))}
              className={`w-full max-w-14 rounded-t-lg ${
                index === week.length - 1 ? 'bg-brand-900' : 'bg-brand-200'
              }`}
              style={{ height: `${Math.max(percents[index] ?? 0, 2)}%`, minHeight: 4 }}
            />
            <span className="text-xs font-medium text-ink-muted">
              {weekdayLabel(locale, day.day)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminDashboardStats() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const api = getApiClient();
      const days = Array.from({ length: 7 }, (_, index) => kathmanduDayOffset(index - 6));
      const [ops, riderList, queues, codDeposits, ...reports] = await Promise.all([
        api.operations.getAdminOpsSummary(),
        api.operations.listRiderAdminRiders({ query: { limit: 1 } }),
        api.operations.getAdminQueues(),
        api.operations.listCodDeposits({ query: { status: 'pending' } }),
        ...days.map((day) =>
          api.operations.getAdminOverviewReport({ query: { from: day, to: day } }),
        ),
        api.operations.getAdminOverviewReport({
          query: { from: days[0] ?? '', to: days[6] ?? '' },
        }),
      ]);
      const weekReport = reports[7];
      setData({
        ops,
        riders: riderList.summary,
        week: days.map((day, index) => ({ day, gmv: reports[index]?.gmv ?? '0.00' })),
        ordersByStatus: (weekReport?.ordersByStatus ?? []).filter((row) => row.count > 0),
        queueWaiting: Object.values(queues.queues).reduce((sum, queue) => sum + queue.count, 0),
        kycWaiting: queues.queues.riderKyc.count,
        codPending: codDeposits.items.length,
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
  const weekTotal = data.week.reduce((sum, day) => sum + (Number(day.gmv) || 0), 0);
  const maxStatus = Math.max(...data.ordersByStatus.map((row) => row.count), 1);
  const attention = [
    ...(data.kycWaiting > 0
      ? [
          {
            href: '/rider-admin?tab=kyc',
            count: data.kycWaiting,
            label: t(
              data.kycWaiting === 1
                ? 'console.dashboard.actionKycOne'
                : 'console.dashboard.actionKyc',
              { count: fmt.digits(String(data.kycWaiting)) },
            ),
          },
        ]
      : []),
    ...(data.codPending > 0
      ? [
          {
            href: '/rider-admin?tab=cod',
            count: data.codPending,
            label: t(
              data.codPending === 1
                ? 'console.dashboard.actionCodOne'
                : 'console.dashboard.actionCod',
              { count: fmt.digits(String(data.codPending)) },
            ),
          },
        ]
      : []),
    {
      href: '/queues',
      count: data.queueWaiting,
      label: t(
        data.queueWaiting === 1
          ? 'console.dashboard.actionQueuesOne'
          : 'console.dashboard.actionQueues',
        { count: fmt.digits(String(data.queueWaiting)) },
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('console.dashboard.ordersToday')}
          value={fmt.digits(String(ops.today.ordersPlaced))}
          deltaLabel={t('console.dashboard.deliveredToday', {
            count: fmt.digits(String(ops.today.ordersDelivered)),
          })}
        />
        <StatCard
          label={t('console.dashboard.revenueToday')}
          value={fmt.money(ops.today.gmv)}
          deltaLabel={t('console.dashboard.paymentsToday', {
            count: fmt.digits(String(ops.today.paymentsPaid.count)),
          })}
        />
        <StatCard
          label={t('console.dashboard.ridersOnline')}
          value={`${fmt.digits(String(riders.online))} / ${fmt.digits(String(riders.riders))}`}
          deltaLabel={t('console.dashboard.deliveringNow', {
            count: fmt.digits(String(riders.busy)),
          })}
        />
        <StatCard
          tone={riders.codOverdue > 0 ? 'warn' : 'default'}
          label={t('console.dashboard.codOutstanding')}
          value={fmt.money(riders.codHeldTotal)}
          deltaLabel={t('console.dashboard.codOverdueRiders', {
            count: fmt.digits(String(riders.codOverdue)),
          })}
        />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-3">
        <section className="console-card p-5 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="console-section-title">{t('console.dashboard.revenue7d')}</h2>
            <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-900 ring-1 ring-inset ring-brand-600/20">
              {t('console.dashboard.revenue7dTotal', { amount: fmt.money(weekTotal.toFixed(2)) })}
            </span>
          </div>
          <WeekChart
            week={data.week}
            ariaLabel={t('console.dashboard.revenue7d')}
            barTitle={(day, amount) => t('console.dashboard.chartBar', { day, amount })}
          />
        </section>

        <section
          aria-label={t('console.dashboard.actionNeeded')}
          className="console-card border-accent-600/30 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="console-section-title">{t('console.dashboard.actionNeeded')}</h2>
            <StatusBadge tone={data.queueWaiting + data.codPending > 0 ? 'warn' : 'ok'}>
              {fmt.digits(String(data.queueWaiting + data.codPending))}
            </StatusBadge>
          </div>
          {data.queueWaiting === 0 && data.codPending === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">{t('console.dashboard.allClearAction')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {attention.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm font-semibold text-ink transition hover:text-brand-800"
                  >
                    <span className="min-w-0">{item.label}</span>
                    <span className="shrink-0 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-bold text-accent-700 ring-1 ring-inset ring-accent-600/30">
                      {fmt.digits(String(item.count))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/queues"
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-700"
          >
            {t('console.dashboard.viewAllOrders')}
          </Link>
        </section>
      </div>

      <section className="console-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
          <h2 className="console-section-title">{t('console.dashboard.ordersByStatus')}</h2>
          <Link
            href="/queues"
            className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-brand-800 underline-offset-2 hover:underline"
          >
            {t('console.dashboard.viewAllOrders')}
          </Link>
        </div>
        {data.ordersByStatus.length === 0 ? (
          <p className="px-5 pb-5 pt-3 text-sm text-ink-muted">
            {t('console.dashboard.noChartData')}
          </p>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className="min-w-[420px]">
              <thead>
                <tr>
                  <th scope="col">{t('console.orders.tableStatus')}</th>
                  <th scope="col">{t('console.sales.orders')}</th>
                  <th scope="col" className="w-1/2">
                    {t('console.dashboard.ordersByStatus')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.ordersByStatus.map((row) => (
                  <tr key={row.status}>
                    <td>
                      <OrderStatusBadge status={row.status as StoreOrderSummary['status']} />
                    </td>
                    <td className="font-bold">{fmt.digits(String(row.count))}</td>
                    <td>
                      <span className="block h-2 overflow-hidden rounded-full bg-brand-50">
                        <span
                          className="block h-full rounded-full bg-brand-600"
                          style={{ width: `${Math.round((row.count / maxStatus) * 100)}%` }}
                        />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

interface StoreHomeData {
  orders: StoreOrderSummary[];
  alerts: InventoryItem[];
  week: DayRevenue[] | null;
  salesToday: string | null;
}

/**
 * Store console home (sheet: orders to confirm, inventory alerts,
 * weekly sales). Sales money only for owner/manager, mirroring the
 * nav rule that hides the sales report from plain staff.
 */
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
      const revenueByDay = new Map((sales?.daily ?? []).map((day) => [day.date, day.revenue]));
      setData({
        orders: ordersPage.items,
        alerts: inventoryPage.items.filter((item) => item.lowStock || !item.inStock),
        week:
          sales === null
            ? null
            : days.map((day) => ({ day, gmv: revenueByDay.get(day) ?? '0.00' })),
        salesToday: sales === null ? null : (revenueByDay.get(days[6] ?? '') ?? '0.00'),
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
  ).length;
  const pending = data.orders.filter((order) => order.status === 'pending');
  const packing = data.orders.filter((order) =>
    ['accepted', 'preparing'].includes(order.status),
  ).length;
  const out = data.orders.filter((order) =>
    ['rider_assigned', 'picked_up'].includes(order.status),
  ).length;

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
    <section aria-label={t('console.dashboard.storeQueueTitle')} className="space-y-4">
      <ErrorState error={error} onRetry={() => void load()} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('console.dashboard.ordersToday')}
          value={fmt.digits(String(ordersToday))}
          deltaLabel={t('console.orders.statsNewHelp')}
        />
        <StatCard
          tone={pending.length > 0 ? 'warn' : 'default'}
          label={t('console.dashboard.newOrders')}
          value={fmt.digits(String(pending.length))}
          deltaLabel={t('console.dashboard.packing')}
        />
        <StatCard
          tone={data.alerts.length > 0 ? 'warn' : 'default'}
          label={t('console.inventory.stock.lowStock')}
          value={fmt.digits(String(data.alerts.length))}
          deltaLabel={t('console.nav.inventory')}
        />
        {data.salesToday !== null ? (
          <StatCard
            label={t('console.dashboard.revenueToday')}
            value={fmt.money(data.salesToday)}
            deltaLabel={t('console.nav.sales')}
          />
        ) : (
          <StatCard
            label={t('console.dashboard.outDelivery')}
            value={fmt.digits(String(out))}
            deltaLabel={t('console.dashboard.readyPickup')}
          />
        )}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-3">
        <section className="console-card p-5 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="console-section-title">{t('console.orders.groups.pending')}</h2>
            <Link
              href="/orders"
              className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-brand-800 underline-offset-2 hover:underline"
            >
              {t('console.dashboard.openOrders')}
            </Link>
          </div>
          {pending.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">{t('console.orders.emptyGroup')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {pending.slice(0, 5).map((order) => (
                <li key={order.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">
                      {t('console.orders.orderNumber', {
                        number: fmt.digits(order.orderNumber),
                      })}
                      {' · '}
                      <span className={order.paymentMethod === 'cod' ? 'text-accent-700' : ''}>
                        {fmt.money(order.total)}
                      </span>
                    </span>
                    <span className="block truncate text-sm text-ink-muted">
                      {t('console.orders.recipient', { name: order.recipientName })}
                      {' · '}
                      {order.itemCount === 1
                        ? t('console.orders.itemsCountOne')
                        : t('console.orders.itemsCount', { count: order.itemCount })}
                      {' · '}
                      {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
                    </span>
                  </span>
                  <OrderStatusBadge status={order.status} />
                  <button
                    type="button"
                    disabled={busyOrderId === order.id}
                    onClick={() => void accept(order.id)}
                    className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-700 disabled:opacity-60"
                  >
                    {t(
                      busyOrderId === order.id
                        ? 'console.orders.actions.working'
                        : 'console.orders.actions.accept',
                    )}
                  </button>
                  <Link
                    href={`/orders/${order.id}`}
                    aria-label={t('console.orders.openOrder', { number: order.orderNumber })}
                    className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold transition hover:bg-brand-50"
                  >
                    {t('console.admin.common.details')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-ink-muted">
            {t('console.dashboard.packing')}
            {': '}
            {fmt.digits(String(packing))}
            {' · '}
            {t('console.dashboard.outDelivery')}
            {': '}
            {fmt.digits(String(out))}
          </p>
        </section>

        <section aria-label={t('console.nav.inventory')} className="console-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="console-section-title">{t('console.inventory.stock.title')}</h2>
            <Link
              href="/inventory"
              className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-brand-800 underline-offset-2 hover:underline"
            >
              {t('console.nav.inventory')}
            </Link>
          </div>
          {data.alerts.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">{t('console.inventory.stock.emptyLow')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {data.alerts.slice(0, 5).map((item) => (
                <li key={item.productId} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    {pickLocalized(locale, item.nameEn, item.nameNe)}
                  </span>
                  <span className="shrink-0 text-ink-muted">
                    {fmt.digits(formatQuantity(item.availableQty))} {t(`units.${item.baseUnit}`)}
                  </span>
                  <StatusBadge tone={item.inStock ? 'warn' : 'danger'}>
                    {t(
                      item.inStock
                        ? 'console.inventory.stock.lowStock'
                        : 'console.inventory.stock.outOfStock',
                    )}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {data.week !== null ? (
        <section className="console-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="console-section-title">{t('console.sales.dailyTitle')}</h2>
            <Link
              href="/sales"
              className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-brand-800 underline-offset-2 hover:underline"
            >
              {t('console.nav.sales')}
            </Link>
          </div>
          <WeekChart
            week={data.week}
            ariaLabel={t('console.sales.dailyTitle')}
            barTitle={(day, amount) => t('console.dashboard.chartBar', { day, amount })}
          />
        </section>
      ) : null}
    </section>
  );
}
