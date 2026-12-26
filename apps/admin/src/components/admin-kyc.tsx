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
import { resolveImageUrl } from '../lib/default-images';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { ErrorState } from './states';
import { DecisionConfirm, FilterSelect, LoadMoreButton, useAdminSection } from './admin-shared';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';
import { SheetHeader, SheetPill } from './sheet-ui';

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
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState<Record<string, number>>({});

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

  const selectedRiderEarly =
    riders?.find((rider) => rider.id === selectedId) ?? riders?.[0] ?? null;
  useEffect(() => {
    if (selectedRiderEarly !== null && detail?.id !== selectedRiderEarly.id) {
      void openDetail(selectedRiderEarly.id);
    }
  }, [selectedRiderEarly?.id]);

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

  const selectedRider = selectedRiderEarly;
  const queueRiders = (riders ?? []).filter(
    (rider) => !flaggedOnly || rider.missingRequiredDocuments.length > 0,
  );
  const flaggedCount = (riders ?? []).filter(
    (rider) => rider.missingRequiredDocuments.length > 0,
  ).length;
  const checkKey = (name: string) => `${selectedRider?.id ?? ''}:${name}`;
  const allChecked = ['name', 'photo', 'vehicle'].every((name) => checks[checkKey(name)]);
  const nextPending = () => {
    if (riders === null || riders.length === 0) return;
    const index = riders.findIndex((rider) => rider.id === selectedRider?.id);
    const next = riders[(index + 1) % riders.length];
    if (next) {
      setSelectedId(next.id);
      setDecision(null);
    }
  };

  return (
    <div className="space-y-5">
      <SheetHeader
        title={t('console.nav.kyc')}
        actions={
          <>
            <div className="flex items-center gap-2">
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
            </div>
            <button type="button" onClick={nextPending} className="sheet-btn-primary">
              {t('console.sheet.nextPending')} →
            </button>
          </>
        }
      />
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {riders === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {riders !== null && riders.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          {t('console.admin.kyc.empty')}
        </p>
      ) : null}
      {riders !== null && riders.length > 0 && selectedRider !== null ? (
        <div className="grid items-start gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
          <div className="space-y-5">
            <section
              className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden"
              aria-label={t('console.sheet.queue')}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
                <h2 className="console-section-title">{t('console.sheet.queue')}</h2>
                <div
                  className="flex rounded-full bg-brand-cream p-1"
                  role="group"
                  aria-label={t('console.sheet.queue')}
                >
                  <button
                    type="button"
                    aria-pressed={!flaggedOnly}
                    onClick={() => setFlaggedOnly(false)}
                    className={`min-h-9 rounded-full px-3 py-1 text-sm font-semibold ${!flaggedOnly ? 'bg-white shadow-card' : 'text-ink-muted'}`}
                  >
                    {t('console.sheet.all')} ({fmt.digits(String(riders.length))})
                  </button>
                  <button
                    type="button"
                    aria-pressed={flaggedOnly}
                    onClick={() => setFlaggedOnly(true)}
                    className={`min-h-9 rounded-full px-3 py-1 text-sm font-semibold ${flaggedOnly ? 'bg-white shadow-card' : 'text-ink-muted'}`}
                  >
                    {t('console.sheet.flagged')} ({fmt.digits(String(flaggedCount))})
                  </button>
                </div>
              </div>
              <ul className="divide-y divide-line border-t border-line">
                {queueRiders.slice(0, 6).map((rider) => {
                  const selected = selectedRider.id === rider.id;
                  const flags = rider.missingRequiredDocuments.length;
                  return (
                    <li key={rider.id}>
                      <button
                        type="button"
                        aria-current={selected || undefined}
                        onClick={() => {
                          setSelectedId(rider.id);
                          setDecision(null);
                        }}
                        className={`flex min-h-11 w-full items-center gap-3 border-l-[3px] px-5 py-3.5 text-left transition ${
                          selected
                            ? 'border-brand-900 bg-brand-50/70'
                            : 'border-transparent hover:bg-surface-muted/70'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">
                            {rider.user.fullName}
                          </span>
                          <span className="block truncate text-sm text-ink-muted">
                            {t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)}
                            {' · '}
                            {fmt.timestamp(rider.createdAt)}
                          </span>
                        </span>
                        {flags > 0 ? (
                          <SheetPill tone="warn">
                            {flags === 1
                              ? t('console.sheet.flagCountOne')
                              : t('console.sheet.flagsCount', { count: fmt.digits(String(flags)) })}
                          </SheetPill>
                        ) : (
                          <span className="text-sm font-semibold text-brand-700">
                            {t('console.sheet.clear')}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="border-t border-line px-5 py-3.5 text-center text-xs font-medium text-ink-muted">
                {t('console.sheet.showingPending', {
                  shown: fmt.digits(String(Math.min(queueRiders.length, 6))),
                  total: fmt.digits(String(riders.length)),
                })}
              </p>
            </section>

            <section
              className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden"
              aria-label={t('console.sheet.riskChecks')}
            >
              <h2 className="console-section-title px-5 pb-3 pt-4">
                {t('console.sheet.riskChecks')}
              </h2>
              <ul className="divide-y divide-line border-t border-line">
                {selectedRider.missingRequiredDocuments.map((doc) => (
                  <li key={doc} className="flex items-center gap-3 px-5 py-3.5 text-sm">
                    <span aria-hidden="true" className="shrink-0 font-bold text-danger-700">
                      ⚠
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {t('console.sheet.missingDocCheck', {
                        doc: t(`console.admin.kyc.docType.${doc}`),
                      })}
                    </span>
                  </li>
                ))}
                {selectedRider.missingRequiredDocuments.length === 0 ? (
                  <li className="flex items-center gap-3 px-5 py-3.5 text-sm">
                    <span aria-hidden="true" className="font-bold text-brand-700">
                      ✓
                    </span>
                    <span className="flex-1">{t('console.sheet.documentsPresent')}</span>
                  </li>
                ) : null}
                <li className="flex items-center gap-3 px-5 py-3.5 text-sm">
                  <span aria-hidden="true" className="font-bold text-brand-700">
                    ✓
                  </span>
                  <span className="flex-1">
                    {t('console.sheet.licenceValid')} · {fmt.day(selectedRider.licenseExpiry)}
                  </span>
                </li>
              </ul>
            </section>
          </div>

          {(() => {
            const rider = selectedRider;
            const isDetail = detail !== null && detail.id === rider.id;
            const blockers = kycApprovalBlockers(
              rider,
              isDetail && detail !== null ? detail.documents : null,
            );
            const flags = rider.missingRequiredDocuments.length;
            const docByType = (type: string) =>
              isDetail ? detail?.documents.find((doc) => doc.docType === type) : undefined;
            const viewerDocs = [
              { type: 'license', label: t('console.admin.kyc.docType.license') },
              { type: 'selfie', label: t('console.admin.kyc.docType.selfie') },
            ];
            return (
              <article className="rounded-[18px] border border-line bg-surface shadow-card overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-4 pt-5">
                  <div className="min-w-0">
                    <h2 className="break-words text-[19px] font-bold tracking-[-0.01em]">
                      {rider.user.fullName}
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <MetaChip>
                        {t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)} ·{' '}
                        {rider.vehicleNumber}
                      </MetaChip>
                      <MetaChip>{fmt.digits(maskPhone(rider.user.phone))}</MetaChip>
                    </div>
                    {flags > 0 ? (
                      <p className="mt-2">
                        <SheetPill tone="warn">
                          {t('console.sheet.flagsNeedReview', { count: fmt.digits(String(flags)) })}
                        </SheetPill>
                      </p>
                    ) : (
                      <p className="mt-2">
                        <StatusBadge tone={KYC_TONES[rider.kycStatus]}>
                          {t(`console.admin.kyc.kycStatus.${rider.kycStatus}`)}
                        </StatusBadge>
                      </p>
                    )}
                  </div>
                  <div className="min-w-0 sm:text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        className="sheet-btn-secondary"
                        onClick={() => setDecision({ kind: 'kyc', action: 'reject', rider })}
                      >
                        {t('console.sheet.requestReupload')}
                      </button>
                      {kycActions(rider.kycStatus).includes('reject') ? (
                        <button
                          type="button"
                          className="sheet-btn-danger"
                          onClick={() => setDecision({ kind: 'kyc', action: 'reject', rider })}
                        >
                          {t('console.sheet.reject')}
                        </button>
                      ) : null}
                      {kycActions(rider.kycStatus).includes('approve') ? (
                        <button
                          type="button"
                          disabled={blockers.length > 0 || !allChecked}
                          title={
                            blockers.length > 0 ? t('console.admin.kyc.approveBlocked') : undefined
                          }
                          className="sheet-btn bg-brand-700 text-white hover:bg-brand-900 disabled:bg-[#9db8a6]"
                          onClick={() => setDecision({ kind: 'kyc', action: 'approve', rider })}
                        >
                          {blockers.length > 0 || !allChecked ? '🔒 ' : ''}
                          {t('console.sheet.approve')}
                        </button>
                      ) : null}
                    </div>
                    {kycActions(rider.kycStatus).includes('approve') &&
                    (blockers.length > 0 || !allChecked) ? (
                      <p className="mt-2 text-xs text-ink-muted">
                        {t('console.sheet.approvalLocked')}
                      </p>
                    ) : null}
                  </div>
                </div>

                {decision !== null && decision.kind === 'kyc' && decision.rider.id === rider.id ? (
                  <div className="border-t border-line px-5 py-4">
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
                  </div>
                ) : null}

                <div className="grid gap-5 border-t border-line px-5 py-5 md:grid-cols-2">
                  {viewerDocs.map(({ type, label }) => {
                    const doc = docByType(type);
                    const scale = zoom[`${rider.id}:${type}`] ?? 100;
                    return (
                      <figure key={type}>
                        <figcaption className="console-eyebrow">{label}</figcaption>
                        <div className="relative mt-2 flex h-56 items-center justify-center overflow-hidden rounded-[14px] border border-line bg-brand-cream sm:h-64">
                          {doc && signedUrlUsable(doc) && doc.signedUrl !== null ? (
                            // Signed KYC URL: short-lived, never stored; plain img by design.
                            <img
                              src={resolveImageUrl(doc.signedUrl ?? '') ?? undefined}
                              alt={label}
                              className="max-h-full max-w-full object-contain transition-transform"
                              style={{ transform: `scale(${scale / 100})` }}
                            />
                          ) : (
                            <p className="max-w-56 px-4 text-center text-sm text-ink-muted">
                              {t('console.sheet.noDocumentImage')}
                            </p>
                          )}
                          <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg bg-white px-2 py-1 shadow-card">
                            <button
                              type="button"
                              aria-label="-"
                              className="min-h-10 min-w-10 rounded-md hover:bg-surface-muted"
                              onClick={() =>
                                setZoom((current) => ({
                                  ...current,
                                  [`${rider.id}:${type}`]: Math.max(50, scale - 25),
                                }))
                              }
                            >
                              −
                            </button>
                            <span className="min-w-12 text-center text-sm font-medium">
                              {fmt.digits(String(scale))}%
                            </span>
                            <button
                              type="button"
                              aria-label="+"
                              className="min-h-10 min-w-10 rounded-md hover:bg-surface-muted"
                              onClick={() =>
                                setZoom((current) => ({
                                  ...current,
                                  [`${rider.id}:${type}`]: Math.min(200, scale + 25),
                                }))
                              }
                            >
                              +
                            </button>
                          </span>
                        </div>
                        {doc ? (
                          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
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
                            {documentReviewActions(doc.status).map((status) => (
                              <button
                                key={status}
                                type="button"
                                className="min-h-10 px-2 text-sm font-semibold text-brand-800 hover:underline"
                                onClick={() =>
                                  setDecision({ kind: 'document', status, rider, doc })
                                }
                              >
                                {t(
                                  status === 'approved'
                                    ? 'console.admin.kyc.approveDoc'
                                    : 'console.admin.kyc.rejectDoc',
                                )}
                              </button>
                            ))}
                          </p>
                        ) : null}
                        {decision !== null &&
                        decision.kind === 'document' &&
                        decision.rider.id === rider.id &&
                        decision.doc.docType === type ? (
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
                      </figure>
                    );
                  })}
                </div>

                <div className="grid gap-0 border-t border-line md:grid-cols-2">
                  <section className="px-5 py-5">
                    <h3 className="console-section-title">{t('console.sheet.submittedDetails')}</h3>
                    <dl className="mt-3 space-y-2.5 text-sm">
                      {[
                        [t('console.sheet.fullName'), rider.user.fullName],
                        [
                          t('console.sheet.vehicle'),
                          `${t(`console.admin.kyc.vehicleType.${rider.vehicleType}`)} · ${rider.vehicleNumber}`,
                        ],
                        [
                          t('console.sheet.licenceNo'),
                          rider.licenseNumberMasked ?? t('common.none'),
                        ],
                        [t('console.admin.kyc.address'), rider.addressText],
                        [t('console.sheet.submitted'), fmt.timestamp(rider.createdAt)],
                      ].map(([label, value]) => (
                        <div key={label} className="flex gap-4">
                          <dt className="w-24 shrink-0 text-ink-muted sm:w-28">{label}</dt>
                          <dd className="min-w-0 break-words font-medium">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {detailErrorFor === rider.id && !isDetail ? (
                      <div className="mt-3">
                        <ErrorState error={detailError} onRetry={() => void openDetail(rider.id)} />
                      </div>
                    ) : null}
                  </section>
                  <section className="border-line px-5 py-5 md:border-l">
                    <h3 className="console-section-title">{t('console.sheet.reviewChecklist')}</h3>
                    <div className="mt-3 space-y-2.5">
                      {(
                        [
                          ['name', t('console.sheet.checkName')],
                          ['photo', t('console.sheet.checkPhoto')],
                          ['vehicle', t('console.sheet.checkVehicle')],
                        ] as const
                      ).map(([name, label]) => (
                        <label
                          key={name}
                          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[14px] bg-brand-cream px-3 py-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(checks[checkKey(name)])}
                            onChange={(event) =>
                              setChecks((current) => ({
                                ...current,
                                [checkKey(name)]: event.target.checked,
                              }))
                            }
                            className="h-5 w-5 rounded accent-brand-700"
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    <label className="sr-only" htmlFor="kyc-note">
                      {t('console.sheet.notePlaceholder')}
                    </label>
                    <input
                      id="kyc-note"
                      placeholder={t('console.sheet.notePlaceholder')}
                      className={`${inputClassName} mt-3`}
                    />
                  </section>
                </div>
                {isDetail ? (
                  <div className="border-t border-line px-5 py-4">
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
          })()}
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
