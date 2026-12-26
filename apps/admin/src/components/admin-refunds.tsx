'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  REFUND_STATUSES,
  queueAge,
  refundDecidable,
  refundStale,
  type AdminRefund,
  type RefundStatus,
  maskPhone,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { EmptyState, ErrorState, LoadingState } from './states';
import {
  ActionButton,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Refunds processing (T9.07, on T5.05): the pending queue oldest
 * first with age and the >48h stale badge, process (no body — the
 * destination decides wallet/store-credit/provider) and fail with
 * a required reason the customer sees. A provider refund the
 * provider accepted without settling stays pending with its
 * provider reference; the saved note says exactly that.
 */

const PAGE_SIZE = 20;

type Decision = { kind: 'process' | 'fail'; refund: AdminRefund } | null;

export function AdminRefunds() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [statusFilter, setStatusFilter] = useState<'' | RefundStatus>('pending');
  const [refunds, setRefunds] = useState<AdminRefund[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminRefunds({
        query: {
          limit: PAGE_SIZE,
          ...(statusFilter === '' ? {} : { status: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setRefunds((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [statusFilter],
  );

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      await load();
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [load, locale]);

  useEffect(() => {
    setRefunds(null);
    setDecision(null);
    void reload();
  }, [reload]);

  if (!allowed) return panel;

  const ageText = (refund: AdminRefund): string => {
    const age = queueAge(
      new Date(new Date(refund.createdAt).getTime() + refund.ageSeconds * 1000).toISOString(),
      refund.createdAt,
    );
    if (age === null) return '';
    const key =
      age.unit === 'minutes'
        ? 'console.admin.queues.ageMinutes'
        : age.unit === 'hours'
          ? 'console.admin.queues.ageHours'
          : 'console.admin.queues.ageDays';
    return t(key, { count: fmt.digits(String(age.value)) });
  };

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    if (decision.kind === 'process') {
      const result = await api.operations.processAdminRefund({
        path: { id: decision.refund.id },
      });
      setSavedMessage(
        t(
          result.status === 'pending'
            ? 'console.admin.refunds.savedStillPending'
            : 'console.admin.refunds.savedProcessed',
        ),
      );
    } else {
      await api.operations.failAdminRefund({
        path: { id: decision.refund.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.refunds.savedFailed'));
    }
    setDecision(null);
    await reload();
  };

  return (
    <div className="space-y-5">
      <h1 className="console-page-title">{t('console.admin.refunds.title')}</h1>
      <div className="flex flex-wrap items-center gap-3 [&>*]:min-w-0">
        <FilterSelect
          id="refund-status-filter"
          label={t('console.admin.refunds.statusFilter')}
          value={statusFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...REFUND_STATUSES.map((status) => ({
              value: status,
              label: t(`console.admin.refunds.status.${status}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as '' | RefundStatus)}
        />
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {refunds === null && loadError === null ? (
        <LoadingState message={t('console.admin.common.loading')} />
      ) : null}
      {refunds !== null && refunds.length === 0 ? (
        <EmptyState>{t('console.admin.refunds.empty')}</EmptyState>
      ) : null}
      <ul className="space-y-3">
        {(refunds ?? []).map((refund) => (
          <li key={refund.id} className="console-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="whitespace-nowrap text-lg font-extrabold text-accent-700">
                    {fmt.money(refund.amount)}
                  </span>
                  <span className="font-bold">
                    {t('console.admin.refunds.order', {
                      number: fmt.digits(refund.orderNumber),
                    })}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t('console.admin.refunds.customer')}: {refund.customer.fullName}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {fmt.digits(maskPhone(refund.customer.phone))}
                  </span>
                  <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                    {t('console.admin.refunds.queuedAt', {
                      time: fmt.timestamp(refund.createdAt),
                    })}
                  </span>
                  {refund.status === 'pending' ? (
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.admin.refunds.age', { age: ageText(refund) })}
                    </span>
                  ) : null}
                  {refund.processedAt !== null ? (
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.admin.refunds.processedAt', {
                        time: fmt.timestamp(refund.processedAt),
                      })}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {refundStale(refund) ? (
                  <StatusBadge tone="danger">{t('console.admin.refunds.staleBadge')}</StatusBadge>
                ) : null}
                <StatusBadge
                  tone={
                    refund.status === 'processed'
                      ? 'ok'
                      : refund.status === 'failed'
                        ? 'danger'
                        : 'warn'
                  }
                >
                  {t(`console.admin.refunds.status.${refund.status}`)}
                </StatusBadge>
              </div>
            </div>
            <div className="mt-3">
              <DetailRows
                rows={[
                  {
                    label: t('console.admin.refunds.method'),
                    value: t(`console.admin.refunds.methodValue.${refund.method}`),
                  },
                  {
                    label: t('console.admin.refunds.destination'),
                    value: t(`console.admin.refunds.destinationValue.${refund.destination}`),
                  },
                  ...(refund.reason !== null
                    ? [{ label: t('console.admin.refunds.reasonLabel'), value: refund.reason }]
                    : []),
                  ...(refund.providerRef !== null
                    ? [
                        {
                          label: t('console.admin.refunds.providerRef'),
                          value: refund.providerRef,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            {refundDecidable(refund.status) ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <ActionButton
                  label={t('console.admin.refunds.process')}
                  onClick={() => setDecision({ kind: 'process', refund })}
                />
                <ActionButton
                  danger
                  label={t('console.admin.refunds.fail')}
                  onClick={() => setDecision({ kind: 'fail', refund })}
                />
              </div>
            ) : null}
            {decision !== null && decision.refund.id === refund.id ? (
              <DecisionConfirm
                title={t(
                  decision.kind === 'process'
                    ? 'console.admin.refunds.confirmProcessTitle'
                    : 'console.admin.refunds.confirmFailTitle',
                  { amount: fmt.money(refund.amount) },
                )}
                help={t(
                  decision.kind === 'process'
                    ? 'console.admin.refunds.confirmProcessHelp'
                    : 'console.admin.refunds.confirmFailHelp',
                )}
                confirmLabel={t(
                  decision.kind === 'process'
                    ? 'console.admin.refunds.process'
                    : 'console.admin.refunds.fail',
                )}
                danger={decision.kind === 'fail'}
                reason={decision.kind === 'fail' ? 'required' : 'none'}
                onConfirm={decide}
                onCancel={() => setDecision(null)}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <LoadMoreButton
        nextCursor={nextCursor}
        loading={loadingMore}
        onLoadMore={() => {
          if (nextCursor === null) return;
          setLoadingMore(true);
          void load(nextCursor)
            .catch((caught: unknown) => setLoadError(renderApiError(caught, locale)))
            .finally(() => setLoadingMore(false));
        }}
      />
    </div>
  );
}
