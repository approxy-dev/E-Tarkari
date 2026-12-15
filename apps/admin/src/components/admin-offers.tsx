'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { offerDecidable, optionalReasonBody } from '../lib/admin-ops';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  OFFER_APPROVALS,
  offerDiscountDescriptor,
  type Offer,
  type OfferApproval,
} from '../lib/store-money';
import { ErrorState } from './states';
import {
  ActionButton,
  AdminPageHeader,
  DecisionConfirm,
  FilterSelect,
  LoadMoreButton,
  useAdminSection,
} from './admin-shared';
import { useI18n } from './i18n-provider';
import { ApprovalBadge, useMoneyFormatters } from './money-shared';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Offer approval (T9.07 platform variant of /offers, on T4.06):
 * the approval queue oldest-first (`order=oldest`), filterable by
 * approval state and scope, with approve/reject decisions. Reasons
 * are optional in the API and recorded in the audit log; the store
 * sees a rejection without the reason (no field on the wire), which
 * the confirm copy states. Orange is reserved for the discount
 * figure, its offers/prices use.
 */

const PAGE_SIZE = 20;

type Decision = { kind: 'approve' | 'reject'; offer: Offer } | null;

export function AdminOffers() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { allowed, panel } = useAdminSection();
  const [approvalFilter, setApprovalFilter] = useState<'' | OfferApproval>('pending');
  const [scopeFilter, setScopeFilter] = useState<'' | 'platform' | 'store'>('');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      const page = await getApiClient().operations.listAdminOffers({
        query: {
          order: 'oldest',
          limit: PAGE_SIZE,
          ...(approvalFilter === '' ? {} : { approval: approvalFilter }),
          ...(scopeFilter === '' ? {} : { scope: scopeFilter }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      setNextCursor(page.nextCursor);
      setOffers((current) =>
        cursor === undefined || current === null ? page.items : [...current, ...page.items],
      );
    },
    [approvalFilter, scopeFilter],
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
    setOffers(null);
    setDecision(null);
    void reload();
  }, [reload]);

  if (!allowed) return panel;

  const discountText = (offer: Offer): string => {
    const descriptor = offerDiscountDescriptor(offer);
    const base =
      descriptor.type === 'percentage'
        ? t('console.offers.discount.percentage', { value: fmt.digits(descriptor.value) })
        : descriptor.type === 'fixed_amount'
          ? t('console.offers.discount.fixed_amount', { value: fmt.money(offer.discountValue) })
          : t('console.offers.discount.free_delivery');
    return descriptor.cap === null || offer.maxDiscountAmount === null
      ? base
      : `${base} (${t('console.offers.discount.cap', { amount: fmt.money(offer.maxDiscountAmount) })})`;
  };

  const decide = async (values: { reason: string }) => {
    if (decision === null) return;
    const api = getApiClient();
    if (decision.kind === 'approve') {
      await api.operations.approveStoreOffer({
        path: { id: decision.offer.id },
        body: optionalReasonBody(values.reason),
      });
      setSavedMessage(t('console.admin.offers.savedApproved'));
    } else {
      await api.operations.rejectStoreOffer({
        path: { id: decision.offer.id },
        body: optionalReasonBody(values.reason),
      });
      setSavedMessage(t('console.admin.offers.savedRejected'));
    }
    setDecision(null);
    await reload();
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        title={t('console.admin.offers.title')}
        subtitle={t('console.admin.offers.subtitle')}
      />
      <div className="flex flex-wrap items-center gap-4">
        <FilterSelect
          id="offer-approval-filter"
          label={t('console.offers.approvalFilter')}
          value={approvalFilter}
          options={[
            { value: '', label: t('console.offers.approvalAll') },
            ...OFFER_APPROVALS.map((approval) => ({
              value: approval,
              label: t(`console.offers.approval.${approval}`),
            })),
          ]}
          onChange={(value) => setApprovalFilter(value as '' | OfferApproval)}
        />
        <FilterSelect
          id="offer-scope-filter"
          label={t('console.admin.offers.scopeFilter')}
          value={scopeFilter}
          options={[
            { value: '', label: t('console.admin.common.filterAll') },
            { value: 'platform', label: t('console.admin.offers.scope.platform') },
            { value: 'store', label: t('console.admin.offers.scope.store') },
          ]}
          onChange={(value) => setScopeFilter(value as '' | 'platform' | 'store')}
        />
        <p className="text-sm text-ink-muted">{t('console.admin.common.oldestFirst')}</p>
      </div>
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      {offers === null && loadError === null ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.admin.common.loading')}
        </p>
      ) : null}
      {offers !== null && offers.length === 0 ? (
        <p className="rounded-[18px] border border-line bg-surface p-5 text-sm text-ink-muted shadow-card">
          {t('console.admin.offers.empty')}
        </p>
      ) : null}
      <ul className="space-y-3">
        {(offers ?? []).map((offer) => {
          const title = pickLocalized(locale, offer.titleEn, offer.titleNe);
          const description = pickLocalized(locale, offer.descriptionEn, offer.descriptionNe);
          return (
            <li
              key={offer.id}
              className="rounded-[18px] border border-line bg-surface p-5 shadow-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{title}</p>
                  <p className="mt-1 font-semibold text-accent-700">{discountText(offer)}</p>
                  {description !== null && description !== '' ? (
                    <p className="mt-1 max-w-prose text-sm text-ink-muted">{description}</p>
                  ) : null}
                  <p className="mt-1 text-sm text-ink-muted">
                    {t(`console.admin.offers.scope.${offer.scope}`)}
                    {' · '}
                    {t('console.admin.offers.fundedBy')}
                    {': '}
                    {t(`console.admin.offers.fundedByValue.${offer.fundedBy}`)}
                    {' · '}
                    {offer.code !== null
                      ? t('console.offers.codeLabel', { code: offer.code })
                      : t('console.offers.autoApplied')}
                    {' · '}
                    {t('console.offers.validWindow', {
                      from: fmt.timestamp(offer.startsAt),
                      to: fmt.timestamp(offer.endsAt),
                    })}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {t('console.offers.minOrder', { amount: fmt.money(offer.minOrderAmount) })}
                    {' · '}
                    {t('console.offers.usage', { used: fmt.digits(String(offer.usedCount)) })}
                    {offer.firstOrderOnly ? ` · ${t('console.offers.firstOrderOnly')}` : ''}
                  </p>
                  {!offer.isActive ? (
                    <p className="mt-1 text-sm font-medium text-accent-700">
                      {t('console.admin.offers.inactiveNote')}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs text-ink-muted">
                    {t('console.admin.common.createdAt', { time: fmt.timestamp(offer.createdAt) })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ApprovalBadge approval={offer.approval} />
                  <StatusBadge tone={offer.isActive ? 'ok' : 'muted'}>
                    {t(offer.isActive ? 'console.offers.active' : 'console.offers.inactive')}
                  </StatusBadge>
                </div>
              </div>
              {offerDecidable(offer.approval) ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  <ActionButton
                    label={t('console.admin.offers.approve')}
                    onClick={() => setDecision({ kind: 'approve', offer })}
                  />
                  <ActionButton
                    danger
                    label={t('console.admin.offers.reject')}
                    onClick={() => setDecision({ kind: 'reject', offer })}
                  />
                </div>
              ) : null}
              {decision !== null && decision.offer.id === offer.id ? (
                <DecisionConfirm
                  title={t(
                    decision.kind === 'approve'
                      ? 'console.admin.offers.confirmApproveTitle'
                      : 'console.admin.offers.confirmRejectTitle',
                    { title },
                  )}
                  help={t(
                    decision.kind === 'approve'
                      ? 'console.admin.offers.confirmApproveHelp'
                      : 'console.admin.offers.confirmRejectHelp',
                  )}
                  confirmLabel={t(
                    decision.kind === 'approve'
                      ? 'console.admin.offers.approve'
                      : 'console.admin.offers.reject',
                  )}
                  danger={decision.kind === 'reject'}
                  reason="optional"
                  onConfirm={decide}
                  onCancel={() => setDecision(null)}
                />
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
