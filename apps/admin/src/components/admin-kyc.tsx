'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  KYC_STATUSES,
  documentReviewActions,
  kycActions,
  kycApprovalBlockers,
  maskPhone,
  normalizeBonusInput,
  normalizeCommissionInput,
  optionalReasonBody,
  signedUrlUsable,
  type AdminRider,
  type AdminRiderDetail,
  type AdminRiderDocument,
  type KycAction,
  type KycStatus,
} from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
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
import { useMoneyFormatters } from './money-shared';
import { riderInitials } from '../lib/rider-admin';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Rider KYC review (T9.07, on T6.02): oldest-first queue by KYC
 * status, detail fetched on demand so document signed URLs are
 * minted fresh for the view (≤5 minutes, opened in a new tab,
 * never stored or logged), per-document review, overall
 * approve/reject with the API's reason rules (reject required and
 * shown to the rider), approval blockers surfaced before the
 * server has to refuse, and per-rider commission editing.
 * Identity numbers arrive masked and stay masked.
 */

const PAGE_SIZE = 20;

const KYC_TONES: Record<KycStatus, 'ok' | 'warn' | 'danger' | 'muted'> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'muted',
};

type Decision =
  | { kind: 'kyc'; action: KycAction; rider: AdminRider }
  | {
      kind: 'document';
      status: 'approved' | 'rejected';
      rider: AdminRider;
      doc: AdminRiderDocument;
    }
  | null;

