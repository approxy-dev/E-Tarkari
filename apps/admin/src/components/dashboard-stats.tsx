'use client';

import { StatCard } from '@etarkari/ui/web';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { AdminOpsSummary } from '../lib/ops-summary';
import { chartBarPercents, kathmanduDayOffset, type RiderAdminList } from '../lib/rider-admin';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { ErrorState, LoadingState } from './states';

/**
 * Dashboard headline (redesign Phase D, design a2): stat cards from
 * the ops summary + Rider Admin summary, a 7-day revenue bar chart
 * and orders-by-status from the overview report (one call per
 * Kathmandu day for the bars — the report has no daily series), and
 * the action-needed panel from the queues + pending COD deposits.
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
  const percents = chartBarPercents(data.week.map((day) => day.gmv));
  const weekTotal = data.week.reduce((sum, day) => sum + (Number(day.gmv) || 0), 0);
  const maxStatus = Math.max(...data.ordersByStatus.map((row) => row.count), 1);
  const weekday = (day: string) =>
    new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-NP', {
      timeZone: 'UTC',
      weekday: 'short',
    }).format(new Date(`${day}T00:00:00.000Z`));

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          tone="dark"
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

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="rounded-[18px] border border-line bg-surface p-5 shadow-card xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold">{t('console.dashboard.revenue7d')}</h2>
            <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-bold text-brand-900">
              {t('console.dashboard.revenue7dTotal', { amount: fmt.money(weekTotal.toFixed(2)) })}
            </span>
          </div>
          {weekTotal === 0 ? (
            <p className="mt-6 text-sm text-ink-muted">{t('console.dashboard.noChartData')}</p>
          ) : (
            <div
              className="mt-5 flex h-44 items-end gap-2 sm:gap-4"
              role="img"
              aria-label={t('console.dashboard.revenue7d')}
            >
              {data.week.map((day, index) => (
                <div key={day.day} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                  <span className="text-xs font-semibold text-ink-muted">{fmt.money(day.gmv)}</span>
                  <div
                    title={t('console.dashboard.chartBar', {
                      day: weekday(day.day),
                      amount: fmt.money(day.gmv),
                    })}
                    className={`w-full max-w-14 rounded-t-lg ${
                      index === data.week.length - 1
                        ? 'bg-accent-700'
                        : 'bg-gradient-to-t from-brand-600 to-brand-400'
                    }`}
                    style={{ height: `${Math.max(percents[index] ?? 0, 2)}%`, minHeight: 4 }}
                  />
                  <span className="text-xs font-medium text-ink-muted">{weekday(day.day)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-[18px] border border-line bg-surface p-5 shadow-card">
          <h2 className="text-base font-extrabold">{t('console.dashboard.ordersByStatus')}</h2>
          <ul className="mt-4 space-y-3">
            {data.ordersByStatus.map((row) => (
              <li key={row.status} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate font-medium">
                  {t(`console.orders.status.${row.status}`)}
                </span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-brand-50">
                  <span
                    className="block h-full rounded-full bg-gradient-to-r from-brand-600 to-brand-400"
                    style={{ width: `${Math.round((row.count / maxStatus) * 100)}%` }}
                  />
                </span>
                <span className="w-10 shrink-0 text-right font-bold">
                  {fmt.digits(String(row.count))}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-5 rounded-xl bg-accent-50 px-4 py-3">
            <p className="text-sm font-extrabold">{t('console.dashboard.actionNeeded')}</p>
            {data.queueWaiting === 0 && data.codPending === 0 ? (
              <p className="mt-1 text-sm text-ink-muted">{t('console.dashboard.allClearAction')}</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm text-ink-muted">
                {data.kycWaiting > 0 ? (
                  <li>
                    <Link
                      href="/rider-admin?tab=kyc"
                      className="inline-flex min-h-11 items-center font-semibold text-brand-800 underline-offset-2 hover:underline"
                    >
                      {t(
                        data.kycWaiting === 1
                          ? 'console.dashboard.actionKycOne'
                          : 'console.dashboard.actionKyc',
                        {
                          count: fmt.digits(String(data.kycWaiting)),
                        },
                      )}
                    </Link>
                  </li>
                ) : null}
                {data.codPending > 0 ? (
                  <li>
                    <Link
                      href="/rider-admin?tab=cod"
                      className="inline-flex min-h-11 items-center font-semibold text-brand-800 underline-offset-2 hover:underline"
                    >
                      {t(
                        data.codPending === 1
                          ? 'console.dashboard.actionCodOne'
                          : 'console.dashboard.actionCod',
                        {
                          count: fmt.digits(String(data.codPending)),
                        },
                      )}
                    </Link>
                  </li>
                ) : null}
                <li>
                  <Link
                    href="/queues"
                    className="inline-flex min-h-11 items-center font-semibold text-brand-800 underline-offset-2 hover:underline"
                  >
                    {t(
                      data.queueWaiting === 1
                        ? 'console.dashboard.actionQueuesOne'
                        : 'console.dashboard.actionQueues',
                      {
                        count: fmt.digits(String(data.queueWaiting)),
                      },
                    )}
                  </Link>
                </li>
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Store-owner queue stat cards (scoped to the selected store only). */
export function StoreQueueStats({ storeId }: { storeId: string }) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await getApiClient().operations.listStoreOrders({
        path: { id: storeId },
        query: { limit: 100 },
      });
      const next: Record<string, number> = {};
      for (const order of page.items) next[order.status] = (next[order.status] ?? 0) + 1;
      setCounts(next);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale, storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (counts === null) {
    return (
      <>
        <ErrorState error={error} onRetry={() => void load()} />
        {error === null ? <LoadingState message={t('console.orders.loading')} /> : null}
      </>
    );
  }

  const cards = [
    { key: 'newOrders', value: counts.pending ?? 0, tone: 'dark' as const },
    {
      key: 'packing',
      value: (counts.accepted ?? 0) + (counts.preparing ?? 0),
      tone: 'default' as const,
    },
    { key: 'readyPickup', value: counts.ready_for_pickup ?? 0, tone: 'default' as const },
    {
      key: 'outDelivery',
      value: (counts.rider_assigned ?? 0) + (counts.picked_up ?? 0),
      tone: 'default' as const,
    },
  ];
  return (
    <section aria-label={t('console.dashboard.storeQueueTitle')} className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <StatCard
            key={card.key}
            tone={card.tone}
            label={t(`console.dashboard.${card.key}`)}
            value={fmt.digits(String(card.value))}
          />
        ))}
      </div>
      <Link
        href="/orders"
        className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-brand-700"
      >
        {t('console.dashboard.openOrders')}
      </Link>
    </section>
  );
}
