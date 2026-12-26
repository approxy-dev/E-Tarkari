'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  RETURN_STATUSES,
  canPerformReturnAction,
  returnActionsForStatus,
  validateOptionalNote,
  validateReason,
  type ReturnDetail,
  type ReturnStatus,
  type ReturnSummary,
  type StoreReturnAction,
} from '../lib/orders';
import { Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useI18n } from './i18n-provider';
import { useOrderFormatters } from './orders-shared';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Returns review (T9.04) on the T5.06 store routes: oldest-first queue
 * with a status filter, inline detail (claimed lines, customer,
 * description), and the walk requested → approved → pickup/received →
 * completed, or rejected. Approve/reject/complete are owner/manager
 * money decisions (plain staff 403, mirrored); schedule-pickup/receive
 * are bench work for any member. Evidence photos download only for the
 * customer/admin, so the store sees the count, not the images.
 */

const STATUS_TONES: Record<ReturnStatus, 'ok' | 'warn' | 'danger' | 'muted'> = {
  requested: 'warn',
  approved: 'ok',
  rejected: 'danger',
  pickup_scheduled: 'muted',
  received: 'muted',
  completed: 'ok',
  cancelled: 'danger',
};

export function ReturnsReview({ storeId, storeName }: { storeId: string; storeName: string }) {
  const { locale, t } = useI18n();
  const fmt = useOrderFormatters();
  const { membership } = useSession();
  const [filter, setFilter] = useState<ReturnStatus | 'all'>('requested');
  const [returns, setReturns] = useState<ReturnSummary[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [detailError, setDetailError] = useState<RenderedApiError | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReturnDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const page = await getApiClient().operations.listStoreReturns({
        path: { id: storeId },
        query: { limit: 100, ...(filter === 'all' ? {} : { status: filter }) },
      });
      setReturns(page.items);
      setError(null);
    } catch (err) {
      setError(renderApiError(err, locale));
    }
  }, [storeId, filter, locale]);

  useEffect(() => {
    setReturns(null);
    void load();
  }, [load]);

  const open = async (returnId: string, force = false) => {
    if (!force && openId === returnId) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(returnId);
    setDetail(null);
    setNote('');
    setRejectReason('');
    setShowReject(false);
    setFieldError(null);
    setSaved(false);
    setDetailError(null);
    setDetailLoading(true);
    try {
      setDetail(
        await getApiClient().operations.getStoreReturn({ path: { id: storeId, returnId } }),
      );
    } catch (err) {
      setDetailError(renderApiError(err, locale));
    } finally {
      setDetailLoading(false);
    }
  };

  const act = async (action: StoreReturnAction) => {
    if (detail === null || busy) return;
    setFieldError(null);
    let body: { note?: string; reason?: string } | undefined;
    if (action === 'approve') {
      const validated = validateOptionalNote(note);
      if (!validated.ok) {
        setFieldError(t('console.orders.weigh.validation.noteTooLong'));
        return;
      }
      body = validated.note === undefined ? {} : { note: validated.note };
    } else if (action === 'reject') {
      const validated = validateReason(rejectReason);
      if (!validated.ok) {
        setFieldError(
          t(
            validated.error === 'required'
              ? 'console.orders.weigh.validation.reasonRequired'
              : 'console.orders.weigh.validation.reasonTooLong',
          ),
        );
        return;
      }
      body = { reason: validated.reason };
    }
    setBusy(true);
    try {
      const api = getApiClient();
      const path = { id: storeId, returnId: detail.id };
      const updated =
        action === 'approve'
          ? await api.operations.approveStoreReturn({ path, body: body ?? {} })
          : action === 'reject'
            ? await api.operations.rejectStoreReturn({ path, body: { reason: body?.reason ?? '' } })
            : action === 'schedule-pickup'
              ? await api.operations.scheduleStoreReturnPickup({ path })
              : action === 'receive'
                ? await api.operations.receiveStoreReturn({ path })
                : await api.operations.completeStoreReturn({ path });
      setDetail(updated);
      setShowReject(false);
      setSaved(true);
      setError(null);
      await load();
    } catch (err) {
      setError(renderApiError(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const chipClass = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-full px-3 py-1.5 text-sm font-medium transition ${
      active ? 'bg-brand-600 text-white' : 'border border-line bg-white text-ink hover:bg-brand-50'
    }`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="console-section-title">{t('console.returns.title')}</h2>
        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
          {storeName}
        </span>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('console.returns.title')}>
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={chipClass(filter === 'all')}
        >
          {t('console.returns.filterAll')}
        </button>
        {RETURN_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setFilter(status)}
            className={chipClass(filter === status)}
          >
            {t(`console.returns.status.${status}`)}
          </button>
        ))}
      </div>
      <ErrorState error={error} onRetry={() => void load()} />
      <SavedNote show={saved} message={t('console.returns.actions.saved')} />
      {returns === null ? (
        error === null ? (
          <LoadingState message={t('console.returns.loading')} />
        ) : null
      ) : returns.length === 0 ? (
        <EmptyState>{t('console.returns.empty')}</EmptyState>
      ) : (
        <ul className="space-y-2">
          {returns.map((item) => (
            <li key={item.id} className="console-card p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold">
                  {t('console.returns.orderNumber', { number: fmt.digits(item.orderNumber) })}
                </span>
                <StatusBadge tone={STATUS_TONES[item.status]}>
                  {t(`console.returns.status.${item.status}`)}
                </StatusBadge>
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {t(`console.returns.reason.${item.reason}`)}
                </span>
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {t(`console.returns.resolution.${item.resolution}`)}
                </span>
                <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                  {fmt.money(item.amount)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {item.customer.fullName}
                </span>
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {item.itemCount === 1
                    ? t('console.returns.itemsCountOne')
                    : t('console.returns.itemsCount', { count: item.itemCount })}
                </span>
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {fmt.timestamp(item.createdAt)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void open(item.id)}
                aria-expanded={openId === item.id}
                aria-label={t('console.returns.openReturn', { number: item.orderNumber })}
                className={`${secondaryButtonClassName} mt-3`}
              >
                {openId === item.id ? t('console.returns.closeReturn') : t('console.returns.title')}
              </button>
              {openId === item.id && detailLoading ? (
                <div className="mt-4">
                  <LoadingState message={t('console.returns.loading')} />
                </div>
              ) : null}
              {openId === item.id && detailError !== null ? (
                <div className="mt-4">
                  <ErrorState error={detailError} onRetry={() => void open(item.id, true)} />
                </div>
              ) : null}
              {openId === item.id && detail !== null && detail.id === item.id ? (
                <div className="mt-4 space-y-4 border-t border-line pt-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {detail.customer.fullName}
                    </span>
                    <a
                      href={`tel:${detail.customer.phone}`}
                      className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-9 text-brand-800"
                    >
                      {fmt.digits(detail.customer.phone)}
                    </a>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.returns.photosCount', { count: detail.photos.length })}
                    </span>
                  </div>
                  {detail.description !== null ? (
                    <p className="break-words rounded-[14px] bg-brand-cream px-3 py-2 text-sm text-ink">
                      {t('console.returns.description')}: {detail.description}
                    </p>
                  ) : null}
                  <ul className="space-y-1 text-sm">
                    {detail.items.map((line) => (
                      <li key={line.orderItemId} className="flex flex-wrap gap-x-3">
                        <span className="min-w-0 break-words font-medium">
                          {pickLocalized(locale, line.productNameEn, line.productNameNe)}
                          {' — '}
                          {pickLocalized(locale, line.variantNameEn, line.variantNameNe)}
                        </span>
                        <span className="text-ink-muted">
                          {t('console.returns.claimed')}:{' '}
                          {fmt.quantityWithBase(line.quantity, line.unit)}
                        </span>
                        <span className="text-ink-muted">
                          {t('console.returns.deliveredQty')}:{' '}
                          {fmt.quantityWithBase(line.quantityFulfilled, line.unit)}
                        </span>
                        <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                          {fmt.money(line.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {detail.reviewNote !== null ? (
                    <p className="break-words rounded-[14px] bg-brand-cream px-3 py-2 text-sm text-ink">
                      {t('console.returns.reviewNote')}: {detail.reviewNote}
                    </p>
                  ) : null}
                  <div className="space-y-3">
                    {returnActionsForStatus(detail.status).includes('approve') &&
                    canPerformReturnAction('approve', detail.status, membership) ? (
                      <Field
                        id="return-approve-note"
                        label={t('console.returns.actions.approveNote')}
                      >
                        <input
                          id="return-approve-note"
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          className={inputClassName}
                          maxLength={600}
                        />
                      </Field>
                    ) : null}
                    {showReject ? (
                      <Field
                        id="return-reject-reason"
                        label={t('console.returns.actions.rejectReason')}
                        error={fieldError}
                      >
                        <textarea
                          id="return-reject-reason"
                          value={rejectReason}
                          onChange={(event) => setRejectReason(event.target.value)}
                          className={inputClassName}
                          rows={3}
                          maxLength={600}
                        />
                      </Field>
                    ) : fieldError !== null ? (
                      <p role="alert" className="text-xs font-medium text-danger-700">
                        {fieldError}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {returnActionsForStatus(detail.status)
                        .filter((action) =>
                          canPerformReturnAction(action, detail.status, membership),
                        )
                        .map((action) =>
                          action === 'reject' && !showReject ? (
                            <button
                              key={action}
                              type="button"
                              disabled={busy}
                              onClick={() => setShowReject(true)}
                              className="sheet-btn-danger min-h-11"
                            >
                              {t('console.returns.actions.reject')}
                            </button>
                          ) : (
                            <button
                              key={action}
                              type="button"
                              disabled={busy}
                              onClick={() => void act(action)}
                              className={
                                action === 'reject'
                                  ? 'sheet-btn-danger min-h-11 border-danger-600 bg-danger-600 text-white hover:bg-danger-700'
                                  : 'sheet-btn-primary min-h-11'
                              }
                            >
                              {action === 'reject'
                                ? t('console.returns.actions.confirmReject')
                                : t(`console.returns.actions.${action}`)}
                            </button>
                          ),
                        )}
                      {showReject ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowReject(false)}
                          className={secondaryButtonClassName}
                        >
                          {t('console.returns.actions.cancel')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
