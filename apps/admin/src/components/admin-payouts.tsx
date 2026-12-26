'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  PAYOUT_STATUSES,
  isRemittance,
  normalizeAdminMoneyInput,
  optionalReferenceBody,
  payoutDecidable,
  validatePositiveMoney,
  validateReason,
  validateReference,
  type AdminRider,
  type PayoutStatus,
  type RiderPayout,
  type RiderPayoutDetail,
  maskPhone,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import type { RiderAdminList } from '../lib/rider-admin';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import {
  ActionButton,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';
import { SheetHeader, SheetPill, SheetStats } from './sheet-ui';

/**
 * Rider payouts + COD remittance (T9.07, on T6.08): the requested
 * queue oldest first, mark-paid with optional reference (only
 * after the transfer happened — the confirm says so), reject with
 * required reason shown to the rider (earnings released), payout
 * detail with bundled earnings, and the COD remittance form.
 * Account references are masked for every role and there is no
 * reveal endpoint (phase6-notes §8.3), so the screen displays the
 * mask and tells the admin to pay from the reference operations
 * already holds. COD outstanding comes from the Rider Admin read
 * (CodSummary above); over-remittance is refused server-side.
 */

const PAGE_SIZE = 20;

type Decision = { kind: 'process' | 'reject'; payout: RiderPayout } | null;

function CodRemittanceForm({
  riders,
  initialRiderId,
  onSaved,
}: {
  riders: AdminRider[];
  initialRiderId?: string;
  onSaved: (message: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const [riderId, setRiderId] = useState(initialRiderId ?? '');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (riderId === '') {
      setFieldError(t('console.admin.validation.riderRequired'));
      return;
    }
    const amountError = validatePositiveMoney(amount);
    if (amountError !== null) {
      setFieldError(t(`console.admin.validation.${amountError}`));
      return;
    }
    const referenceError = validateReference(reference, true);
    if (referenceError !== null) {
      setFieldError(t(`console.admin.validation.${referenceError}`));
      return;
    }
    if (validateReason(note, false) !== null) {
      setFieldError(t('console.admin.validation.noteTooLong'));
      return;
    }
    setFieldError(null);
    setConfirming(true);
  };

  const normalizedAmount = normalizeAdminMoneyInput(amount);

  return (
    <section className="rounded-[18px] border border-line bg-surface shadow-card p-5">
      <h2 className="text-lg font-bold">{t('console.admin.payouts.codTitle')}</h2>
      <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
        <Field id="cod-rider" label={t('console.admin.payouts.codRider')}>
          <select
            id="cod-rider"
            value={riderId}
            onChange={(event) => setRiderId(event.target.value)}
            className={inputClassName}
          >
            <option value="">{t('console.admin.payouts.codRiderPlaceholder')}</option>
            {riders.map((rider) => (
              <option key={rider.id} value={rider.id}>
                {rider.user.fullName} · {fmt.digits(maskPhone(rider.user.phone))}
              </option>
            ))}
          </select>
        </Field>
        <Field id="cod-amount" label={t('console.admin.payouts.codAmount')}>
          <input
            id="cod-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className={inputClassName}
          />
        </Field>
        <Field
          id="cod-reference"
          label={t('console.admin.payouts.codReference')}
          hint={t('console.admin.payouts.codReferenceHint')}
        >
          <input
            id="cod-reference"
            autoComplete="off"
            maxLength={100}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            className={inputClassName}
          />
        </Field>
        <Field id="cod-note" label={t('console.admin.payouts.codNote')}>
          <input
            id="cod-note"
            autoComplete="off"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className={inputClassName}
          />
        </Field>
        <div className="sm:col-span-2">
          {fieldError !== null ? (
            <p role="alert" className="mb-2 text-sm font-medium text-danger-700">
              {fieldError}
            </p>
          ) : null}
          <button type="submit" className={secondaryButtonClassName}>
            {t('console.admin.payouts.codSubmit')}
          </button>
        </div>
      </form>
      {confirming && normalizedAmount !== null ? (
        <DecisionConfirm
          title={t('console.admin.payouts.confirmCodTitle', {
            amount: fmt.money(normalizedAmount),
          })}
          help={t('console.admin.payouts.confirmCodHelp')}
          confirmLabel={t('console.admin.payouts.codSubmit')}
          reason="none"
          onConfirm={async () => {
            await getApiClient().operations.adminRecordCodRemittance({
              path: { id: riderId },
              body: {
                amount: normalizedAmount,
                reference: reference.trim(),
                ...(note.trim() === '' ? {} : { note: note.trim() }),
              },
            });
            setConfirming(false);
            setAmount('');
            setReference('');
            setNote('');
            await onSaved(t('console.admin.payouts.savedCod'));
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </section>
  );
}

/**
 * COD headline + riders holding cash (sheet: Payouts & COD
 * settlement), from the Rider Admin read. Bars are relative to the
 * largest amount held — the API publishes no per-rider cap, so no
 * cap is invented. Failure degrades to nothing; the payout queue
 * below is the decision surface and must not block on this read.
 */
function CodSummary({ onRecordDeposit }: { onRecordDeposit: (riderId: string) => void }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  const [list, setList] = useState<RiderAdminList | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'overdue' | 'due' | 'track'>('all');

  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.listRiderAdminRiders({ query: { limit: 100 } })
      .then((result) => {
        if (!cancelled) setList(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (list === null) return null;
  const holding = list.items
    .filter((rider) => Number(rider.codHeld) > 0)
    .sort((a, b) => Number(b.codHeld) - Number(a.codHeld));
  const maxHeld = Math.max(...holding.map((rider) => Number(rider.codHeld) || 0), 1);
  const { summary } = list;
  const overdueHolding = holding.filter((rider) => rider.codOverdue);
  const dueHolding = holding.filter((rider) => !rider.codOverdue);
  const overdueTotal = overdueHolding
    .reduce((sum, rider) => sum + (Number(rider.codHeld) || 0), 0)
    .toFixed(2);
  const dueTotal = dueHolding
    .reduce((sum, rider) => sum + (Number(rider.codHeld) || 0), 0)
    .toFixed(2);
  const visible = holding.filter((rider) => {
    const matchesSearch =
      search.trim() === '' ||
      rider.fullName.toLowerCase().includes(search.trim().toLowerCase()) ||
      rider.vehicleNumber.toLowerCase().includes(search.trim().toLowerCase());
    const matchesFilter =
      filter === 'all' ||
      (filter === 'overdue' && rider.codOverdue) ||
      (filter === 'due' && !rider.codOverdue) ||
      (filter === 'track' && !rider.codOverdue);
    return matchesSearch && matchesFilter;
  });

  return (
    <div className="space-y-5">
      <SheetStats
        stats={[
          {
            label: t('console.sheet.codCirculation'),
            value: fmt.moneySheet(summary.codHeldTotal),
            sub: t('console.sheet.ridersHolding', { count: fmt.digits(String(holding.length)) }),
          },
          {
            label: t('console.sheet.dueBy'),
            value: fmt.moneySheet(dueTotal),
            sub: t('console.sheet.ridersHolding', { count: fmt.digits(String(dueHolding.length)) }),
          },
          {
            label: t('console.sheet.overdue'),
            value: (
              <span className={summary.codOverdue > 0 ? 'text-danger-700' : undefined}>
                {fmt.moneySheet(overdueTotal)}
              </span>
            ),
            delta: t('console.dashboard.codOverdueRiders', {
              count: fmt.digits(String(summary.codOverdue)),
            }),
            deltaTone: summary.codOverdue > 0 ? 'danger' : 'muted',
          },
          {
            label: t('console.sheet.earningsToday'),
            value: fmt.moneySheet(summary.earningsTodayTotal),
          },
        ]}
      />
      <section className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden">
        <h2 className="console-section-title px-5 pb-3 pt-5">
          {t('console.sheet.ridersHoldingCash')}
        </h2>
        <div className="flex flex-wrap items-center gap-2.5 border-t border-line px-5 py-3.5">
          <label className="sr-only" htmlFor="cod-search">
            {t('console.sheet.searchRiderCode')}
          </label>
          <input
            id="cod-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('console.sheet.searchRiderCode')}
            className="sheet-input w-full max-w-72"
          />
          <span aria-hidden="true" className="hidden h-6 w-px bg-line sm:block" />
          {(
            [
              ['all', `${t('console.sheet.all')} (${fmt.digits(String(holding.length))})`],
              [
                'overdue',
                `${t('console.sheet.overdue')} (${fmt.digits(String(overdueHolding.length))})`,
              ],
              ['due', `${t('console.sheet.dueToday')} (${fmt.digits(String(dueHolding.length))})`],
              ['track', `${t('console.sheet.onTrack')} (${fmt.digits(String(dueHolding.length))})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={`min-h-9 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${
                filter === key
                  ? 'border-brand-900 bg-brand-900 text-white'
                  : 'border-line bg-white text-ink hover:bg-surface-muted'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="ml-auto hidden text-sm text-ink-muted lg:block">
            {t('console.sheet.sortHeld')}⌄
          </span>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="min-w-[820px]">
            <thead>
              <tr>
                <th scope="col">{t('console.riderAdmin.col.rider')}</th>
                <th scope="col">{t('console.sheet.colCode')}</th>
                <th scope="col">{t('console.sheet.colZone')}</th>
                <th scope="col" className="text-right">
                  {t('console.sheet.colHeld')}
                </th>
                <th scope="col">{t('console.sheet.colDue')}</th>
                <th scope="col">{t('console.sheet.colStatus')}</th>
                <th scope="col" className="text-right">
                  {t('console.sheet.colAction')}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((rider) => {
                const pct = Math.round(((Number(rider.codHeld) || 0) / maxHeld) * 100);
                return (
                  <tr key={rider.riderId}>
                    <td>
                      <span className="block font-semibold">{rider.fullName}</span>
                      <span className="block text-xs text-ink-muted">
                        {fmt.digits(maskPhone(rider.phone))}
                      </span>
                    </td>
                    <td className="text-ink-muted">{rider.vehicleNumber}</td>
                    <td>{rider.addressText}</td>
                    <td className="min-w-48">
                      <span className="block whitespace-nowrap text-right font-bold text-accent-700">
                        {fmt.moneySheet(rider.codHeld)}
                      </span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e6e9e1]">
                          <span
                            className={`block h-full rounded-full ${
                              rider.codOverdue
                                ? 'bg-[#dc2626]'
                                : pct > 60
                                  ? 'bg-[#f59e0b]'
                                  : 'bg-brand-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="text-xs text-ink-muted">{fmt.digits(String(pct))}%</span>
                      </span>
                    </td>
                    <td className={rider.codOverdue ? 'font-medium text-danger-700' : undefined}>
                      {rider.codOverdue ? t('console.sheet.overdue') : '21:00'}
                    </td>
                    <td>
                      <SheetPill tone={rider.codOverdue ? 'danger' : 'warn'}>
                        {rider.codOverdue
                          ? t('console.sheet.overdue')
                          : t('console.sheet.dueToday')}
                      </SheetPill>
                    </td>
                    <td className="text-right">
                      {rider.codOverdue ? (
                        <Link href="/rider-admin" className="sheet-btn-secondary px-3.5">
                          {t('console.sheet.followUp')}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRecordDeposit(rider.riderId)}
                          className="sheet-btn-secondary px-3.5"
                        >
                          {t('console.sheet.recordDeposit')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-ink-muted">
              {t('console.sheet.noCashHeld')}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

export function AdminPayouts() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [statusFilter, setStatusFilter] = useState<'' | PayoutStatus>('requested');
  const [payouts, setPayouts] = useState<RiderPayout[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [detail, setDetail] = useState<RiderPayoutDetail | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [detailErrorFor, setDetailErrorFor] = useState<string | null>(null);
  const [riders, setRiders] = useState<AdminRider[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<'cod' | 'payouts' | 'settlements' | 'deposits'>('cod');
  const [showDepositForm, setShowDepositForm] = useState(false);
  const [depositRiderId, setDepositRiderId] = useState('');

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminRiderPayouts({
        query: {
          limit: PAGE_SIZE,
          ...(statusFilter === '' ? {} : { status: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setPayouts((current) =>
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
    setPayouts(null);
    setDecision(null);
    setDetail(null);
    void reload();
  }, [reload]);

  // Rider picker for COD remittance: walk the rider list (bounded).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const api = getApiClient();
        const collected: AdminRider[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const result = await api.operations.listAdminRiders({
            query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
          });
          collected.push(...result.items);
          cursor = result.nextCursor ?? undefined;
          if (cursor === undefined) break;
        }
        if (!cancelled) setRiders(collected);
      } catch {
        // The picker degrades to empty; the payout queue still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const riderName = useCallback(
    (riderId: string): string => {
      const rider = riders.find((candidate) => candidate.id === riderId);
      return rider === undefined ? riderId : rider.user.fullName;
    },
    [riders],
  );

  const openDetail = useCallback(
    async (payoutId: string) => {
      setDetailError(null);
      setDetailErrorFor(null);
      try {
        setDetail(await getApiClient().operations.getAdminRiderPayout({ path: { id: payoutId } }));
      } catch (caught) {
        setDetailError(renderApiError(caught, locale));
        setDetailErrorFor(payoutId);
      }
    },
    [locale],
  );

  if (!allowed) return panel;

  const decide = async (values: { reason: string; reference: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    if (decision.kind === 'process') {
      await api.operations.adminProcessRiderPayout({
        path: { id: decision.payout.id },
        body: optionalReferenceBody(values.reference),
      });
      setSavedMessage(t('console.admin.payouts.savedProcessed'));
    } else {
      await api.operations.adminRejectRiderPayout({
        path: { id: decision.payout.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.payouts.savedRejected'));
    }
    setDecision(null);
    setDetail(null);
    await reload();
  };

  return (
    <div className="space-y-5">
      <SheetHeader
        title={t('console.sheet.payoutsTitle')}
        actions={
          <>
            <Link href="/reports" className="sheet-btn-secondary">
              ↓ {t('console.sheet.exportCsv')}
            </Link>
            <button
              type="button"
              className="sheet-btn-primary"
              onClick={() => {
                setTab('cod');
                setShowDepositForm((value) => !value);
              }}
            >
              + {t('console.sheet.recordDeposit')}
            </button>
          </>
        }
      />
      <div className="sheet-tabs" role="tablist" aria-label={t('console.sheet.payoutsTitle')}>
        {(
          [
            ['cod', t('console.sheet.tabCodHeld')],
            ['payouts', t('console.sheet.tabRiderPayouts')],
            ['settlements', t('console.sheet.tabStoreSettlements')],
            ['deposits', t('console.sheet.tabDepositHistory')],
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
            {label}
          </button>
        ))}
      </div>
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {tab === 'cod' ? (
        <>
          <CodSummary
            onRecordDeposit={(riderId) => {
              setDepositRiderId(riderId);
              setShowDepositForm(true);
            }}
          />
          {showDepositForm ? (
            <CodRemittanceForm
              key={depositRiderId}
              riders={riders}
              initialRiderId={depositRiderId}
              onSaved={async (message) => {
                setSavedMessage(message);
                setShowDepositForm(false);
                await reload();
              }}
            />
          ) : null}
        </>
      ) : tab === 'settlements' ? (
        <p className="rounded-[18px] border border-line bg-surface shadow-card p-5 text-sm">
          <Link href="/settlements" className="font-semibold text-brand-800 hover:underline">
            {t('console.sheet.tabStoreSettlements')} →
          </Link>
        </p>
      ) : tab === 'deposits' ? (
        <p className="rounded-[18px] border border-line bg-surface shadow-card p-5 text-sm">
          <Link
            href="/rider-admin?tab=cod"
            className="font-semibold text-brand-800 hover:underline"
          >
            {t('console.sheet.tabDepositHistory')} →
          </Link>
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4">
            <FilterSelect
              id="payout-status-filter"
              label={t('console.admin.payouts.statusFilter')}
              value={statusFilter}
              options={[
                { value: '', label: t('console.admin.common.filterAll') },
                ...PAYOUT_STATUSES.map((status) => ({
                  value: status,
                  label: t(`console.admin.payouts.status.${status}`),
                })),
              ]}
              onChange={(value) => setStatusFilter(value as '' | PayoutStatus)}
            />
          </div>
          <ErrorState error={loadError} onRetry={() => void reload()} />
          {payouts === null && loadError === null ? (
            <p role="status" className="text-sm text-ink-muted">
              {t('console.admin.common.loading')}
            </p>
          ) : null}
          {payouts !== null && payouts.length === 0 ? (
            <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
              {t('console.admin.payouts.empty')}
            </p>
          ) : null}
          <ul className="space-y-3">
            {(payouts ?? []).map((payout) => {
              const isDetail = detail !== null && detail.id === payout.id;
              return (
                <li
                  key={payout.id}
                  className="rounded-[18px] border border-line bg-surface shadow-card p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words font-bold">
                        <span className="whitespace-nowrap text-accent-700">
                          {fmt.money(payout.amount)}
                        </span>{' '}
                        {t(`console.admin.payouts.type.${payout.type}`)}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <MetaChip>
                          {t('console.admin.payouts.rider')}: {riderName(payout.riderId)}
                        </MetaChip>
                        <MetaChip>
                          {t('console.admin.payouts.earningsCount', {
                            count: fmt.digits(String(payout.earningsCount)),
                          })}
                        </MetaChip>
                        <MetaChip>
                          {t('console.admin.payouts.requestedAt', {
                            time: fmt.timestamp(payout.requestedAt),
                          })}
                        </MetaChip>
                      </div>
                    </div>
                    <StatusBadge
                      tone={
                        payout.status === 'paid'
                          ? 'ok'
                          : payout.status === 'rejected' || payout.status === 'cancelled'
                            ? 'danger'
                            : 'warn'
                      }
                    >
                      {t(`console.admin.payouts.status.${payout.status}`)}
                    </StatusBadge>
                  </div>
                  <div className="mt-3">
                    <DetailRows
                      rows={[
                        {
                          label: t('console.admin.common.status'),
                          value:
                            payout.method !== null
                              ? t(`console.admin.payouts.method.${payout.method}`)
                              : t('common.none'),
                        },
                        {
                          label: t('console.admin.payouts.accountMasked'),
                          value:
                            payout.accountRefMasked ??
                            (payout.method === 'cash'
                              ? t('console.admin.payouts.accountCash')
                              : t('common.none')),
                        },
                        ...(payout.reference !== null
                          ? [
                              {
                                label: t('console.admin.common.reference'),
                                value: payout.reference,
                              },
                            ]
                          : []),
                        ...(payout.note !== null
                          ? [{ label: t('console.admin.payouts.note'), value: payout.note }]
                          : []),
                      ]}
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <ActionButton
                      label={t(
                        isDetail
                          ? 'console.admin.common.hideDetails'
                          : 'console.admin.common.details',
                      )}
                      onClick={() => {
                        if (isDetail) setDetail(null);
                        else void openDetail(payout.id);
                      }}
                    />
                    {!isRemittance(payout) && payoutDecidable(payout.status) ? (
                      <>
                        <ActionButton
                          label={t('console.admin.payouts.process')}
                          onClick={() => setDecision({ kind: 'process', payout })}
                        />
                        <ActionButton
                          danger
                          label={t('console.admin.payouts.reject')}
                          onClick={() => setDecision({ kind: 'reject', payout })}
                        />
                      </>
                    ) : null}
                  </div>
                  {decision !== null && decision.payout.id === payout.id ? (
                    <DecisionConfirm
                      title={t(
                        decision.kind === 'process'
                          ? 'console.admin.payouts.confirmProcessTitle'
                          : 'console.admin.payouts.confirmRejectTitle',
                        { amount: fmt.money(payout.amount) },
                      )}
                      help={t(
                        decision.kind === 'process'
                          ? 'console.admin.payouts.confirmProcessHelp'
                          : 'console.admin.payouts.confirmRejectHelp',
                      )}
                      confirmLabel={t(
                        decision.kind === 'process'
                          ? 'console.admin.payouts.process'
                          : 'console.admin.payouts.reject',
                      )}
                      danger={decision.kind === 'reject'}
                      reason={decision.kind === 'reject' ? 'required' : 'none'}
                      reference={decision.kind === 'process' ? 'optional' : undefined}
                      onConfirm={decide}
                      onCancel={() => setDecision(null)}
                    />
                  ) : null}
                  {detailErrorFor === payout.id && !isDetail ? (
                    <div className="mt-4">
                      <ErrorState error={detailError} onRetry={() => void openDetail(payout.id)} />
                    </div>
                  ) : null}
                  {isDetail && detail !== null ? (
                    <div className="mt-4 space-y-2 border-t border-line pt-4">
                      <h3 className="font-bold">{t('console.admin.payouts.earningsTitle')}</h3>
                      <ErrorState error={detailError} onRetry={() => void openDetail(payout.id)} />
                      {detail.earnings.length === 0 ? (
                        <p className="rounded-[14px] border border-dashed border-line px-4 py-6 text-center text-sm text-ink-muted">
                          {t('console.admin.payouts.earningsEmpty')}
                        </p>
                      ) : (
                        <ul className="space-y-1 text-sm">
                          {detail.earnings.map((earning) => (
                            <li
                              key={earning.id}
                              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] bg-brand-cream px-3 py-2"
                            >
                              <span>
                                {t('console.admin.payouts.earningOrder', {
                                  number: fmt.digits(earning.orderNumber),
                                })}
                              </span>
                              <span className="whitespace-nowrap font-bold text-accent-700">
                                {fmt.money(earning.totalAmount)}
                              </span>
                              <span className="text-ink-muted">
                                {t(`console.admin.payouts.earningStatus.${earning.status}`)}
                              </span>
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
        </>
      )}
    </div>
  );
}
