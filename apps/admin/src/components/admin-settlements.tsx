'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  candidateSelectionTotals,
  defaultSettlementPeriod,
  normalizeAdminMoneyInput,
  optionalReferenceBody,
  settlementCreatePreview,
  settlementDecidable,
  validateSettlementCreate,
  validateSettlementPeriod,
  type AdminStore,
  type SettlementCandidate,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  SETTLEMENT_STATUSES,
  type Settlement,
  type SettlementDetail,
  type SettlementStatus,
} from '../lib/store-money';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, SettlementStatusBadge, useMoneyFormatters } from './money-shared';
import { SavedNote } from './store-section';

/**
 * Settlements creation + processing (T9.07 platform variant of
 * /settlements, on T6.09): pick a store and Kathmandu period, load
 * candidates (delivered, unsettled, oldest delivery first), tick
 * up to 200 orders, preview exact BigInt-paisa sums of the
 * server's per-order figures, optional refund-deduction override
 * and signed adjustment, then create with a client-minted
 * idempotency key (a retry replays instead of double-batching).
 * Overlap/already-settled refusals surface as the server sends
 * them. Pending/processing batches can be marked paid (optional
 * reference) or failed (required reason shown to the store, orders
 * released). Server header totals are authoritative.
 */

const PAGE_SIZE = 20;

type Decision = { kind: 'process' | 'fail'; settlement: Settlement } | null;