function RiderCommissionEditor({
  rider,
  onSaved,
}: {
  rider: AdminRider;
  onSaved: (message: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [rate, setRate] = useState(rider.riderCommissionRate);
  const [bonus, setBonus] = useState(rider.perDeliveryBonus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const save = async () => {
    const normalizedRate = normalizeCommissionInput(rate);
    if (normalizedRate === null) {
      setFieldError(t('console.admin.validation.commissionInvalid'));
      return;
    }
    const normalizedBonus = normalizeBonusInput(bonus);
    if (normalizedBonus === null) {
      setFieldError(t('console.admin.validation.bonusInvalid'));
      return;
    }
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.adminUpdateRiderCommission({
        path: { id: rider.id },
        body: { riderCommissionRate: normalizedRate, perDeliveryBonus: normalizedBonus },
      });
      await onSaved(t('console.admin.kyc.savedCommission'));
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-2">
      <h3 className="text-sm font-bold">{t('console.admin.kyc.commissionTitle')}</h3>
      <p className="max-w-prose text-sm text-ink-muted">{t('console.admin.kyc.commissionHelp')}</p>
      <ErrorBanner error={error} />
      {fieldError !== null ? (
        <p role="alert" className="text-sm font-medium text-danger-700">
          {fieldError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <Field id={`rider-rate-${rider.id}`} label={t('console.admin.kyc.commissionRate')}>
          <input
            id={`rider-rate-${rider.id}`}
            inputMode="decimal"
            autoComplete="off"
            value={rate}
            onChange={(event) => setRate(event.target.value)}
            className={`${inputClassName} w-32`}
          />
        </Field>
        <Field id={`rider-bonus-${rider.id}`} label={t('console.admin.kyc.perDeliveryBonus')}>
          <input
            id={`rider-bonus-${rider.id}`}
            inputMode="decimal"
            autoComplete="off"
            value={bonus}
            onChange={(event) => setBonus(event.target.value)}
            className={`${inputClassName} w-32`}
          />
        </Field>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className={secondaryButtonClassName}
        >
          {t(busy ? 'console.admin.common.working' : 'console.admin.kyc.commissionSave')}
        </button>
      </div>
    </div>
  );
}

export function AdminKyc() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [statusFilter, setStatusFilter] = useState<'' | KycStatus>('pending');
  const [riders, setRiders] = useState<AdminRider[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [detail, setDetail] = useState<AdminRiderDetail | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [detailErrorFor, setDetailErrorFor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminRiders({
        query: {
          limit: PAGE_SIZE,
          ...(statusFilter === '' ? {} : { kycStatus: statusFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setRiders((current) =>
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
    setRiders(null);
    setDecision(null);
    setDetail(null);
    setSelectedId(null);
    void reload();
  }, [reload]);

  const openDetail = useCallback(
    async (riderId: string) => {
      setDetailError(null);
      setDetailErrorFor(null);
      try {
        // Fresh read mints fresh signed URLs; nothing is persisted.
        setDetail(await getApiClient().operations.getAdminRider({ path: { id: riderId } }));
      } catch (caught) {
        setDetailError(renderApiError(caught, locale));
        setDetailErrorFor(riderId);
      }
    },
    [locale],
  );

  if (!allowed) return panel;

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    if (decision.kind === 'document') {
      await api.operations.adminReviewRiderDocument({
        path: { id: decision.rider.id, docType: decision.doc.docType },
        body: { status: decision.status, ...optionalReasonBody(values.reason) },
      });
      setSavedMessage(t('console.admin.kyc.savedDocReviewed'));
      setDecision(null);
      await openDetail(decision.rider.id);
      await reload();
      return;
    }
    const name = decision.rider.user.fullName;
    if (decision.action === 'approve') {
      await api.operations.adminApproveRiderKyc({
        path: { id: decision.rider.id },
        body: optionalReasonBody(values.reason),
      });
      setSavedMessage(t('console.admin.kyc.savedApproved', { name }));
    } else {
      await api.operations.adminRejectRiderKyc({
        path: { id: decision.rider.id },
        body: { reason: values.reason },
      });
      setSavedMessage(t('console.admin.kyc.savedRejected', { name }));
    }
    setDecision(null);
    setDetail(null);
    await reload();
  };

  const selectedRider = riders?.find((rider) => rider.id === selectedId) ?? riders?.[0] ?? null;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={t('console.navGroups.people')}
        title={t('console.admin.kyc.title')}
        subtitle={t('console.admin.kyc.subtitle')}
      />
      <div className="flex flex-wrap items-center gap-4">
        <FilterSelect
          id="kyc-status-filter"
          label={t('console.admin.kyc.statusFilter')}
          value={statusFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            ...KYC_STATUSES.map((status) => ({
              value: status,
              label: t(`console.admin.kyc.kycStatus.${status}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as '' | KycStatus)}
        />
        <p className="text-sm text-ink-muted">{t('console.admin.common.oldestFirst')}</p>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {riders === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {riders !== null && riders.length === 0 ? (
        <p className="console-card p-5 text-sm text-ink-muted">{t('console.admin.kyc.empty')}</p>
      ) : null}
      {riders !== null && riders.length > 0 ? (
        <div className="grid items-start gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
          <nav
            aria-label={t('console.admin.kyc.title')}
            className="console-card max-h-[70vh] overflow-y-auto p-2"
          >
            <ul className="divide-y divide-line">
              {riders.map((rider) => {
                const selected = selectedRider?.id === rider.id;
                return (
                  <li key={rider.id}>
                    <button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => {
                        setSelectedId(rider.id);
                        setDecision(null);
                        if (detail?.id !== rider.id) setDetail(null);
                      }}
                      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                        selected
                          ? 'bg-brand-50 ring-1 ring-inset ring-brand-600/30'
                          : 'hover:bg-brand-50/60'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-extrabold text-brand-900"
                      >
                        {riderInitials(rider.user.fullName)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">
                          {rider.user.fullName}
                        </span>
                        <span className="block truncate text-xs text-ink-muted">
                          {t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)}
                          {' · '}
                          {fmt.digits(maskPhone(rider.user.phone))}
                        </span>
                      </span>
                      {rider.missingRequiredDocuments.length > 0 ? (
                        <StatusBadge tone="warn">
                          {fmt.digits(String(rider.missingRequiredDocuments.length))}
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone={KYC_TONES[rider.kycStatus]}>
                          {t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)}
                        </StatusBadge>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="min-w-0 space-y-3">
            {(selectedRider === null ? [] : [selectedRider]).map((rider) => {
              const isDetail = detail !== null && detail.id === rider.id;
              const blockers = kycApprovalBlockers(
                rider,
                isDetail && detail !== null ? detail.documents : null,
              );
              return (
                <article key={rider.id} className="console-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">{rider.user.fullName}</p>
                      <p className="mt-1 text-sm text-ink-muted">
                        {t('console.admin.kyc.phone')}
                        {': '}
                        {fmt.digits(maskPhone(rider.user.phone))}
                        {' · '}
                        {t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)}
                        {' · '}
                        {t('console.admin.kyc.documentsCount', {
                          count: fmt.digits(String(rider.documentCount)),
                        })}
                        {' · '}
                        {t('console.admin.kyc.deliveries', {
                          count: fmt.digits(String(rider.totalDeliveries)),
                        })}
                      </p>
                      {rider.missingRequiredDocuments.length > 0 ? (
                        <p className="mt-1 text-sm font-medium text-accent-700">
                          {t('console.admin.kyc.missingDocs', {
                            docs: rider.missingRequiredDocuments
                              .map((doc) => t(`console.admin.kyc.docType.${doc}`))
                              .join(', '),
                          })}
                        </p>
                      ) : null}
                      {rider.kycRejectionReason !== null ? (
                        <p className="mt-1 max-w-prose text-sm text-danger-700">
                          {t('console.admin.kyc.rejectionReason', {
                            reason: rider.kycRejectionReason,
                          })}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-ink-muted">
                        {t('console.admin.common.createdAt', {
                          time: fmt.timestamp(rider.createdAt),
                        })}
                        {rider.kycReviewedAt !== null
                          ? ` · ${t('console.admin.kyc.reviewedAt', { time: fmt.timestamp(rider.kycReviewedAt) })}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={KYC_TONES[rider.kycStatus]}>
                        {t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)}
                      </StatusBadge>
                      <StatusBadge tone={rider.status === 'offline' ? 'muted' : 'ok'}>
                        {t(`console.admin.kyc.availability.${rider.status}`)}
                      </StatusBadge>
                    </div>
                  </div>

                  <div className="mt-3">
                    <DetailRows
                      rows={[
                        {
                          label: t('console.admin.kyc.citizenship'),
                          value: rider.citizenshipNumberMasked ?? t('common.none'),
                        },
                        {
                          label: t('console.admin.kyc.license'),
                          value: rider.licenseNumberMasked ?? t('common.none'),
                        },
                        {
                          label: t('console.admin.kyc.licenseExpiry'),
                          value: fmt.day(rider.licenseExpiry),
                        },
                        { label: t('console.admin.kyc.vehicle'), value: rider.vehicleNumber },
                        {
                          label: t('console.admin.kyc.address'),
                          value: rider.addressText,
                        },
                        {
                          label: t('console.admin.common.status'),
                          value: t('console.admin.kyc.rating', {
                            rating: fmt.digits(rider.ratingAvg),
                            count: fmt.digits(String(rider.ratingCount)),
                          }),
                        },
                      ]}
                    />
                    <p className="mt-1 text-xs text-ink-muted">
                      {t('console.admin.common.maskedNote')}
                    </p>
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
                        else void openDetail(rider.id);
                      }}
                    />
                    {kycActions(rider.kycStatus).map((action) => (
                      <ActionButton
                        key={action}
                        danger={action === 'reject'}
                        disabled={action === 'approve' && blockers.length > 0}
                        title={
                          action === 'approve' && blockers.length > 0
                            ? t('console.admin.kyc.approveBlocked')
                            : undefined
                        }
                        label={t(
                          action === 'approve'
                            ? 'console.admin.kyc.approve'
                            : 'console.admin.kyc.reject',
                        )}
                        onClick={() => setDecision({ kind: 'kyc', action, rider })}
                      />
                    ))}
                  </div>
                  {blockers.length > 0 && kycActions(rider.kycStatus).includes('approve') ? (
                    <p className="mt-2 text-sm font-medium text-accent-700">
                      {t('console.admin.kyc.approveBlocked')}
                    </p>
                  ) : null}

                  {decision !== null &&
                  decision.kind === 'kyc' &&
                  decision.rider.id === rider.id ? (
                    <>
                      {decision.action === 'approve' && blockers.length > 0 ? (
                        <div
                          role="alert"
                          className="mt-3 rounded-lg border border-accent-600/40 bg-accent-50 px-4 py-3 text-sm text-accent-700"
                        >
                          <p className="font-semibold">{t('console.admin.kyc.blockersTitle')}</p>
                          <ul className="mt-1 list-disc pl-5">
                            {blockers.map((blocker) => (
                              <li key={blocker}>
                                {blocker === 'license_expired'
                                  ? t('console.admin.kyc.blockerLicenseExpired')
                                  : t(
                                      rider.missingRequiredDocuments.includes(
                                        blocker as AdminRiderDocument['docType'],
                                      )
                                        ? 'console.admin.kyc.blockerMissing'
                                        : 'console.admin.kyc.blockerRejected',
                                      { doc: t(`console.admin.kyc.docType.${blocker}`) },
                                    )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      <DecisionConfirm
                        title={t(
                          decision.action === 'approve'
                            ? 'console.admin.kyc.confirmApproveTitle'
                            : 'console.admin.kyc.confirmRejectTitle',
                          { name: rider.user.fullName },
                        )}
                        help={t(
                          decision.action === 'approve'
                            ? 'console.admin.kyc.confirmApproveHelp'
                            : 'console.admin.kyc.confirmRejectHelp',
                        )}
                        confirmLabel={t(
                          decision.action === 'approve'
                            ? 'console.admin.kyc.approve'
                            : 'console.admin.kyc.reject',
                        )}
                        danger={decision.action === 'reject'}
                        confirmDisabled={decision.action === 'approve' && blockers.length > 0}
                        reason={decision.action === 'reject' ? 'required' : 'optional'}
                        onConfirm={decide}
                        onCancel={() => setDecision(null)}
                      />
                    </>
                  ) : null}

                  {detailErrorFor === rider.id && !isDetail ? (
                    <div className="mt-4">
                      <ErrorState error={detailError} onRetry={() => void openDetail(rider.id)} />
                    </div>
                  ) : null}
                  {isDetail && detail !== null ? (
                    <div className="mt-4 space-y-3 border-t border-line pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="font-bold">{t('console.admin.kyc.documentsTitle')}</h3>
                        <button
                          type="button"
                          className={secondaryButtonClassName}
                          onClick={() => void openDetail(rider.id)}
                        >
                          {t('console.admin.kyc.refreshDocuments')}
                        </button>
                      </div>
                      <p className="max-w-prose text-sm text-ink-muted">
                        {t('console.admin.kyc.documentsHelp')}
                      </p>
                      <ErrorState error={detailError} onRetry={() => void openDetail(rider.id)} />
                      {detail.documents.length === 0 ? (
                        <p className="text-sm text-ink-muted">
                          {t('console.admin.kyc.noDocuments')}
                        </p>
                      ) : null}
                      <ul className="grid gap-3 sm:grid-cols-2">
                        {detail.documents.map((doc) => (
                          <li
                            key={doc.docType}
                            className="rounded-2xl border border-line bg-surface-muted/60 p-4"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <p className="font-semibold">
                                {t(`console.admin.kyc.docType.${doc.docType}`)}
                              </p>
                              <StatusBadge
                                tone={
                                  doc.status === 'approved'
                                    ? 'ok'
                                    : doc.status === 'rejected'
                                      ? 'danger'
                                      : 'warn'
                                }
                              >
                                {t(`console.admin.kyc.docStatus.${doc.status}`)}
                              </StatusBadge>
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-3">
                              {signedUrlUsable(doc) && doc.signedUrl !== null ? (
                                <a
                                  href={doc.signedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-brand-700 underline"
                                >
                                  {t('console.admin.kyc.viewDocument')}
                                </a>
                              ) : (
                                <span className="text-sm text-ink-muted">
                                  {t('console.admin.kyc.documentUnavailable')}
                                </span>
                              )}
                              {doc.signedUrlExpiresAt !== null ? (
                                <span className="text-xs text-ink-muted">
                                  {t('console.admin.kyc.documentExpires', {
                                    time: fmt.timestamp(doc.signedUrlExpiresAt),
                                  })}
                                </span>
                              ) : null}
                              {documentReviewActions(doc.status).map((status) => (
                                <ActionButton
                                  key={status}
                                  danger={status === 'rejected'}
                                  label={t(
                                    status === 'approved'
                                      ? 'console.admin.kyc.approveDoc'
                                      : 'console.admin.kyc.rejectDoc',
                                  )}
                                  onClick={() =>
                                    setDecision({ kind: 'document', status, rider, doc })
                                  }
                                />
                              ))}
                            </div>
                            {decision !== null &&
                            decision.kind === 'document' &&
                            decision.rider.id === rider.id &&
                            decision.doc.docType === doc.docType ? (
                              <DecisionConfirm
                                title={t(
                                  decision.status === 'approved'
                                    ? 'console.admin.kyc.confirmDocApproveTitle'
                                    : 'console.admin.kyc.confirmDocRejectTitle',
                                )}
                                help={t(
                                  decision.status === 'approved'
                                    ? 'console.admin.kyc.confirmDocApproveHelp'
                                    : 'console.admin.kyc.confirmDocRejectHelp',
                                )}
                                confirmLabel={t(
                                  decision.status === 'approved'
                                    ? 'console.admin.kyc.approveDoc'
                                    : 'console.admin.kyc.rejectDoc',
                                )}
                                danger={decision.status === 'rejected'}
                                reason="optional"
                                onConfirm={decide}
                                onCancel={() => setDecision(null)}
                              />
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <RiderCommissionEditor
                        key={`${rider.id}-${rider.riderCommissionRate}-${rider.perDeliveryBonus}`}
                        rider={rider}
                        onSaved={async (message) => {
                          setSavedMessage(message);
                          await reload();
                        }}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </div>
      ) : null}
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
