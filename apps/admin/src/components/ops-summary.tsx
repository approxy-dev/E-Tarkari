'use client';

import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  failingJobs,
  opsNeedsAttention,
  opsSignalCards,
  type AdminOpsSummary,
} from '../lib/ops-summary';
import { secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { ErrorState } from './states';
import { StatusBadge } from './store-section';

/**
 * Admin ops dashboard section (T11.07): today (Kathmandu) orders /
 * payments / dispatch, the live alert signals, readiness and alert
 * routing state from `GET /admin/ops/summary`, above the work
 * queues on the dashboard. The signals are the same read the
 * alert-evaluation job judges, so a red card here is an alert a
 * human was (or, unrouted, should have been) sent.
 */
export function AdminOpsSummarySection() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [summary, setSummary] = useState<AdminOpsSummary | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      setSummary(await getApiClient().operations.getAdminOpsSummary());
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const todayStats =
    summary === null
      ? []
      : [
          {
            key: 'ordersPlaced',
            value: fmt.digits(String(summary.today.ordersPlaced)),
          },
          {
            key: 'ordersDelivered',
            value: fmt.digits(String(summary.today.ordersDelivered)),
          },
          { key: 'gmv', value: fmt.money(summary.today.gmv) },
          {
            key: 'paymentsPaid',
            value: `${fmt.digits(String(summary.today.paymentsPaid.count))} · ${fmt.money(summary.today.paymentsPaid.amount)}`,
          },
          {
            key: 'dispatch',
            value: t('console.dashboard.ops.dispatchValue', {
              offers: fmt.digits(String(summary.today.dispatch.offers)),
              accepted: fmt.digits(String(summary.today.dispatch.accepted)),
              online: fmt.digits(String(summary.today.dispatch.ridersOnline)),
            }),
          },
        ];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t('console.dashboard.ops.title')}</h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            {t('console.dashboard.ops.help')}
          </p>
          {summary !== null ? (
            <p role="status" className="mt-1 text-sm font-medium">
              {opsNeedsAttention(summary)
                ? t('console.dashboard.ops.needsAttention')
                : t('console.dashboard.ops.allClear')}
              {' · '}
              {t('console.dashboard.ops.generatedAt', {
                time: fmt.timestamp(summary.generatedAt),
              })}
            </p>
          ) : null}
        </div>
        <button type="button" className={secondaryButtonClassName} onClick={() => void reload()}>
          {t('console.admin.common.refresh')}
        </button>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      {summary === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {summary !== null ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {todayStats.map((stat) => (
              <section
                key={stat.key}
                className="rounded-2xl border border-line bg-surface p-5 shadow-card"
              >
                <h3 className="text-sm font-semibold text-ink-muted">
                  {t(`console.dashboard.ops.today.${stat.key}`)}
                </h3>
                <p className="mt-1 text-xl font-bold">{stat.value}</p>
              </section>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {opsSignalCards(summary).map((card) => (
              <section
                key={card.key}
                className="rounded-2xl border border-line bg-surface p-5 shadow-card"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-bold">
                    {t(`console.dashboard.ops.signal.${card.key}.title`)}
                  </h3>
                  <StatusBadge tone={card.tone}>{fmt.digits(String(card.count))}</StatusBadge>
                </div>
                <p className="mt-1 text-sm text-ink-muted">
                  {t(`console.dashboard.ops.signal.${card.key}.help`)}
                </p>
              </section>
            ))}
          </div>
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
            <h3 className="font-bold">{t('console.dashboard.ops.alertsTitle')}</h3>
            <ul className="mt-2 space-y-1 text-sm text-ink-muted">
              <li>
                {summary.alerts.webhookConfigured
                  ? t('console.dashboard.ops.webhookRouted', {
                      count: fmt.digits(String(summary.alerts.cooldownMinutes)),
                    })
                  : t('console.dashboard.ops.webhookUnrouted')}
              </li>
              <li>
                {summary.alerts.sentryEnabled
                  ? t('console.dashboard.ops.sentryOn')
                  : t('console.dashboard.ops.sentryOff')}
              </li>
              <li>
                {t('console.dashboard.ops.readiness', {
                  database: t(`console.dashboard.ops.readinessState.${summary.readiness.database}`),
                  redis: t(`console.dashboard.ops.readinessState.${summary.readiness.redis}`),
                })}
              </li>
              {!summary.alerts.evaluatedInThisProcess ? (
                <li>{t('console.dashboard.ops.evaluatedElsewhere')}</li>
              ) : null}
              {summary.alerts.active.map((alert) => (
                <li key={alert.key} className="font-semibold text-danger-700">
                  {t('console.dashboard.ops.activeAlert', { title: alert.title })}
                </li>
              ))}
              {failingJobs(summary).map((job) => (
                <li key={job.job} className="font-semibold text-danger-700">
                  {t('console.dashboard.ops.failingJob', {
                    job: job.job,
                    count: fmt.digits(String(job.consecutiveFailures)),
                  })}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </section>
  );
}