function CreateSettlementForm({
  stores,
  onCreated,
}: {
  stores: AdminStore[];
  onCreated: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const defaults = useMemo(() => defaultSettlementPeriod(), []);
  const [storeId, setStoreId] = useState('');
  const [periodStart, setPeriodStart] = useState(defaults.periodStart);
  const [periodEnd, setPeriodEnd] = useState(defaults.periodEnd);
  const [candidates, setCandidates] = useState<SettlementCandidate[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [refundOverride, setRefundOverride] = useState('');
  const [adjustment, setAdjustment] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [loading, setLoading] = useState(false);

  const totals = useMemo(
    () => candidateSelectionTotals(candidates ?? [], selected),
    [candidates, selected],
  );
  const preview = settlementCreatePreview(totals, refundOverride, adjustment);

  const loadCandidates = async () => {
    if (storeId === '') {
      setFieldError(t('console.admin.validation.storeRequired'));
      return;
    }
    const periodError = validateSettlementPeriod(periodStart, periodEnd);
    if (periodError !== null) {
      setFieldError(t(`console.admin.validation.${periodError}`));
      return;
    }
    setFieldError(null);
    setLoading(true);
    setLoadError(null);
    try {
      const api = getApiClient();
      const collected: SettlementCandidate[] = [];
      let cursor: string | undefined;
      // Walk the whole candidate set (bounded): selection and the
      // preview need every order, not just the first page.
      for (let page = 0; page < 10; page += 1) {
        const result = await api.operations.listAdminSettlementCandidates({
          query: {
            storeId,
            periodStart,
            periodEnd,
            limit: 100,
            ...(cursor === undefined ? {} : { cursor }),
          },
        });
        collected.push(...result.items);
        cursor = result.nextCursor ?? undefined;
        if (cursor === undefined) break;
      }
      setCandidates(collected);
      setSelected(new Set(collected.map((candidate) => candidate.orderId)));
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    } finally {
      setLoading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const error = validateSettlementCreate({
      periodStart,
      periodEnd,
      selectedCount: totals.orderCount,
      grossAmount: totals.grossAmount,
      storeNetAmount: totals.storeNetAmount,
      refundedAmount: totals.refundedAmount,
      refundOverride,
      adjustment,
      note,
    });
    if (error !== null) {
      setFieldError(t(`console.admin.validation.${error}`));
      return;
    }
    setFieldError(null);
    setConfirming(true);
  };

  const toggle = (orderId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  return (
    <section className="rounded-[18px] border border-line bg-surface shadow-card p-5">
      <h2 className="text-lg font-bold">{t('console.admin.settlements.createTitle')}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field id="settlement-store" label={t('console.admin.settlements.store')}>
          <select
            id="settlement-store"
            value={storeId}
            onChange={(event) => {
              setStoreId(event.target.value);
              setCandidates(null);
              setSelected(new Set());
            }}
            className={inputClassName}
          >
            <option value="">{t('console.admin.settlements.storePlaceholder')}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {pickLocalized(locale, store.nameEn, store.nameNe)} ·{' '}
                {t(`console.admin.stores.status.${store.status}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field id="settlement-period-start" label={t('console.admin.settlements.periodStart')}>
          <input
            id="settlement-period-start"
            type="date"
            value={periodStart}
            onChange={(event) => setPeriodStart(event.target.value)}
            className={inputClassName}
          />
        </Field>
        <Field id="settlement-period-end" label={t('console.admin.settlements.periodEnd')}>
          <input
            id="settlement-period-end"
            type="date"
            value={periodEnd}
            onChange={(event) => setPeriodEnd(event.target.value)}
            className={inputClassName}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={loading}
          className={secondaryButtonClassName}
          onClick={() => void loadCandidates()}
        >
          {t(loading ? 'console.admin.common.loading' : 'console.admin.settlements.loadCandidates')}
        </button>
        {fieldError !== null ? (
          <p role="alert" className="text-sm font-medium text-danger-700">
            {fieldError}
          </p>
        ) : null}
      </div>
      <div className="mt-3">
        <ErrorState error={loadError} onRetry={() => void loadCandidates()} />
      </div>

      {candidates !== null ? (
        <form className="mt-4 space-y-4" onSubmit={submit} noValidate>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold">{t('console.admin.settlements.candidatesTitle')}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span role="status" className="text-sm font-medium">
                {t('console.admin.settlements.selectedCount', {
                  count: fmt.digits(String(totals.orderCount)),
                })}
              </span>
              <button
                type="button"
                className={secondaryButtonClassName}
                onClick={() =>
                  setSelected(new Set(candidates.map((candidate) => candidate.orderId)))
                }
              >
                {t('console.admin.settlements.selectAll')}
              </button>
              <button
                type="button"
                className={secondaryButtonClassName}
                onClick={() => setSelected(new Set())}
              >
                {t('console.admin.settlements.clearSelection')}
              </button>
            </div>
          </div>
          {candidates.length === 0 ? (
            <p className="rounded-[14px] border border-dashed border-line px-4 py-6 text-center text-sm text-ink-muted">
              {t('console.admin.settlements.candidatesEmpty')}
            </p>
          ) : (
            <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {candidates.map((candidate) => (
                <li key={candidate.orderId}>
                  <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] border border-line bg-brand-cream px-4 py-3 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.has(candidate.orderId)}
                      onChange={() => toggle(candidate.orderId)}
                      className="h-5 w-5 shrink-0 accent-brand-700"
                    />
                    <span className="font-semibold">
                      {t('console.admin.settlements.candidateOrder', {
                        number: fmt.digits(candidate.orderNumber),
                      })}
                    </span>
                    <span className="text-ink-muted">{fmt.timestamp(candidate.deliveredAt)}</span>
                    <span>
                      {t('console.settlements.gross')} {fmt.money(candidate.grossAmount)}
                    </span>
                    <span>
                      {t('console.settlements.commission')} {fmt.money(candidate.commissionAmount)}
                    </span>
                    <span>
                      {t('console.admin.settlements.netAfterRefunds')}{' '}
                      {fmt.money(candidate.netAfterRefundsAmount)}
                    </span>
                    {candidate.pendingRefundAmount !== '0.00' ? (
                      <span className="font-medium text-accent-700">
                        {t('console.admin.settlements.pendingRefund')}{' '}
                        {fmt.money(candidate.pendingRefundAmount)}
                      </span>
                    ) : null}
                  </label>
                </li>
              ))}
            </ul>
          )}

          <div className="rounded-[14px] border border-line bg-brand-cream p-4">
            <h3 className="font-bold">{t('console.admin.settlements.summaryTitle')}</h3>
            <div className="mt-2">
              <DetailRows
                rows={[
                  {
                    label: t('console.settlements.gross'),
                    value: fmt.money(totals.grossAmount),
                  },
                  {
                    label: t('console.settlements.commission'),
                    value: fmt.money(totals.commissionAmount),
                  },
                  {
                    label: t('console.admin.settlements.storeNet'),
                    value: fmt.money(totals.storeNetAmount),
                  },
                  {
                    label: t('console.settlements.refunds'),
                    value: fmt.money(totals.refundedAmount),
                  },
                  {
                    label: t('console.admin.settlements.netAfterRefunds'),
                    value: fmt.money(totals.netAfterRefundsAmount),
                  },
                ]}
              />
            </div>
            {preview !== null ? (
              <p aria-live="polite" className="mt-3 text-sm">
                <span className="font-semibold">
                  {t('console.admin.settlements.finalNetPreview')}:{' '}
                </span>
                <span className="whitespace-nowrap font-bold text-accent-700">
                  {fmt.money(preview.finalNet)}
                </span>
              </p>
            ) : null}
            {totals.pendingRefundAmount !== '0.00' ? (
              <p role="alert" className="mt-2 break-words text-sm font-medium text-danger-700">
                {t('console.admin.settlements.pendingRefundWarning', {
                  amount: fmt.money(totals.pendingRefundAmount),
                })}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              id="settlement-refund-override"
              label={t('console.admin.settlements.refundOverride')}
              hint={t('console.admin.settlements.refundOverrideHelp')}
            >
              <input
                id="settlement-refund-override"
                inputMode="decimal"
                autoComplete="off"
                value={refundOverride}
                onChange={(event) => setRefundOverride(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field
              id="settlement-adjustment"
              label={t('console.admin.settlements.adjustment')}
              hint={t('console.admin.settlements.adjustmentHelp')}
            >
              <input
                id="settlement-adjustment"
                inputMode="decimal"
                autoComplete="off"
                value={adjustment}
                onChange={(event) => setAdjustment(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field id="settlement-note" label={t('console.admin.settlements.note')}>
              <input
                id="settlement-note"
                autoComplete="off"
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className={inputClassName}
              />
            </Field>
          </div>
          <button type="submit" className={secondaryButtonClassName}>
            {t('console.admin.settlements.create')}
          </button>
        </form>
      ) : null}

      {confirming ? (
        <DecisionConfirm
          title={t('console.admin.settlements.confirmCreateTitle')}
          help={t('console.admin.settlements.confirmCreateHelp', {
            count: fmt.digits(String(totals.orderCount)),
            net: fmt.money(preview?.finalNet ?? totals.netAfterRefundsAmount),
          })}
          confirmLabel={t('console.admin.settlements.create')}
          reason="none"
          onConfirm={async () => {
            const refund = normalizeAdminMoneyInput(refundOverride);
            const adjust = normalizeAdminMoneyInput(adjustment, true);
            await getApiClient().operations.adminCreateSettlement({
              body: {
                storeId,
                orderIds: [...selected],
                periodStart,
                periodEnd,
                ...(refundOverride.trim() === '' || refund === null
                  ? {}
                  : { refundAmount: refund }),
                ...(adjustment.trim() === '' || adjust === null ? {} : { adjustment: adjust }),
                ...(note.trim() === '' ? {} : { note: note.trim() }),
                idempotencyKey: crypto.randomUUID(),
              },
            });
            setConfirming(false);
            setCandidates(null);
            setSelected(new Set());
            setRefundOverride('');
            setAdjustment('');
            setNote('');
            await onCreated(t('console.admin.settlements.created'));
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </section>
  );
}

export function AdminSettlements() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [statusFilter, setStatusFilter] = useState<'' | SettlementStatus>('pending');
  const [settlements, setSettlements] = useState<Settlement[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [detail, setDetail] = useState<SettlementDetail | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [detailErrorFor, setDetailErrorFor] = useState<string | null>(null);
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminSettlements({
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
    setSettlements(null);
    setDecision(null);
    setDetail(null);
    void reload();
  }, [reload]);

  // Store picker for creation: walk the admin store list (bounded).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const api = getApiClient();
        const collected: AdminStore[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const result = await api.operations.listAdminStores({
            query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
          });
          collected.push(...result.items);
          cursor = result.nextCursor ?? undefined;
          if (cursor === undefined) break;
        }
        if (!cancelled) setStores(collected);
      } catch {
        // The picker degrades to empty; the batch list still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openDetail = useCallback(
    async (settlementId: string) => {
      setDetailError(null);
      setDetailErrorFor(null);
      try {
        setDetail(
          await getApiClient().operations.getAdminSettlement({
            path: { id: settlementId },
          }),
        );
      } catch (caught) {
        setDetailError(renderApiError(caught, locale));
        setDetailErrorFor(settlementId);
      }
    },
    [locale],
  );

  if (!allowed) return panel;

  const decide = async (values: { reason: string; reference: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    if (decision.kind === 'process') {
      await api.operations.adminProcessSettlement({
        path: { id: decision.settlement.id },
        body: optionalReferenceBody(values.reference),
      });
      setSavedMessage(t('console.admin.settlements.savedProcessed'));
    } else {
      await api.operations.adminFailSettlement({
        path: { id: decision.settlement.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.settlements.savedFailed'));
    }
    setDecision(null);
    setDetail(null);
    await reload();
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.money')}
        title={t('console.admin.settlements.title')}
        subtitle={t('console.admin.settlements.subtitle')}
      />
      <CreateSettlementForm
        stores={stores}
        onCreated={async (message) => {
          setSavedMessage(message);
          await reload();
        }}
      />
      <div className="flex flex-wrap items-center gap-4">
        <FilterSelect
          id="settlement-status-filter"
          label={t('console.settlements.statusFilter')}
          value={statusFilter}
          options={[
            { value: '', label: t('console.settlements.statusAll') },
            ...SETTLEMENT_STATUSES.map((status) => ({
              value: status,
              label: t(`console.settlements.status.${status}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as '' | SettlementStatus)}
        />
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {settlements === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {settlements !== null && settlements.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          {t('console.settlements.emptyFiltered')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(settlements ?? []).map((settlement) => {
          const isDetail = detail !== null && detail.id === settlement.id;
          return (
            <li
              key={settlement.id}
              className="rounded-[18px] border border-line bg-surface shadow-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words font-bold">
                    {pickLocalized(locale, settlement.store.nameEn, settlement.store.nameNe)}{' '}
                    <span className="whitespace-nowrap text-accent-700">
                      {fmt.money(settlement.netAmount)}
                    </span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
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
                      {t('console.admin.common.createdAt', {
                        time: fmt.timestamp(settlement.createdAt),
                      })}
                    </MetaChip>
                  </div>
                </div>
                <SettlementStatusBadge status={settlement.status} />
              </div>
              <div className="mt-3">
                <DetailRows
                  rows={[
                    {
                      label: t('console.settlements.gross'),
                      value: fmt.money(settlement.grossAmount),
                    },
                    {
                      label: t('console.settlements.commission'),
                      value: fmt.money(settlement.commissionAmount),
                    },
                    {
                      label: t('console.settlements.refunds'),
                      value: fmt.money(settlement.refundAmount),
                    },
                    {
                      label: t('console.settlements.adjustment'),
                      value: fmt.money(settlement.adjustment),
                    },
                    { label: t('console.settlements.net'), value: fmt.money(settlement.netAmount) },
                    ...(settlement.reference !== null
                      ? [
                          {
                            label: t('console.admin.common.reference'),
                            value: settlement.reference,
                          },
                        ]
                      : []),
                    ...(settlement.note !== null
                      ? [{ label: t('console.admin.payouts.note'), value: settlement.note }]
                      : []),
                    ...(settlement.failureReason !== null
                      ? [
                          {
                            label: t('console.admin.refunds.reasonLabel'),
                            value: settlement.failureReason,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <ActionButton
                  label={t(
                    isDetail ? 'console.admin.common.hideDetails' : 'console.admin.common.details',
                  )}
                  onClick={() => {
                    if (isDetail) setDetail(null);
                    else void openDetail(settlement.id);
                  }}
                />
                {settlementDecidable(settlement.status) ? (
                  <>
                    <ActionButton
                      label={t('console.admin.settlements.process')}
                      onClick={() => setDecision({ kind: 'process', settlement })}
                    />
                    <ActionButton
                      danger
                      label={t('console.admin.settlements.fail')}
                      onClick={() => setDecision({ kind: 'fail', settlement })}
                    />
                  </>
                ) : null}
              </div>
              {decision !== null && decision.settlement.id === settlement.id ? (
                <DecisionConfirm
                  title={t(
                    decision.kind === 'process'
                      ? 'console.admin.settlements.confirmProcessTitle'
                      : 'console.admin.settlements.confirmFailTitle',
                    { net: fmt.money(settlement.netAmount) },
                  )}
                  help={t(
                    decision.kind === 'process'
                      ? 'console.admin.settlements.confirmProcessHelp'
                      : 'console.admin.settlements.confirmFailHelp',
                  )}
                  confirmLabel={t(
                    decision.kind === 'process'
                      ? 'console.admin.settlements.process'
                      : 'console.admin.settlements.fail',
                  )}
                  danger={decision.kind === 'fail'}
                  reason={decision.kind === 'fail' ? 'required' : 'none'}
                  reference={decision.kind === 'process' ? 'optional' : undefined}
                  onConfirm={decide}
                  onCancel={() => setDecision(null)}
                />
              ) : null}
              {detailErrorFor === settlement.id && !isDetail ? (
                <div className="mt-4">
                  <ErrorState error={detailError} onRetry={() => void openDetail(settlement.id)} />
                </div>
              ) : null}
              {isDetail && detail !== null ? (
                <div className="mt-4 space-y-2 border-t border-line pt-4">
                  <h3 className="font-bold">{t('console.settlements.itemsTitle')}</h3>
                  <ErrorState error={detailError} onRetry={() => void openDetail(settlement.id)} />
                  {detail.items.length === 0 ? (
                    <p className="rounded-[14px] border border-dashed border-line px-4 py-6 text-center text-sm text-ink-muted">
                      {t('console.settlements.itemsEmpty')}
                    </p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {detail.items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] bg-brand-cream px-3 py-2"
                        >
                          <span className="font-semibold">
                            {t('console.settlements.itemOrder', {
                              number: fmt.digits(item.orderNumber),
                            })}
                          </span>
                          <span>
                            {t('console.settlements.gross')} {fmt.money(item.grossAmount)}
                          </span>
                          <span>
                            {t('console.settlements.commission')} {fmt.money(item.commissionAmount)}
                          </span>
                          <span>
                            {t('console.settlements.net')} {fmt.money(item.netAmount)}
                          </span>
                          {item.releasedAt !== null ? (
                            <span className="font-semibold text-brand-900">
                              {t('console.settlements.released')}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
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
