'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  queueAge,
  queueCards,
  returnDecidable,
  worklistTotal,
  type AdminQueues,
  type ReturnSummary,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { ErrorState } from './states';
import { ActionButton, DecisionConfirm, LoadMoreButton, useAdminSection } from './admin-shared';
import type { Translator } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { SavedNote } from './store-section';
import { SheetHeader, SheetPill, type PillTone } from './sheet-ui';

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

type QueueTab = 'all' | 'stale' | 'kyc' | 'cod' | 'refunds';

const TAB_KEYS: Record<Exclude<QueueTab, 'all'>, string[]> = {
  stale: ['staleReadyOrders', 'failedDeliveries'],
  kyc: ['riderKyc'],
  cod: ['riderPayouts'],
  refunds: ['refunds', 'returns'],
};

function typePill(key: string): { labelKey: string; tone: PillTone } {
  if (key === 'staleReadyOrders' || key === 'failedDeliveries')
    return { labelKey: 'console.sheet.stale', tone: 'danger' };
  if (key === 'riderKyc') return { labelKey: 'console.sheet.tabKyc', tone: 'warn' };
  if (key === 'riderPayouts') return { labelKey: 'console.sheet.tabCod', tone: 'danger' };
  if (key === 'refunds' || key === 'returns')
    return { labelKey: 'console.sheet.tabRefunds', tone: 'warn' };
  return { labelKey: 'console.nav.queues', tone: 'muted' };
}

