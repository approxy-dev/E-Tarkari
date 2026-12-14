'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  queueAge,
  queueCards,
  returnDecidable,
  worklistTotal,
  type AdminQueues,
  type QueueCard,
  type ReturnSummary,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import type { Translator } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Admin dashboard queues + the queues page (T9.07, on T7.04): one
 * snapshot of all ten back-office queues as cards with counts and
 * oldest waits, linking to each worklist. Failed deliveries,
 * stale-ready orders and support issues have no console worklist
 * yet (confirm-per-store / manual assign / T9.08 audit browser), so
 * their cards explain the rescue path instead of linking nowhere.
 * The returns queue's worklist lives here: the global admin list
 * (T7.04) with approve/reject through the store return routes'
 * admin override (T5.06) — the one decision surface.
 */

const PAGE_SIZE = 20;

function ageText(
  t: Translator,
  fmt: ReturnType<typeof useMoneyFormatters>,
  generatedAt: string,
  oldestAt: string | null,
): string | null {
  const age = queueAge(generatedAt, oldestAt);
  if (age === null) return null;
  const key =
    age.unit === 'minutes'
      ? 'console.admin.queues.ageMinutes'
      : age.unit === 'hours'
        ? 'console.admin.queues.ageHours'
        : 'console.admin.queues.ageDays';
  return t(key, { count: fmt.digits(String(age.value)) });
}

function QueueCardView({ card, generatedAt }: { card: QueueCard; generatedAt: string }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const age = ageText(t, fmt, generatedAt, card.oldestAt);
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-bold">{t(`console.admin.queues.queue.${card.key}.title`)}</h3>
        <StatusBadge tone={card.count > 0 ? 'warn' : 'ok'}>
          {card.count > 0
            ? t('console.admin.queues.waiting', { count: fmt.digits(String(card.count)) })
            : t('console.admin.queues.emptyQueue')}
        </StatusBadge>
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        {t(`console.admin.queues.queue.${card.key}.help`)}
      </p>
      {age !== null ? (
        <p className="mt-2 text-sm font-medium">
          {t('console.admin.queues.oldestWaiting', { age })}
        </p>
      ) : null}
      {card.staleCount !== null && card.staleCount > 0 ? (
        <p className="mt-1 text-sm font-semibold text-danger-700">
          {t('console.admin.queues.staleRefunds', {
            count: fmt.digits(String(card.staleCount)),
          })}
        </p>
      ) : null}
      {card.thresholdMinutes !== null ? (
        <p className="mt-1 text-sm text-ink-muted">
          {t('console.admin.queues.threshold', {
            count: fmt.digits(String(card.thresholdMinutes)),
          })}
        </p>
      ) : null}
      {card.href === null ? (
        <p className="mt-2 text-xs font-medium text-ink-muted">
          {t('console.admin.queues.noWorklist')}
        </p>
      ) : (
        <p className="mt-2 text-sm font-semibold text-brand-700">
          {t('console.admin.queues.openWorklist')}
        </p>
      )}
    </>
  );
  const className = 'block rounded-2xl border border-line bg-surface p-5 shadow-card';
  return card.href === null ? (
    <section className={className}>{body}</section>
  ) : (
    <Link href={card.href} className={`${className} transition hover:bg-brand-50`}>
      {body}
    </Link>
  );
}

