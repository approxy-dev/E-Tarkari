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

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="console-section-title">{t('console.dashboard.ops.title')}</h2>
          {summary !== null ? (
            <p role="status" className="mt-2 flex flex-wrap gap-2">
              <span
                className={`console-chip ${
                  opsNeedsAttention(summary) ? 'bg-danger-50 text-danger-700' : ''
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    opsNeedsAttention(summary) ? 'bg-danger-600' : 'bg-brand-600'
                  }`}
                />
                {opsNeedsAttention(summary)
                  ? t('console.dashboard.ops.needsAttention')
                  : t('console.dashboard.ops.allClear')}
              </span>
              <span className="console-chip bg-white text-ink-muted">
                {t('console.dashboard.ops.generatedAt', {
                  time: fmt.timestamp(summary.generatedAt),
                })}
              </span>
            </p>
          ) : null}
        </div>
        <button type="button" className={secondaryButtonClassName} onClick={() => void reload()}>
          {t('console.admin.common.refresh')}
        </button>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      {summary === null && loadError === null ? (
        <p
          role="status"
          className="console-card flex items-center gap-2.5 px-5 py-4 text-sm font-medium text-ink-muted"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600 motion-reduce:animate-none"
          />
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {summary !== null ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {opsSignalCards(summary).map((card) => (
              <section
                key={card.key}
                className={`console-card p-5 ${card.count > 0 ? 'border-danger-600/30' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="min-w-0 text-[13px] font-semibold leading-5 text-ink-muted">
                    {t(`console.dashboard.ops.signal.${card.key}.title`)}
                  </h3>
                  <StatusBadge tone={card.tone}>{fmt.digits(String(card.count))}</StatusBadge>
                </div>
                <p
                  className={`mt-1 font-display text-[32px] font-bold leading-9 ${
                    card.count > 0 ? 'text-danger-700' : 'text-brand-800'
                  }`}
                >
                  {fmt.digits(String(card.count))}
                </p>
              </section>
            ))}
          </div>
          <section className="console-card p-5">
            <h3 className="console-section-title">{t('console.dashboard.ops.alertsTitle')}</h3>
            <ul className="mt-3 flex flex-wrap gap-2 text-sm">
              <li className="console-chip bg-brand-50">
                {summary.alerts.webhookConfigured
                  ? t('console.dashboard.ops.webhookRouted', {
                      count: fmt.digits(String(summary.alerts.cooldownMinutes)),
                    })
                  : t('console.dashboard.ops.webhookUnrouted')}
              </li>
              <li className="console-chip bg-brand-50">
                {summary.alerts.sentryEnabled
                  ? t('console.dashboard.ops.sentryOn')
                  : t('console.dashboard.ops.sentryOff')}
              </li>
              <li className="console-chip bg-brand-50">
                {t('console.dashboard.ops.readiness', {
                  database: t(`console.dashboard.ops.readinessState.${summary.readiness.database}`),
                  redis: t(`console.dashboard.ops.readinessState.${summary.readiness.redis}`),
                })}
              </li>
              {!summary.alerts.evaluatedInThisProcess ? (
                <li className="console-chip bg-brand-50">
                  {t('console.dashboard.ops.evaluatedElsewhere')}
                </li>
              ) : null}
              {summary.alerts.active.map((alert) => (
                <li key={alert.key} className="console-chip bg-danger-50 font-bold text-danger-700">
                  {t('console.dashboard.ops.activeAlert', { title: alert.title })}
                </li>
              ))}
              {failingJobs(summary).map((job) => (
                <li key={job.job} className="console-chip bg-danger-50 font-bold text-danger-700">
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
