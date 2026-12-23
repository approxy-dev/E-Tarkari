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

function QueueTable({ cards, generatedAt }: { cards: QueueCard[]; generatedAt: string }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (
    <div className="console-card overflow-x-auto">
      <table className="min-w-[560px]">
        <thead>
          <tr>
            <th scope="col">{t('console.nav.queues')}</th>
            <th scope="col">{t('console.admin.common.status')}</th>
            <th scope="col">{t('console.admin.queues.oldestWaiting', { age: '' }).trim()}</th>
            <th scope="col">{t('console.admin.common.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {cards.map((card) => {
            const age = ageText(t, fmt, generatedAt, card.oldestAt);
            return (
              <tr key={card.key}>
                <td className="max-w-72">
                  <span className="block font-bold">
                    {t(`console.admin.queues.queue.${card.key}.title`)}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">
                    {t(`console.admin.queues.queue.${card.key}.help`)}
                  </span>
                  {card.staleCount !== null && card.staleCount > 0 ? (
                    <span className="mt-1 block text-xs font-bold text-danger-700">
                      {t('console.admin.queues.staleRefunds', {
                        count: fmt.digits(String(card.staleCount)),
                      })}
                    </span>
                  ) : null}
                  {card.thresholdMinutes !== null ? (
                    <span className="mt-1 block text-xs text-ink-muted">
                      {t('console.admin.queues.threshold', {
                        count: fmt.digits(String(card.thresholdMinutes)),
                      })}
                    </span>
                  ) : null}
                </td>
                <td>
                  <StatusBadge tone={card.count > 0 ? 'warn' : 'ok'}>
                    {card.count > 0
                      ? t('console.admin.queues.waiting', {
                          count: fmt.digits(String(card.count)),
                        })
                      : t('console.admin.queues.emptyQueue')}
                  </StatusBadge>
                </td>
                <td className="whitespace-nowrap text-ink-muted">
                  {age !== null ? t('console.admin.queues.oldestWaiting', { age }) : '—'}
                </td>
                <td className="whitespace-nowrap">
                  {card.href === null ? (
                    <span className="text-xs font-medium text-ink-muted">
                      {t('console.admin.queues.noWorklist')}
                    </span>
                  ) : (
                    <Link
                      href={card.href}
                      aria-label={`${t(`console.admin.queues.queue.${card.key}.title`)} — ${t('console.admin.queues.openWorklist')}`}
                      className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-3 py-2 text-sm font-bold text-brand-800 transition hover:bg-brand-50"
                    >
                      {t('console.admin.queues.openWorklist')}
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function QueueHealthRail({ snapshot }: { snapshot: AdminQueues }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const cards = queueCards(snapshot);
  const max = Math.max(...cards.map((card) => card.count), 1);
  const total = worklistTotal(snapshot);
  return (
    <aside aria-label={t('console.admin.queues.dashboardTitle')} className="console-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="console-section-title">{t('console.admin.queues.dashboardTitle')}</h2>
        <StatusBadge tone={total > 0 ? 'warn' : 'ok'}>{fmt.digits(String(total))}</StatusBadge>
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        {total > 0
          ? t('console.admin.queues.totalWaiting', { count: fmt.digits(String(total)) })
          : t('console.admin.queues.allClear')}
      </p>
      <ul className="mt-4 space-y-3">
        {cards
          .filter((card) => card.count > 0)
          .map((card) => (
            <li key={card.key} className="text-sm">
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-semibold">
                  {t(`console.admin.queues.queue.${card.key}.title`)}
                </span>
                <span className="font-bold">{fmt.digits(String(card.count))}</span>
              </span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-brand-50">
                <span
                  className="block h-full rounded-full bg-accent-500"
                  style={{ width: `${Math.round((card.count / max) * 100)}%` }}
                />
              </span>
            </li>
          ))}
      </ul>
      <p className="mt-4 border-t border-line pt-3 text-xs text-ink-muted">
        {t('console.admin.queues.generatedAt', { time: fmt.timestamp(snapshot.generatedAt) })}
      </p>
    </aside>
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
          {heading === 'dashboard' ? (
            <>
              <h2 className="console-section-title text-lg">
                {t('console.admin.queues.dashboardTitle')}
              </h2>
              <p className="mt-1 max-w-prose text-sm text-ink-muted">
                {t('console.admin.queues.dashboardHelp')}
              </p>
            </>
          ) : null}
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
        heading === 'page' ? (
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
            <QueueTable cards={queueCards(snapshot)} generatedAt={snapshot.generatedAt} />
            <QueueHealthRail snapshot={snapshot} />
          </div>
        ) : (
          <QueueTable cards={queueCards(snapshot)} generatedAt={snapshot.generatedAt} />
        )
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
        <h2 className="console-section-title text-lg">{t('console.admin.queues.returnsTitle')}</h2>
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
        <p className="console-card p-5 text-sm text-ink-muted">
          {t('console.admin.queues.returnsEmpty')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(items ?? []).map((item) => (
          <li key={item.id} className="console-card p-5">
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
        eyebrow={t('console.navGroups.operations')}
        title={t('console.nav.queues')}
        subtitle={t('console.admin.queues.subtitle')}
      />
      <AdminQueueCards heading="page" />
      <ReturnsWorklist />
    </div>
  );
}