export function AdminQueueCards({ heading }: { heading: 'dashboard' | 'page' }) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [snapshot, setSnapshot] = useState<AdminQueues | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      setSnapshot(await getApiClient().operations.getAdminQueues());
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
        <div>
          <h2 className="text-xl font-bold">
            {t(
              heading === 'dashboard'
                ? 'console.admin.queues.dashboardTitle'
                : 'console.admin.queues.title',
            )}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            {t(
              heading === 'dashboard'
                ? 'console.admin.queues.dashboardHelp'
                : 'console.admin.queues.subtitle',
            )}
          </p>
          {snapshot !== null ? (
            <p role="status" className="mt-1 text-sm font-medium">
              {worklistTotal(snapshot) > 0
                ? t('console.admin.queues.totalWaiting', {
                    count: fmt.digits(String(worklistTotal(snapshot))),
                  })
                : t('console.admin.queues.allClear')}
              {' · '}
              {t('console.admin.queues.generatedAt', {
                time: fmt.timestamp(snapshot.generatedAt),
              })}
            </p>
          ) : null}
        </div>
        <button type="button" className={secondaryButtonClassName} onClick={() => void reload()}>
          {t('console.admin.common.refresh')}
        </button>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      {snapshot === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {snapshot !== null ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {queueCards(snapshot).map((card) => (
            <QueueCardView key={card.key} card={card} generatedAt={snapshot.generatedAt} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

type ReturnDecision = { kind: 'approve' | 'reject'; item: ReturnSummary } | null;

function ReturnsWorklist() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [items, setItems] = useState<ReturnSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<ReturnDecision>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async (cursor?: string) => {
    const page = await getApiClient().operations.listAdminReturns({
      query: {
        status: 'requested',
        limit: PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      },
    });
    setNextCursor(page.nextCursor);
    setItems((current) =>
      cursor === undefined || current === null ? page.items : [...current, ...page.items],
    );
  }, []);

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      await load();
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [load, locale]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const path = { id: decision.item.storeId, returnId: decision.item.id };
    if (decision.kind === 'approve') {
      await getApiClient().operations.approveStoreReturn({
        path,
        body: values.reason === '' ? {} : { note: values.reason },
      });
      setSavedMessage(t('console.admin.queues.savedReturnApproved'));
    } else {
      await getApiClient().operations.rejectStoreReturn({
        path,
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.queues.savedReturnRejected'));
    }
    setDecision(null);
    await reload();
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">{t('console.admin.queues.returnsTitle')}</h2>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {t('console.admin.queues.returnsHelp')}
        </p>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {items === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {items !== null && items.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface p-5 text-sm text-ink-muted shadow-card">
          {t('console.admin.queues.returnsEmpty')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(items ?? []).map((item) => (
          <li key={item.id} className="rounded-2xl border border-line bg-surface p-5 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-bold">
                  {t('console.admin.queues.returnOrder', {
                    number: fmt.digits(item.orderNumber),
                  })}
                  {' · '}
                  {fmt.money(item.amount)}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {t('console.admin.queues.returnCustomer')}
                  {': '}
                  {item.customer.fullName}
                  {' · '}
                  {t(`console.admin.queues.returnReasonValue.${item.reason}`)}
                  {' · '}
                  {t(`console.admin.queues.resolutionValue.${item.resolution}`)}
                  {' · '}
                  {t('console.admin.queues.returnPhotos', {
                    count: fmt.digits(String(item.photoCount)),
                  })}
                </p>
                {item.description !== null ? (
                  <p className="mt-1 max-w-prose text-sm">{item.description}</p>
                ) : null}
                <p className="mt-1 text-xs text-ink-muted">
                  {t('console.admin.common.createdAt', { time: fmt.timestamp(item.createdAt) })}
                </p>
              </div>
              {returnDecidable(item.status) ? (
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.admin.queues.returnApprove')}
                    onClick={() => setDecision({ kind: 'approve', item })}
                  />
                  <ActionButton
                    danger
                    label={t('console.admin.queues.returnReject')}
                    onClick={() => setDecision({ kind: 'reject', item })}
                  />
                </div>
              ) : null}
            </div>
            {decision !== null && decision.item.id === item.id ? (
              <DecisionConfirm
                title={t(
                  decision.kind === 'approve'
                    ? 'console.admin.queues.confirmReturnApproveTitle'
                    : 'console.admin.queues.confirmReturnRejectTitle',
                )}
                help={t(
                  decision.kind === 'approve'
                    ? 'console.admin.queues.confirmReturnApproveHelp'
                    : 'console.admin.queues.confirmReturnRejectHelp',
                )}
                confirmLabel={t(
                  decision.kind === 'approve'
                    ? 'console.admin.queues.returnApprove'
                    : 'console.admin.queues.returnReject',
                )}
                danger={decision.kind === 'reject'}
                reason={decision.kind === 'approve' ? 'optional' : 'required'}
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
    </section>
  );
}

export function AdminQueuesPage() {
  const { t } = useI18n();
  const { allowed, panel } = useAdminSection();
  if (!allowed) return panel;
  return (
    <div className="space-y-8">
      <AdminPageHeader
        title={t('console.nav.queues')}
        subtitle={t('console.admin.queues.subtitle')}
      />
      <AdminQueueCards heading="page" />
      <ReturnsWorklist />
    </div>
  );
}