function QueueHealthRail({ snapshot }: { snapshot: AdminQueues }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const q = snapshot.queues;
  const rows = [
    {
      key: 'stale',
      title: t('console.sheet.tabStale'),
      count: q.staleReadyOrders.count + q.failedDeliveries.count,
      tone: 'bg-[#dc2626]',
      pill: 'danger' as PillTone,
    },
    {
      key: 'kyc',
      title: t('console.sheet.tabKyc'),
      count: q.riderKyc.count,
      tone: 'bg-brand-500',
      pill: 'warn' as PillTone,
    },
    {
      key: 'cod',
      title: t('console.sheet.tabCod'),
      count: q.riderPayouts.count,
      tone: 'bg-[#f59e0b]',
      pill: 'warn' as PillTone,
    },
    {
      key: 'refunds',
      title: t('console.sheet.tabRefunds'),
      count: q.refunds.count + q.returns.count,
      tone: 'bg-brand-700',
      pill: 'muted' as PillTone,
    },
  ];
  const max = Math.max(...rows.map((row) => row.count), 1);
  return (
    <aside
      aria-label={t('console.sheet.queueHealth')}
      className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden"
    >
      <h2 className="console-section-title px-5 pb-3 pt-5">{t('console.sheet.queueHealth')}</h2>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((row) => (
          <li key={row.key} className="px-5 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 break-words text-sm font-semibold">{row.title}</p>
              <SheetPill tone={row.pill}>{fmt.digits(String(row.count))}</SheetPill>
            </div>
            <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-[#e6e9e1]">
              <span
                className={`block h-full rounded-full ${row.tone}`}
                style={{ width: `${Math.round((row.count / max) * 100)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function RecentActivity() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<
    Array<{ id: string; action: string; createdAt: string; actor: { fullName: string } | null }>
  >([]);
  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.listAdminAudit({ query: { limit: 4 } })
      .then((page) => {
        if (!cancelled) setEntries(page.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  if (entries.length === 0) return null;
  return (
    <aside
      aria-label={t('console.sheet.recentActivity')}
      className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden"
    >
      <div className="flex items-baseline justify-between gap-3 px-5 pb-3 pt-5">
        <h2 className="console-section-title">{t('console.sheet.recentActivity')}</h2>
        <Link href="/audit" className="text-sm font-semibold text-brand-800 hover:underline">
          {t('console.sheet.auditLog')} →
        </Link>
      </div>
      <ul className="space-y-3 border-t border-line px-5 py-4">
        {entries.map((entry) => (
          <li key={entry.id} className="flex gap-3 text-sm">
            <span className="shrink-0 text-ink-muted">
              {new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Kathmandu',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }).format(new Date(entry.createdAt))}
            </span>
            <span className="min-w-0 break-words">
              {entry.actor ? `${entry.actor.fullName} · ` : ''}
              {entry.action.replaceAll('.', ' ').replaceAll('_', ' ')}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function AdminQueueCards({ heading }: { heading: 'dashboard' | 'page' }) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [snapshot, setSnapshot] = useState<AdminQueues | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [tab, setTab] = useState<QueueTab>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());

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

  const cards = snapshot === null ? [] : queueCards(snapshot).filter((card) => card.count > 0);
  const tabCount = (candidate: QueueTab) =>
    candidate === 'all'
      ? cards.reduce((sum, card) => sum + card.count, 0)
      : cards
          .filter((card) => TAB_KEYS[candidate].includes(card.key))
          .reduce((sum, card) => sum + card.count, 0);
  const visible = tab === 'all' ? cards : cards.filter((card) => TAB_KEYS[tab].includes(card.key));
  const total = snapshot === null ? 0 : worklistTotal(snapshot);

  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <section className="space-y-5">
      {heading === 'page' ? (
        <SheetHeader
          title={t('console.nav.queues')}
          subtitle={t('console.sheet.exceptionSubtitle', {
            count: fmt.digits(String(cards.reduce((sum, card) => sum + card.count, 0))),
            queues: fmt.digits(String(cards.length)),
          })}
          actions={
            <>
              <button type="button" className="sheet-btn-secondary" onClick={() => setTab('all')}>
                ⧩ {t('console.sheet.filter')}
              </button>
              <button type="button" className="sheet-btn-secondary" onClick={() => void reload()}>
                ↻ {t('console.sheet.refresh')}
              </button>
              <button type="button" disabled className="sheet-btn bg-[#e6e9e1] text-ink-muted">
                {t('console.sheet.assignBatch', { count: fmt.digits(String(selected.size)) })}
              </button>
            </>
          }
        />
      ) : null}
      <ErrorState error={loadError} onRetry={() => void reload()} />
      {snapshot === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {snapshot !== null ? (
        <>
          <div className="sheet-tabs" role="tablist" aria-label={t('console.nav.queues')}>
            {(
              [
                ['all', t('console.sheet.all')],
                ['stale', t('console.sheet.tabStale')],
                ['kyc', t('console.sheet.tabKyc')],
                ['cod', t('console.sheet.tabCod')],
                ['refunds', t('console.sheet.tabRefunds')],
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
                {label} ({fmt.digits(String(tabCount(key)))})
              </button>
            ))}
          </div>
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            <section className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pb-3 pt-5">
                <h2 className="console-section-title">{t('console.sheet.itemsIntervention')}</h2>
                <span className="text-sm text-ink-muted">{t('console.sheet.sortOldest')}⌄</span>
              </div>
              <div className="overflow-x-auto border-t border-line">
                <table className="min-w-[760px]">
                  <colgroup>
                    <col className="w-10" />
                    <col className="w-36" />
                    <col className="w-40" />
                    <col className="w-20" />
                    <col />
                    <col className="w-28" />
                    <col className="w-28" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="sr-only">{t('console.sheet.selectAll')}</span>
                      </th>
                      <th scope="col">{t('console.sheet.colType')}</th>
                      <th scope="col">{t('console.sheet.colRecord')}</th>
                      <th scope="col">{t('console.sheet.colAge')}</th>
                      <th scope="col">{t('console.sheet.colReason')}</th>
                      <th scope="col">{t('console.sheet.colOwner')}</th>
                      <th scope="col" className="text-right">
                        {t('console.sheet.colAction')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((card) => {
                      const pill = typePill(card.key);
                      const age = ageText(t, fmt, snapshot.generatedAt, card.oldestAt);
                      const title = t(`console.admin.queues.queue.${card.key}.title`);
                      return (
                        <tr key={card.key}>
                          <td>
                            <input
                              type="checkbox"
                              checked={selected.has(card.key)}
                              onChange={() => toggle(card.key)}
                              aria-label={t('console.sheet.selectRow', { name: title })}
                              className="h-4 w-4 rounded accent-brand-700"
                            />
                          </td>
                          <td>
                            <SheetPill tone={pill.tone}>{t(pill.labelKey)}</SheetPill>
                          </td>
                          <td className="font-medium">
                            {title} · {fmt.digits(String(card.count))}
                          </td>
                          <td className="whitespace-nowrap font-semibold text-danger-700">
                            {age ?? '—'}
                          </td>
                          <td className="max-w-64 break-words text-ink-muted">
                            {t(`console.admin.queues.queue.${card.key}.help`)}
                          </td>
                          <td className="text-ink-muted">
                            {card.href === null
                              ? t('console.sheet.unassignedOwner')
                              : t('console.sheet.opsDesk')}
                          </td>
                          <td className="text-right">
                            {card.href === null ? (
                              <span className="text-xs text-ink-muted">
                                {t('console.admin.queues.noWorklist')}
                              </span>
                            ) : (
                              <Link href={card.href} className="sheet-btn-secondary px-3.5">
                                {t('console.sheet.openWorklist')}
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {visible.length === 0 ? (
                  <p className="px-5 py-8 text-center text-sm text-ink-muted">
                    {t('console.admin.queues.allClear')}
                  </p>
                ) : null}
              </div>
            </section>
            <div className="space-y-5">
              <QueueHealthRail snapshot={snapshot} />
              <RecentActivity />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <MetaChip>
              {t('console.admin.queues.totalWaiting', { count: fmt.digits(String(total)) })}
            </MetaChip>
            <MetaChip>
              {t('console.admin.queues.generatedAt', {
                time: fmt.timestamp(snapshot.generatedAt),
              })}
            </MetaChip>
          </div>
        </>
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
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {items === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {items !== null && items.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          {t('console.admin.queues.returnsEmpty')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(items ?? []).map((item) => (
          <li
            key={item.id}
            className="rounded-[18px] border border-line bg-surface shadow-card p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words font-bold">
                  {t('console.admin.queues.returnOrder', {
                    number: fmt.digits(item.orderNumber),
                  })}{' '}
                  <span className="whitespace-nowrap text-accent-700">
                    {fmt.money(item.amount)}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <MetaChip>
                    {t('console.admin.queues.returnCustomer')}: {item.customer.fullName}
                  </MetaChip>
                  <MetaChip>{t(`console.admin.queues.returnReasonValue.${item.reason}`)}</MetaChip>
                  <MetaChip>
                    {t(`console.admin.queues.resolutionValue.${item.resolution}`)}
                  </MetaChip>
                  <MetaChip>
                    {t('console.admin.queues.returnPhotos', {
                      count: fmt.digits(String(item.photoCount)),
                    })}
                  </MetaChip>
                  <MetaChip>
                    {t('console.admin.common.createdAt', {
                      time: fmt.timestamp(item.createdAt),
                    })}
                  </MetaChip>
                </div>
                {item.description !== null ? (
                  <p className="mt-2 max-w-prose break-words text-sm">{item.description}</p>
                ) : null}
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
  const { allowed, panel } = useAdminSection();
  if (!allowed) return panel;
  return (
    <div className="space-y-8">
      <AdminQueueCards heading="page" />
      <ReturnsWorklist />
    </div>
  );
}
