'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  SETTLEMENT_STATUSES,
  settlementItemsNet,
  settlementReconciles,
  trimDecimal,
  type Settlement,
  type SettlementDetail as SettlementDetailData,
  type SettlementStatus,
} from '../lib/store-money';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { MetaChip, SettlementStatusBadge, useMoneyFormatters } from './money-shared';
import { AdminSettlements } from './admin-settlements';
import { useSession } from './session-provider';
import { StatusBadge, useStoreSection } from './store-section';

/**
 * Store settlements (T9.05): read-only payout batches, owner/manager
 * only — plain staff get the forbidden panel by URL and 403 from the
 * API. Figures are the server's DB-derived decimal strings, rendered
 * as sent; the reconcile line only cross-checks the identity in
 * exact paisa. The admin variant (creation/processing, T9.07)
 * renders for admins instead of the store list.
 */

const PAGE_SIZE = 20;

function MoneyBreakdown({ settlement }: { settlement: Settlement }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const rows: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: t('console.settlements.gross'), value: fmt.money(settlement.grossAmount) },
    {
      label: t('console.settlements.commission'),
      value: fmt.money(settlement.commissionAmount),
    },
    { label: t('console.settlements.refunds'), value: fmt.money(settlement.refundAmount) },
    { label: t('console.settlements.adjustment'), value: fmt.money(settlement.adjustment) },
    { label: t('console.settlements.net'), value: fmt.money(settlement.netAmount), strong: true },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-[14px] bg-brand-cream px-4 py-3 text-sm sm:grid-cols-5">
      {rows.map((row) => (
        <div key={row.label}>
          <dt className="text-xs text-ink-muted">{row.label}</dt>
          <dd
            className={
              row.strong
                ? 'whitespace-nowrap font-bold text-accent-700'
                : 'whitespace-nowrap font-medium'
            }
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SettlementMeta({ settlement }: { settlement: Settlement }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <MetaChip>
          {settlement.periodStart !== null && settlement.periodEnd !== null
            ? t('console.settlements.period', {
                from: fmt.day(settlement.periodStart),
                to: fmt.day(settlement.periodEnd),
              })
            : t('console.settlements.periodUnknown')}
        </MetaChip>
        <MetaChip>
          {settlement.ordersCount === 1
            ? t('console.settlements.ordersCountOne')
            : t('console.settlements.ordersCount', {
                count: fmt.digits(String(settlement.ordersCount)),
              })}
        </MetaChip>
        <MetaChip>
          {t('console.settlements.createdAt', { time: fmt.timestamp(settlement.createdAt) })}
        </MetaChip>
        {settlement.processedAt !== null ? (
          <MetaChip>
            {t('console.settlements.processedAt', {
              time: fmt.timestamp(settlement.processedAt),
            })}
          </MetaChip>
        ) : null}
        {settlement.reference !== null ? (
          <MetaChip>
            {t('console.settlements.reference', { reference: settlement.reference })}
          </MetaChip>
        ) : null}
      </div>
      {settlement.note !== null ? (
        <p className="break-words text-sm text-ink-muted">
          {t('console.settlements.note', { note: settlement.note })}
        </p>
      ) : null}
      {settlement.failureReason !== null ? (
        <p className="break-words text-sm text-danger-700">
          {t('console.settlements.failureReason', { reason: settlement.failureReason })}
        </p>
      ) : null}
    </div>
  );
}

function SettlementsList({
  storeId,
  storeName,
  commissionRate,
}: {
  storeId: string;
  storeName: string;
  commissionRate: string;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [settlements, setSettlements] = useState<Settlement[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | SettlementStatus>('');
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listStoreSettlements({
        path: { id: storeId },
        query: {
          limit: PAGE_SIZE,
          ...(statusFilter === '' ? {} : { status: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setSettlements((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [storeId, statusFilter],
  );

  useEffect(() => {
    setSettlements(null);
    setError(null);
    void load().catch((caught: unknown) => setError(renderApiError(caught, locale)));
  }, [load, locale]);

  return (
    <div className="space-y-5">
      <header>
        <p className="console-eyebrow">{t('console.navGroups.money')}</p>
        <h1 className="console-page-title mt-0.5">{t('console.settlements.title')}</h1>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <MetaChip>{storeName}</MetaChip>
          <MetaChip tone="ok">
            {t('console.settlements.commissionRate', {
              rate: fmt.digits(trimDecimal(commissionRate)),
            })}
          </MetaChip>
        </div>
      </header>

      <ErrorState
        error={error}
        onRetry={() =>
          void load().catch((caught: unknown) => setError(renderApiError(caught, locale)))
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <Field id="settlements-status-filter" label={t('console.settlements.statusFilter')}>
          <select
            id="settlements-status-filter"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as '' | SettlementStatus)}
            className={inputClassName}
          >
            <option value="">{t('console.settlements.statusAll')}</option>
            {SETTLEMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`console.settlements.status.${status}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {settlements === null ? (
        error === null ? (
          <LoadingState message={t('console.settlements.loading')} />
        ) : null
      ) : settlements.length === 0 ? (
        <EmptyState>
          {t(
            statusFilter === '' ? 'console.settlements.empty' : 'console.settlements.emptyFiltered',
          )}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {settlements.map((settlement) => (
            <li
              key={settlement.id}
              className="space-y-3 rounded-[18px] border border-line bg-surface p-4 shadow-card"
            >
              <div className="flex flex-wrap items-center gap-3">
                <SettlementStatusBadge status={settlement.status} />
                <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                  {fmt.money(settlement.netAmount)}
                </span>
              </div>
              <SettlementMeta settlement={settlement} />
              <MoneyBreakdown settlement={settlement} />
              <Link
                href={`/settlements/${settlement.id}`}
                className="inline-flex min-h-11 items-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-ink transition hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-600/50"
              >
                {t('console.settlements.viewDetail')}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor !== null && settlements !== null ? (
        <button
          type="button"
          className={secondaryButtonClassName}
          disabled={loadingMore}
          onClick={() => {
            setLoadingMore(true);
            void load(nextCursor)
              .catch((caught: unknown) => setError(renderApiError(caught, locale)))
              .finally(() => setLoadingMore(false));
          }}
        >
          {t('console.settlements.loadMore')}
        </button>
      ) : null}
    </div>
  );
}

function SettlementDetailView({
  storeId,
  settlementId,
}: {
  storeId: string;
  settlementId: string;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [detail, setDetail] = useState<SettlementDetailData | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const loadDetail = useCallback(async () => {
    setError(null);
    try {
      setDetail(
        await getApiClient().operations.getStoreSettlement({
          path: { id: storeId, settlementId },
        }),
      );
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [storeId, settlementId, locale]);

  useEffect(() => {
    setDetail(null);
    void loadDetail();
  }, [loadDetail]);

  return (
    <div className="space-y-5">
      <header>
        <Link
          href="/settlements"
          className="text-sm font-medium text-brand-800 underline-offset-2 hover:underline"
        >
          {t('console.settlements.backToList')}
        </Link>
        <h1 className="console-page-title mt-2">{t('console.settlements.detailTitle')}</h1>
      </header>
      <ErrorState error={error} onRetry={() => void loadDetail()} />
      {detail === null ? (
        error === null ? (
          <LoadingState message={t('console.settlements.loadingDetail')} />
        ) : null
      ) : (
        <>
          <section className="space-y-3 rounded-[18px] border border-line bg-surface p-4 shadow-card">
            <div className="flex flex-wrap items-center gap-3">
              <SettlementStatusBadge status={detail.status} />
              <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                {fmt.money(detail.netAmount)}
              </span>
            </div>
            <SettlementMeta settlement={detail} />
            <MoneyBreakdown settlement={detail} />
            {settlementReconciles(detail) ? (
              <p role="status" className="text-xs text-ink-muted">
                {t('console.settlements.reconciles')}
              </p>
            ) : null}
          </section>

          <section aria-label={t('console.settlements.itemsTitle')} className="space-y-3">
            <h2 className="text-base font-bold">{t('console.settlements.itemsTitle')}</h2>
            {detail.items.length === 0 ? (
              <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
                {t('console.settlements.itemsEmpty')}
              </p>
            ) : (
              <>
                <ul className="space-y-2">
                  {detail.items.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-[18px] border border-line bg-surface shadow-card p-4"
                    >
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-bold">
                          {t('console.settlements.itemOrder', {
                            number: fmt.digits(item.orderNumber),
                          })}
                        </span>
                        {item.releasedAt !== null ? (
                          <StatusBadge tone="warn">{t('console.settlements.released')}</StatusBadge>
                        ) : null}
                        <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                          {fmt.money(item.netAmount)}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.deliveredAt !== null ? (
                          <MetaChip>
                            {t('console.settlements.deliveredAt', {
                              time: fmt.timestamp(item.deliveredAt),
                            })}
                          </MetaChip>
                        ) : null}
                        <MetaChip>
                          {t('console.settlements.gross')} {fmt.money(item.grossAmount)}
                        </MetaChip>
                        <MetaChip>
                          {t('console.settlements.commission')} {fmt.money(item.commissionAmount)}
                        </MetaChip>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="text-sm font-medium">
                  {t('console.settlements.itemsNet', {
                    amount: fmt.money(settlementItemsNet(detail.items)),
                  })}
                </p>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function Settlements({ settlementId }: { settlementId?: string }) {
  const { locale } = useI18n();
  const { user } = useSession();
  const { store, panel } = useStoreSection('settlements');

  if (user?.role === 'admin') return <AdminSettlements />;
  if (panel !== null || store === null) return panel;

  if (settlementId !== undefined) {
    return <SettlementDetailView key={store.id} storeId={store.id} settlementId={settlementId} />;
  }
  return (
    <SettlementsList
      key={store.id}
      storeId={store.id}
      storeName={pickLocalized(locale, store.nameEn, store.nameNe)}
      commissionRate={store.commissionRate}
    />
  );
}
