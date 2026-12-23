'use client';

import { StatCard } from '@etarkari/ui/web';
import { pickLocalized } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  maskPhone,
  optionalReasonBody,
  signedUrlUsable,
  type AdminRiderDetail,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  KYC_REASON_CODES,
  codTone,
  commissionRuleBody,
  deliveringCount,
  isMaskedIdentity,
  locationAge,
  locationIsStale,
  riderInitials,
  riderStatusTone,
  type CodDeposit,
  type CommissionRule,
  type CommissionRuleInput,
  type KycReasonCode,
  type RiderAdmin360,
  type RiderAdminList,
} from '../lib/rider-admin';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  DetailRows,
  FilterSelect,
  useAdminSection,
} from './admin-shared';
import {
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';
import { useMoneyFormatters } from './money-shared';
import { EmptyState, ErrorState, LoadingState } from './states';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Rider Admin (redesign Phase D, design a1, on Phase F API): rider
 * 360 table (status, location + age, current package, commission,
 * total earnings, COD held, rating, Ba plate), rider detail with
 * signed document URLs and audit-logged identity reveal, SLA-ordered
 * KYC queue with reason codes, COD deposit confirm/reject, commission
 * rules CRUD and zone summary. Identity numbers render masked
 * (last 3) everywhere; the full value exists only after the reveal
 * confirm and is held in component state for that view alone.
 */

type Tab = 'riders' | 'kyc' | 'cod' | 'commission' | 'zones';
const TABS: readonly Tab[] = ['riders', 'kyc', 'cod', 'commission', 'zones'];

function useAgeLabel() {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (ageSeconds: number | null): string => {
    const age = locationAge(ageSeconds);
    if (age.unit === 'unknown') return t('console.riderAdmin.locationUnknown');
    if (age.unit === 'now') return t('console.riderAdmin.locationAgeNow');
    const key =
      age.unit === 'minutes'
        ? 'console.riderAdmin.locationAgeMinutes'
        : age.unit === 'hours'
          ? 'console.riderAdmin.locationAgeHours'
          : 'console.riderAdmin.locationAgeDays';
    return t(key, { count: fmt.digits(String(age.value)) });
  };
}

function RiderRow({
  rider,
  onOpen,
}: {
  rider: RiderAdmin360;
  onOpen: (rider: RiderAdmin360) => void;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const ageLabel = useAgeLabel();
  const storeName =
    rider.currentStoreNameEn === null
      ? ''
      : pickLocalized(
          locale,
          rider.currentStoreNameEn,
          rider.currentStoreNameNe ?? rider.currentStoreNameEn,
        );
  return (
    <tr>
      <td>
        <button
          type="button"
          onClick={() => onOpen(rider)}
          className="flex min-h-11 items-center gap-3 text-left"
        >
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white"
          >
            {riderInitials(rider.fullName)}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-bold text-ink">{rider.fullName}</span>
            <span className="block truncate text-xs text-ink-muted">
              {rider.vehicleNumber}
              {' · ★ '}
              {fmt.digits(rider.ratingAvg)}
            </span>
          </span>
        </button>
      </td>
      <td>
        <span
          className={
            locationIsStale(rider.locationAgeSeconds) ? 'font-semibold text-accent-700' : ''
          }
        >
          {rider.addressText ? `${rider.addressText} · ` : ''}
          {ageLabel(rider.locationAgeSeconds)}
        </span>
      </td>
      <td>
        {rider.currentOrderNumber !== null ? (
          <span className="font-medium">
            {t('console.riderAdmin.packageOrder', {
              number: fmt.digits(rider.currentOrderNumber),
              store: storeName,
            })}
          </span>
        ) : rider.kycStatus === 'pending' ? (
          <span className="text-ink-muted">{t('console.admin.kyc.kycStatus.pending')}</span>
        ) : rider.riderStatus === 'offline' ? (
          <span className="text-ink-muted">{t('console.riderAdmin.packageOffline')}</span>
        ) : (
          <span className="text-ink-muted">{t('console.riderAdmin.packageNone')}</span>
        )}
      </td>
      <td className="whitespace-nowrap">
        {fmt.digits(rider.commissionPct)}% + {fmt.money(rider.perDeliveryBonus)}
      </td>
      <td className="whitespace-nowrap font-semibold">{fmt.money(rider.earningsTotal)}</td>
      <td className="whitespace-nowrap">
        <span
          className={
            codTone(rider.codHeld, rider.codOverdue) === 'warn'
              ? 'font-bold text-accent-700'
              : 'text-ink-muted'
          }
        >
          {fmt.money(rider.codHeld)}
        </span>
      </td>
      <td>
        <StatusBadge tone={riderStatusTone(rider)}>
          {rider.kycStatus !== 'approved'
            ? t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)
            : t(`console.admin.kyc.availability.${rider.riderStatus}`)}
        </StatusBadge>
      </td>
    </tr>
  );
}

function RiderTable({
  riders,
  onOpen,
}: {
  riders: RiderAdmin360[];
  onOpen: (rider: RiderAdmin360) => void;
}) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (
    <>
      {/* Mobile: stacked cards — the 820px table clipped at 390px. */}
      <ul className="space-y-3 md:hidden">
        {riders.map((rider) => (
          <li key={rider.riderId} className="console-card p-4">
            <button
              type="button"
              onClick={() => onOpen(rider)}
              className="flex min-h-11 w-full items-center gap-3 text-left"
            >
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white"
              >
                {riderInitials(rider.fullName)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold text-ink">{rider.fullName}</span>
                <span className="block truncate text-xs text-ink-muted">
                  {rider.vehicleNumber}
                  {' · ★ '}
                  {fmt.digits(rider.ratingAvg)}
                </span>
              </span>
              <StatusBadge tone={riderStatusTone(rider)}>
                {rider.kycStatus !== 'approved'
                  ? t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)
                  : t(`console.admin.kyc.availability.${rider.riderStatus}`)}
              </StatusBadge>
            </button>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div>
                <dd className="font-bold text-ink">
                  {fmt.digits(rider.commissionPct)}% + {fmt.money(rider.perDeliveryBonus)}
                </dd>
                <dt className="text-xs text-ink-muted">{t('console.riderAdmin.col.commission')}</dt>
              </div>
              <div>
                <dd className="font-bold text-ink">{fmt.money(rider.earningsTotal)}</dd>
                <dt className="text-xs text-ink-muted">{t('console.riderAdmin.col.earnings')}</dt>
              </div>
              <div>
                <dd
                  className={
                    codTone(rider.codHeld, rider.codOverdue) === 'warn'
                      ? 'font-bold text-accent-700'
                      : 'font-bold text-ink'
                  }
                >
                  {fmt.money(rider.codHeld)}
                </dd>
                <dt className="text-xs text-ink-muted">{t('console.riderAdmin.col.codHeld')}</dt>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div className="console-card hidden overflow-x-auto md:block">
        <table className="min-w-[820px]">
          <thead>
            <tr>
              <th scope="col">{t('console.riderAdmin.col.rider')}</th>
              <th scope="col">{t('console.riderAdmin.col.location')}</th>
              <th scope="col">{t('console.riderAdmin.col.package')}</th>
              <th scope="col">{t('console.riderAdmin.col.commission')}</th>
              <th scope="col">{t('console.riderAdmin.col.earnings')}</th>
              <th scope="col">{t('console.riderAdmin.col.codHeld')}</th>
              <th scope="col">{t('console.riderAdmin.col.status')}</th>
            </tr>
          </thead>
          <tbody>
            {riders.map((rider) => (
              <RiderRow key={rider.riderId} rider={rider} onOpen={onOpen} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function RevealField({
  rider,
  field,
  masked,
}: {
  rider: RiderAdmin360;
  field: 'citizenshipNumber' | 'licenseNumber';
  masked: string | null;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const label = t(
    field === 'citizenshipNumber' ? 'console.riderAdmin.citizenship' : 'console.riderAdmin.license',
  );
  // Defence in depth: never render an unmasked value from a list payload.
  const safeMasked = isMaskedIdentity(masked) ? masked : '***';
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="font-mono">{revealed ?? safeMasked ?? '—'}</span>
      {revealed !== null ? (
        <button
          type="button"
          onClick={() => setRevealed(null)}
          className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-800 underline-offset-2 hover:underline"
        >
          {t('console.riderAdmin.hideRevealed')}
        </button>
      ) : masked !== null ? (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-800 underline-offset-2 hover:underline"
        >
          {t('console.riderAdmin.reveal')}
        </button>
      ) : null}
      {confirming ? (
        <span className="block w-full">
          <DecisionConfirm
            title={t('console.riderAdmin.revealTitle', { field: label })}
            help={t('console.riderAdmin.revealHelp')}
            confirmLabel={t('console.riderAdmin.revealConfirm')}
            reason="optional"
            onCancel={() => setConfirming(false)}
            onConfirm={async ({ reason }) => {
              const result = await getApiClient().operations.revealRiderIdentity({
                path: { id: rider.riderId },
                body: { field, ...(reason === '' ? {} : { reason }) },
              });
              setRevealed(result.value);
              setConfirming(false);
            }}
          />
        </span>
      ) : null}
    </span>
  );
}

function RiderDetail({
  rider,
  onClose,
  onChanged,
}: {
  rider: RiderAdmin360;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [detail, setDetail] = useState<AdminRiderDetail | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [reasonCode, setReasonCode] = useState<KycReasonCode>('document_unreadable');

  const loadDetail = useCallback(async () => {
    setDetailError(null);
    try {
      setDetail(await getApiClient().operations.getAdminRider({ path: { id: rider.riderId } }));
    } catch (caught) {
      setDetailError(renderApiError(caught, locale));
    }
  }, [locale, rider.riderId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  return (
    <section className="console-card space-y-4 border-brand-600/30 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-900 text-base font-extrabold text-white"
          >
            {riderInitials(rider.fullName)}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-extrabold text-brand-900">
              {t('console.riderAdmin.detailTitle')}: {rider.fullName}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
              <StatusBadge tone={riderStatusTone(rider)}>
                {rider.kycStatus !== 'approved'
                  ? t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)
                  : t(`console.admin.kyc.availability.${rider.riderStatus}`)}
              </StatusBadge>
              <span>
                {t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)}
                {' · '}
                {rider.vehicleNumber}
              </span>
            </p>
          </div>
        </div>
        <button type="button" onClick={onClose} className={secondaryButtonClassName}>
          {t('console.riderAdmin.closeDetail')}
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          {
            label: t('console.riderAdmin.deliveries'),
            value: fmt.digits(String(rider.totalDeliveries)),
          },
          {
            label: t('console.riderAdmin.col.codHeld'),
            value: fmt.money(rider.codHeld),
            warn: rider.codOverdue,
          },
          { label: t('console.riderAdmin.col.earnings'), value: fmt.money(rider.earningsTotal) },
          {
            label: t('console.riderAdmin.earningsTodayLabel'),
            value: fmt.money(rider.earningsToday),
          },
        ].map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-line bg-surface-muted/60 p-4">
            <dt className="text-xs font-bold uppercase tracking-wide text-ink-muted">
              {stat.label}
            </dt>
            <dd
              className={`mt-1 text-xl font-extrabold ${
                stat.warn ? 'text-accent-700' : 'text-brand-900'
              }`}
            >
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ink-muted">{t('console.riderAdmin.maskedNote')}</p>
      <DetailRows
        rows={[
          { label: t('console.riderAdmin.phone'), value: maskPhone(rider.phone) },
          { label: t('console.riderAdmin.address'), value: rider.addressText },
          {
            label: t('console.riderAdmin.vehicle'),
            value: `${t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)} · ${rider.vehicleNumber}`,
          },
          { label: t('console.riderAdmin.licenseExpiry'), value: fmt.day(rider.licenseExpiry) },
          {
            label: t('console.riderAdmin.citizenship'),
            value: (
              <RevealField
                rider={rider}
                field="citizenshipNumber"
                masked={rider.citizenshipNumberMasked}
              />
            ),
          },
          {
            label: t('console.riderAdmin.license'),
            value: (
              <RevealField rider={rider} field="licenseNumber" masked={rider.licenseNumberMasked} />
            ),
          },
          {
            label: t('console.riderAdmin.deliveries'),
            value: fmt.digits(String(rider.totalDeliveries)),
          },
          {
            label: t('console.riderAdmin.earningsTodayLabel'),
            value: fmt.money(rider.earningsToday),
          },
          { label: t('console.riderAdmin.col.earnings'), value: fmt.money(rider.earningsTotal) },
          { label: t('console.riderAdmin.col.codHeld'), value: fmt.money(rider.codHeld) },
          { label: t('console.riderAdmin.codPending'), value: fmt.money(rider.codPendingDeposit) },
          { label: t('console.riderAdmin.netPayable'), value: fmt.money(rider.netPayable) },
          {
            label: t('console.riderAdmin.registration'),
            value: t(`console.riderAdmin.registrationStatus.${rider.registrationStatus ?? 'none'}`),
          },
          ...(rider.kycSlaDueAt !== null
            ? [
                {
                  label: t('console.riderAdmin.slaDue', { time: fmt.timestamp(rider.kycSlaDueAt) }),
                  value: (
                    <StatusBadge tone={rider.kycSlaBreached ? 'danger' : 'ok'}>
                      {t(
                        rider.kycSlaBreached
                          ? 'console.riderAdmin.slaBreached'
                          : 'console.riderAdmin.slaOk',
                      )}
                    </StatusBadge>
                  ),
                },
              ]
            : []),
        ]}
      />
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold">{t('console.riderAdmin.documents')}</h3>
          <button
            type="button"
            onClick={() => void loadDetail()}
            className={secondaryButtonClassName}
          >
            {t('console.riderAdmin.refreshDocuments')}
          </button>
        </div>
        <p className="mt-1 text-sm text-ink-muted">{t('console.riderAdmin.documentsHelp')}</p>
        <ErrorState error={detailError} onRetry={() => void loadDetail()} />
        {detail === null && detailError === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : detail !== null && detail.documents.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">{t('console.riderAdmin.noDocuments')}</p>
        ) : detail !== null ? (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {detail.documents.map((doc) => (
              <li
                key={`${doc.docType}-${doc.createdAt}`}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm"
              >
                <span className="font-semibold">
                  {t(`console.admin.kyc.docType.${doc.docType}`)}
                </span>
                <StatusBadge
                  tone={
                    doc.status === 'approved' ? 'ok' : doc.status === 'rejected' ? 'danger' : 'warn'
                  }
                >
                  {t(`console.admin.kyc.docStatus.${doc.status}`)}
                </StatusBadge>
                {signedUrlUsable(doc) && doc.signedUrl !== null ? (
                  <a
                    href={doc.signedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto inline-flex min-h-11 items-center font-semibold text-brand-800 underline-offset-2 hover:underline"
                  >
                    {t('console.riderAdmin.viewDocument')}
                  </a>
                ) : (
                  <span className="ml-auto text-xs text-ink-muted">
                    {t('console.admin.kyc.documentUnavailable')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {rider.kycStatus === 'pending' ? (
        <div className="flex flex-wrap gap-2">
          <ActionButton
            label={t('console.riderAdmin.approve')}
            onClick={() => setDecision('approve')}
          />
          <ActionButton
            danger
            label={t('console.riderAdmin.reject')}
            onClick={() => setDecision('reject')}
          />
        </div>
      ) : null}
      {decision === 'approve' ? (
        <DecisionConfirm
          title={t('console.riderAdmin.confirmApproveTitle', { name: rider.fullName })}
          help={t('console.riderAdmin.confirmApproveHelp')}
          confirmLabel={t('console.riderAdmin.approve')}
          reason="optional"
          onCancel={() => setDecision(null)}
          onConfirm={async ({ reason }) => {
            await getApiClient().operations.adminApproveRiderKyc({
              path: { id: rider.riderId },
              body: optionalReasonBody(reason),
            });
            setDecision(null);
            await onChanged(t('console.riderAdmin.savedApproved', { name: rider.fullName }));
          }}
        />
      ) : null}
      {decision === 'reject' ? (
        <div className="space-y-3">
          <FilterSelect
            id="kyc-reason-code"
            label={t('console.riderAdmin.rejectReasonCode')}
            value={reasonCode}
            options={KYC_REASON_CODES.map((code) => ({
              value: code,
              label: t(`console.riderAdmin.reasonCode.${code}`),
            }))}
            onChange={(value) => setReasonCode(value as KycReasonCode)}
          />
          <DecisionConfirm
            danger
            title={t('console.riderAdmin.confirmRejectTitle', { name: rider.fullName })}
            help={t('console.admin.kyc.confirmRejectHelp')}
            confirmLabel={t('console.riderAdmin.reject')}
            reason="required"
            onCancel={() => setDecision(null)}
            onConfirm={async ({ reason }) => {
              await getApiClient().operations.adminRejectRiderKyc({
                path: { id: rider.riderId },
                body: { reason, reasonCode },
              });
              setDecision(null);
              await onChanged(t('console.riderAdmin.savedRejected', { name: rider.fullName }));
            }}
          />
        </div>
      ) : null}
    </section>
  );
}

function CodDepositsTab() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [status, setStatus] = useState<'pending' | 'confirmed' | 'rejected'>('pending');
  const [items, setItems] = useState<CodDeposit[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [decision, setDecision] = useState<{
    kind: 'confirm' | 'reject';
    deposit: CodDeposit;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await getApiClient().operations.listCodDeposits({ query: { status } });
      setItems(page.items);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale, status]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold">{t('console.riderAdmin.codTitle')}</h2>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {t('console.riderAdmin.codSubtitle')}
        </p>
      </div>
      <FilterSelect
        id="cod-status"
        label={t('console.riderAdmin.codFilter')}
        value={status}
        options={(['pending', 'confirmed', 'rejected'] as const).map((value) => ({
          value,
          label: t(`console.riderAdmin.codStatus.${value}`),
        }))}
        onChange={(value) => setStatus(value as typeof status)}
      />
      <SavedNote show={saved !== null} message={saved ?? ''} />
      <ErrorState error={error} onRetry={() => void load()} />
      {items === null ? (
        error === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState>{t('console.riderAdmin.codEmpty')}</EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((deposit) => (
            <li key={deposit.id} className="console-card p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-extrabold">{deposit.riderName}</span>
                <span className="font-bold text-accent-700">{fmt.money(deposit.amount)}</span>
                <StatusBadge
                  tone={
                    deposit.status === 'confirmed'
                      ? 'ok'
                      : deposit.status === 'rejected'
                        ? 'danger'
                        : 'warn'
                  }
                >
                  {t(`console.riderAdmin.codStatus.${deposit.status}`)}
                </StatusBadge>
                <span className="text-sm text-ink-muted">
                  {t(`console.riderAdmin.codMethod.${deposit.method}`)}
                  {' · '}
                  {t('console.riderAdmin.depositDate', { date: fmt.day(deposit.depositDate) })}
                  {deposit.reference
                    ? ` · ${t('console.riderAdmin.reference', { reference: deposit.reference })}`
                    : ''}
                  {' · '}
                  {t(
                    deposit.hasProof
                      ? 'console.riderAdmin.codProof'
                      : 'console.riderAdmin.codNoProof',
                  )}
                </span>
              </div>
              {deposit.rejectionReason ? (
                <p className="mt-1 text-sm text-danger-700">{deposit.rejectionReason}</p>
              ) : null}
              {deposit.status === 'pending' ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.riderAdmin.codConfirm')}
                    onClick={() => setDecision({ kind: 'confirm', deposit })}
                  />
                  <ActionButton
                    danger
                    label={t('console.riderAdmin.codReject')}
                    onClick={() => setDecision({ kind: 'reject', deposit })}
                  />
                </div>
              ) : null}
              {decision?.deposit.id === deposit.id ? (
                <DecisionConfirm
                  danger={decision.kind === 'reject'}
                  title={
                    decision.kind === 'confirm'
                      ? t('console.riderAdmin.codConfirmTitle', {
                          amount: fmt.money(deposit.amount),
                          name: deposit.riderName,
                        })
                      : t('console.riderAdmin.codRejectTitle', { name: deposit.riderName })
                  }
                  help={t(
                    decision.kind === 'confirm'
                      ? 'console.riderAdmin.codConfirmHelp'
                      : 'console.riderAdmin.codRejectHelp',
                  )}
                  confirmLabel={t(
                    decision.kind === 'confirm'
                      ? 'console.riderAdmin.codConfirm'
                      : 'console.riderAdmin.codReject',
                  )}
                  reason={decision.kind === 'reject' ? 'required' : 'none'}
                  onCancel={() => setDecision(null)}
                  onConfirm={async ({ reason }) => {
                    const api = getApiClient();
                    if (decision.kind === 'confirm') {
                      await api.operations.confirmCodDeposit({ path: { id: deposit.id } });
                      setSaved(t('console.riderAdmin.codSavedConfirmed'));
                    } else {
                      await api.operations.rejectCodDeposit({
                        path: { id: deposit.id },
                        body: { reason },
                      });
                      setSaved(t('console.riderAdmin.codSavedRejected'));
                    }
                    setDecision(null);
                    await load();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const EMPTY_RULE: CommissionRuleInput = {
  nameEn: '',
  nameNe: '',
  commissionPct: '85',
  perDeliveryBonus: '15',
  priority: '0',
  zoneName: '',
  minDistanceM: '',
  maxDistanceM: '',
  peakStartHour: '',
  peakEndHour: '',
};

function ruleToInput(rule: CommissionRule): CommissionRuleInput {
  return {
    nameEn: rule.nameEn,
    nameNe: rule.nameNe,
    commissionPct: rule.commissionPct,
    perDeliveryBonus: rule.perDeliveryBonus,
    priority: String(rule.priority),
    zoneName: rule.zoneName ?? '',
    minDistanceM: rule.minDistanceM === null ? '' : String(rule.minDistanceM),
    maxDistanceM: rule.maxDistanceM === null ? '' : String(rule.maxDistanceM),
    peakStartHour: rule.peakStartHour === null ? '' : String(rule.peakStartHour),
    peakEndHour: rule.peakEndHour === null ? '' : String(rule.peakEndHour),
  };
}

function CommissionTab() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const [rules, setRules] = useState<CommissionRule[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [input, setInput] = useState<CommissionRuleInput>(EMPTY_RULE);
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await getApiClient().operations.listCommissionRules();
      setRules(page.items);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = commissionRuleBody(input, isActive);
    if (body === null) {
      setFormError(t('console.riderAdmin.ruleInvalid'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const api = getApiClient();
      if (editingId === null) await api.operations.createCommissionRule({ body });
      else await api.operations.updateCommissionRule({ path: { id: editingId }, body });
      setSaved(true);
      setEditingId(null);
      setInput(EMPTY_RULE);
      await load();
    } catch (caught) {
      setFormError(renderApiError(caught, locale).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (rule: CommissionRule) => {
    const body = commissionRuleBody(ruleToInput(rule), !rule.isActive);
    if (body === null) return;
    await getApiClient().operations.updateCommissionRule({ path: { id: rule.id }, body });
    setSaved(true);
    await load();
  };

  const field = (
    key: keyof CommissionRuleInput,
    labelKey: string,
    inputMode?: 'decimal' | 'numeric',
  ) => (
    <Field id={`rule-${key}`} label={t(labelKey)}>
      <input
        id={`rule-${key}`}
        className={inputClassName}
        inputMode={inputMode}
        value={input[key]}
        onChange={(event) => setInput((current) => ({ ...current, [key]: event.target.value }))}
      />
    </Field>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold">{t('console.riderAdmin.commissionTitle')}</h2>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {t('console.riderAdmin.commissionSubtitle')}
        </p>
      </div>
      <SavedNote show={saved} message={t('console.riderAdmin.ruleSaved')} />
      <ErrorState error={error} onRetry={() => void load()} />
      {rules === null ? (
        error === null ? (
          <LoadingState message={t('console.admin.common.loading')} />
        ) : null
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {rules.map((rule) => (
            <li key={rule.id} className="console-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-extrabold">
                  {pickLocalized(locale, rule.nameEn, rule.nameNe)}
                </span>
                {rule.isDefault ? (
                  <StatusBadge tone="ok">{t('console.riderAdmin.ruleDefault')}</StatusBadge>
                ) : null}
                <StatusBadge tone={rule.isActive ? 'ok' : 'muted'}>
                  {t(
                    rule.isActive
                      ? 'console.riderAdmin.ruleActive'
                      : 'console.riderAdmin.ruleInactive',
                  )}
                </StatusBadge>
              </div>
              <p className="mt-2 text-lg font-extrabold text-brand-900">
                {t('console.riderAdmin.ruleSummary', {
                  pct: fmt.digits(rule.commissionPct),
                  bonus: fmt.money(rule.perDeliveryBonus),
                })}
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                {[
                  rule.zoneName
                    ? t('console.riderAdmin.ruleZoneLabel', { zone: rule.zoneName })
                    : null,
                  rule.minDistanceM !== null || rule.maxDistanceM !== null
                    ? t('console.riderAdmin.ruleDistanceLabel', {
                        min: fmt.digits(String(rule.minDistanceM ?? 0)),
                        max:
                          rule.maxDistanceM === null ? '∞' : fmt.digits(String(rule.maxDistanceM)),
                      })
                    : null,
                  rule.peakStartHour !== null && rule.peakEndHour !== null
                    ? t('console.riderAdmin.rulePeakLabel', {
                        start: fmt.digits(String(rule.peakStartHour)),
                        end: fmt.digits(String(rule.peakEndHour)),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton
                  label={t('console.riderAdmin.ruleEdit')}
                  onClick={() => {
                    setEditingId(rule.id);
                    setInput(ruleToInput(rule));
                    setIsActive(rule.isActive);
                  }}
                />
                <ActionButton
                  label={t(
                    rule.isActive
                      ? 'console.riderAdmin.ruleDeactivate'
                      : 'console.riderAdmin.ruleActivate',
                  )}
                  onClick={() => void toggleActive(rule)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(event) => void submit(event)}
        className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card"
      >
        <h3 className="font-extrabold">
          {t(editingId === null ? 'console.riderAdmin.ruleCreate' : 'console.riderAdmin.ruleEdit')}
        </h3>
        <ErrorBanner error={formError} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {field('nameEn', 'console.riderAdmin.ruleNameEn')}
          {field('nameNe', 'console.riderAdmin.ruleNameNe')}
          {field('commissionPct', 'console.riderAdmin.rulePct', 'decimal')}
          {field('perDeliveryBonus', 'console.riderAdmin.ruleBonus', 'decimal')}
          {field('priority', 'console.riderAdmin.rulePriority', 'numeric')}
          {field('zoneName', 'console.riderAdmin.ruleZone')}
          {field('minDistanceM', 'console.riderAdmin.ruleMinDistance', 'numeric')}
          {field('maxDistanceM', 'console.riderAdmin.ruleMaxDistance', 'numeric')}
          {field('peakStartHour', 'console.riderAdmin.rulePeakStart', 'numeric')}
          {field('peakEndHour', 'console.riderAdmin.rulePeakEnd', 'numeric')}
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            className="h-5 w-5 accent-brand-600"
          />
          {t('console.riderAdmin.ruleActive')}
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={`${primaryButtonClassName} w-auto`}>
            {t(
              editingId === null ? 'console.riderAdmin.ruleCreate' : 'console.riderAdmin.ruleSave',
            )}
          </button>
          {editingId !== null ? (
            <button
              type="button"
              className={secondaryButtonClassName}
              onClick={() => {
                setEditingId(null);
                setInput(EMPTY_RULE);
              }}
            >
              {t('common.cancel')}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function ZonesTab({ zones }: { zones: RiderAdminList['zones'] }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold">{t('console.riderAdmin.zonesTitle')}</h2>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {t('console.riderAdmin.zonesSubtitle')}
        </p>
      </div>
      {zones.length === 0 ? (
        <EmptyState>{t('console.riderAdmin.zonesEmpty')}</EmptyState>
      ) : (
        <div className="console-card overflow-x-auto">
          <table className="min-w-[560px]">
            <thead>
              <tr>
                <th scope="col">{t('console.riderAdmin.zoneCol.zone')}</th>
                <th scope="col">{t('console.riderAdmin.zoneCol.stores')}</th>
                <th scope="col">{t('console.riderAdmin.zoneCol.packages')}</th>
                <th scope="col">{t('console.riderAdmin.zoneCol.delivered')}</th>
                <th scope="col">{t('console.riderAdmin.zoneCol.fees')}</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((zone, index) => (
                <tr key={`${zone.zoneName ?? ''}-${index}`}>
                  <td className="font-bold">
                    {zone.zoneName ?? t('console.riderAdmin.zoneUnnamed')}
                    {zone.municipality ? (
                      <span className="block text-xs font-medium text-ink-muted">
                        {zone.municipality}
                        {zone.district ? ` · ${zone.district}` : ''}
                      </span>
                    ) : null}
                  </td>
                  <td>{fmt.digits(String(zone.stores))}</td>
                  <td>{fmt.digits(String(zone.packagesActive))}</td>
                  <td>{fmt.digits(String(zone.deliveredToday))}</td>
                  <td className="font-semibold">{fmt.money(zone.riderFeesToday)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AdminRiderAdmin() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : 'riders';
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [riderStatus, setRiderStatus] = useState('');
  const [kycStatus, setKycStatus] = useState('');
  const [codOverdueOnly, setCodOverdueOnly] = useState(false);
  const [list, setList] = useState<RiderAdminList | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [selected, setSelected] = useState<RiderAdmin360 | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await getApiClient().operations.listRiderAdminRiders({
        query: {
          limit: 100,
          ...(tab === 'kyc' ? { kycStatus: 'pending' as const } : {}),
          ...(tab === 'riders' && kycStatus !== ''
            ? { kycStatus: kycStatus as RiderAdmin360['kycStatus'] }
            : {}),
          ...(riderStatus !== ''
            ? { riderStatus: riderStatus as RiderAdmin360['riderStatus'] }
            : {}),
          ...(codOverdueOnly ? { codOverdue: 'true' as const } : {}),
          ...(query.trim() === '' ? {} : { q: query.trim() }),
        },
      });
      setList(result);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [codOverdueOnly, kycStatus, locale, query, riderStatus, tab]);

  useEffect(() => {
    if (!allowed || tab === 'cod' || tab === 'commission') return;
    void load();
  }, [allowed, load, tab]);

  if (!allowed) return panel;

  const summary = list?.summary;
  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-full px-4 py-2 text-sm font-bold transition ${
      active ? 'bg-brand-900 text-white' : 'border border-line bg-white text-ink hover:bg-brand-50'
    }`;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.people')}
        title={t('console.riderAdmin.title')}
        subtitle={t('console.riderAdmin.subtitle')}
      />
      {summary ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t('console.riderAdmin.stats.online')}
            value={`${fmt.digits(String(summary.online))} / ${fmt.digits(String(summary.riders))}`}
            deltaLabel={t('console.riderAdmin.stats.onlineHelp', {
              busy: fmt.digits(String(summary.busy)),
              kyc: fmt.digits(String(summary.kycPending)),
            })}
          />
          <StatCard
            label={t('console.riderAdmin.stats.delivering')}
            value={fmt.digits(String(list ? deliveringCount(list.items) : 0))}
            deltaLabel={t('console.riderAdmin.stats.deliveringHelp')}
          />
          <StatCard
            label={t('console.riderAdmin.stats.earningsToday')}
            value={fmt.money(summary.earningsTodayTotal)}
            deltaLabel={t('console.riderAdmin.stats.earningsHelp')}
          />
          <StatCard
            tone={summary.codOverdue > 0 ? 'warn' : 'default'}
            label={t('console.riderAdmin.stats.cod')}
            value={fmt.money(summary.codHeldTotal)}
            deltaLabel={
              summary.codOverdue > 0
                ? t('console.riderAdmin.stats.codOverdue', {
                    count: fmt.digits(String(summary.codOverdue)),
                  })
                : t('console.riderAdmin.stats.codHelp')
            }
          />
        </div>
      ) : null}
      <nav aria-label={t('console.riderAdmin.title')} className="flex flex-wrap gap-2">
        {TABS.map((candidate) => (
          <Link
            key={candidate}
            href={candidate === 'riders' ? '/rider-admin' : `/rider-admin?tab=${candidate}`}
            aria-current={tab === candidate ? 'page' : undefined}
            className={tabClass(tab === candidate)}
          >
            {t(`console.riderAdmin.tabs.${candidate}`)}
            {candidate === 'kyc' && summary && summary.kycPending > 0 ? (
              <span className="ml-2 rounded-full bg-accent-100 px-2 py-0.5 text-xs font-bold text-accent-800 ring-1 ring-inset ring-accent-600/30">
                {fmt.digits(String(summary.kycPending))}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      <SavedNote show={saved !== null} message={saved ?? ''} />
      {tab === 'cod' ? (
        <CodDepositsTab />
      ) : tab === 'commission' ? (
        <CommissionTab />
      ) : tab === 'zones' ? (
        <>
          <ErrorState error={error} onRetry={() => void load()} />
          {list === null ? (
            error === null ? (
              <LoadingState message={t('console.riderAdmin.loading')} />
            ) : null
          ) : (
            <ZonesTab zones={list.zones} />
          )}
        </>
      ) : (
        <div className="space-y-4">
          {tab === 'kyc' ? (
            <div>
              <h2 className="text-lg font-extrabold">{t('console.riderAdmin.kycTitle')}</h2>
              <p className="mt-1 max-w-prose text-sm text-ink-muted">
                {t('console.riderAdmin.kycSubtitle')}
              </p>
            </div>
          ) : (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                setQuery(searchInput);
              }}
            >
              <div className="min-w-56 flex-1">
                <Field id="rider-search" label={t('console.riderAdmin.searchLabel')}>
                  <input
                    id="rider-search"
                    type="search"
                    className={inputClassName}
                    placeholder={t('console.riderAdmin.searchPlaceholder')}
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                  />
                </Field>
              </div>
              <button type="submit" className={secondaryButtonClassName}>
                {t('common.search')}
              </button>
              <FilterSelect
                id="rider-status-filter"
                label={t('console.riderAdmin.filterStatus')}
                value={riderStatus}
                options={[
                  { value: '', label: t('console.admin.common.filterAll') },
                  ...(['online', 'busy', 'offline'] as const).map((value) => ({
                    value,
                    label: t(`console.admin.kyc.availability.${value}`),
                  })),
                ]}
                onChange={setRiderStatus}
              />
              <FilterSelect
                id="rider-kyc-filter"
                label={t('console.riderAdmin.filterKyc')}
                value={kycStatus}
                options={[
                  { value: '', label: t('console.admin.common.filterAll') },
                  ...(['pending', 'approved', 'rejected', 'expired'] as const).map((value) => ({
                    value,
                    label: t(`console.admin.kyc.kycStatus.${value}`),
                  })),
                ]}
                onChange={setKycStatus}
              />
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={codOverdueOnly}
                  onChange={(event) => setCodOverdueOnly(event.target.checked)}
                  className="h-5 w-5 accent-brand-600"
                />
                {t('console.riderAdmin.filterCodOverdue')}
              </label>
            </form>
          )}
          <ErrorState error={error} onRetry={() => void load()} />
          {list === null ? (
            error === null ? (
              <LoadingState message={t('console.riderAdmin.loading')} />
            ) : null
          ) : list.items.length === 0 ? (
            <EmptyState>
              {t(tab === 'kyc' ? 'console.riderAdmin.kycEmpty' : 'console.riderAdmin.empty')}
            </EmptyState>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink-muted">
                {t('console.riderAdmin.totalRiders', { count: fmt.digits(String(list.total)) })}
              </p>
              <RiderTable riders={list.items} onOpen={setSelected} />
              {tab === 'kyc' ? (
                <ul className="space-y-1 text-sm text-ink-muted">
                  {list.items
                    .filter((rider) => rider.kycSlaDueAt !== null)
                    .map((rider) => (
                      <li key={rider.riderId}>
                        {rider.fullName}
                        {' · '}
                        {t('console.riderAdmin.slaDue', {
                          time: fmt.timestamp(rider.kycSlaDueAt ?? ''),
                        })}
                        {rider.kycSlaBreached ? ` · ${t('console.riderAdmin.slaBreached')}` : ''}
                      </li>
                    ))}
                </ul>
              ) : null}
            </>
          )}
          {selected !== null ? (
            <RiderDetail
              key={selected.riderId}
              rider={selected}
              onClose={() => setSelected(null)}
              onChanged={async (message) => {
                setSaved(message);
                setSelected(null);
                await load();
              }}
            />
          ) : null}
          <p className="text-xs text-ink-muted">{t('console.riderAdmin.maskedNote')}</p>
        </div>
      )}
    </div>
  );
}
