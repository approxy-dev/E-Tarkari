'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { apiBaseUrl, fetchWithSessionRefresh, getApiClient } from '../lib/api';
import { readCsrfToken } from '../lib/auth';
import { formatQuantityLabel } from '../lib/catalog';
import { formatCardMoney, localizedName } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import {
  CANCEL_REASON_KEYS,
  REPORT_CATEGORIES,
  RETURN_REASONS,
  RETURN_RESOLUTIONS,
  admittedResolutions,
  canCancel,
  formatCount,
  formatOrderDate,
  judgeCancelReason,
  judgeReport,
  judgeReturnForm,
  judgeReturnPhotos,
  judgeReview,
  returnEligibility,
  uploadPutTarget,
  type CancelReasonKey,
  type OrderDetail,
  type ReorderResponse,
  type ReportCategory,
  type ReturnDetail,
  type ReturnReason,
  type ReturnResolution,
  type Review,
} from '../lib/orders';
import { useCart } from './cart-provider';
import { primaryButtonClass, secondaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Order actions (T8.06): cancel with a reason, reorder into the
 * cart drawer (skip report when lines could not be added), the
 * review form, the return request with private photo upload
 * (grant → PUT bytes → confirm), the returns list, and
 * report-issue. Pure judgements live in `lib/orders`; these
 * components are layout + the API calls. Every failure renders
 * through the toast/error funnel, never raw exception text.
 */

const cardClass = 'rounded-xl border border-line bg-surface p-5 shadow-card';
const inputClass =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
const labelClass = 'block text-sm font-medium text-ink';

// ---- cancel ----------------------------------------------------------------------

export function CancelPanel({
  order,
  onCancelled,
}: {
  order: OrderDetail;
  onCancelled: (order: OrderDetail) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<CancelReasonKey | null>(null);
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groupId = useId();

  if (!canCancel(order.status)) return null;

  const submit = async () => {
    const reason = judgeCancelReason(choice, other, (key) => t(`web.orders.cancelReasons.${key}`));
    if (reason === null) {
      setError(t('web.orders.cancelReasonRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await getApiClient().operations.cancelOrder({
        path: { id: order.id },
        body: { reason },
      });
      toast.push(t('web.orders.cancelledToast'), 'success');
      onCancelled(updated);
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`${groupId}-title`} className={cardClass}>
      <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
        {t('web.orders.cancelTitle')}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{t('web.orders.cancelHint')}</p>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 rounded-lg border border-danger-600 px-4 py-2 font-medium text-danger-700 hover:bg-danger-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-700"
        >
          {t('web.orders.cancelButton')}
        </button>
      ) : (
        <div className="mt-4">
          <p className="font-medium text-ink">{t('web.orders.cancelConfirmTitle')}</p>
          <p className="mt-1 text-sm text-ink-muted">{t('web.orders.cancelConfirmHint')}</p>
          <fieldset className="mt-3">
            <legend className={labelClass}>{t('web.orders.cancelReasonLabel')}</legend>
            <div className="mt-2 space-y-2">
              {CANCEL_REASON_KEYS.map((key) => (
                <label key={key} className="flex items-center gap-2 text-ink">
                  <input
                    type="radio"
                    name={`${groupId}-reason`}
                    checked={choice === key}
                    onChange={() => setChoice(key)}
                    className="h-4 w-4 accent-brand-700"
                  />
                  {t(`web.orders.cancelReasons.${key}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {choice === 'other' ? (
            <div className="mt-3">
              <label htmlFor={`${groupId}-other`} className={labelClass}>
                {t('web.orders.cancelOtherLabel')}
              </label>
              <input
                id={`${groupId}-other`}
                value={other}
                maxLength={500}
                onChange={(event) => setOther(event.target.value)}
                placeholder={t('web.orders.cancelOtherPlaceholder')}
                className={`${inputClass} mt-1`}
              />
            </div>
          ) : null}
          {error !== null ? (
            <p role="alert" className="mt-2 text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit()}
              className="rounded-lg bg-danger-700 px-4 py-2 font-medium text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-700 disabled:opacity-60"
            >
              {busy ? t('web.orders.cancelling') : t('web.orders.cancelYes')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className={secondaryButtonClass}
            >
              {t('web.orders.cancelKeep')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---- reorder -----------------------------------------------------------------------

export function ReorderPanel({ order }: { order: OrderDetail }) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const { carts, refresh, openDrawer } = useCart();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReorderResponse | null>(null);

  const existingCart = carts.find(
    (cart) => cart.storeId === order.store.id && cart.items.length > 0,
  );

  const run = async () => {
    setBusy(true);
    try {
      const response = await getApiClient().operations.reorderOrder({ path: { id: order.id } });
      setResult(response);
      setConfirming(false);
      await refresh();
      if (response.addedItemCount > 0 && response.skippedItems.length === 0) {
        toast.push(
          response.addedItemCount === 1
            ? t('web.orders.reorderAddedOne')
            : t('web.orders.reorderAdded', {
                count: formatCount(response.addedItemCount, locale),
              }),
          'success',
        );
        openDrawer(order.store.id);
      }
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="order-actions-title" className={cardClass}>
      <h2 id="order-actions-title" className="mb-3 text-lg font-semibold text-brand-900">
        {t('web.orders.actionsTitle')}
      </h2>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => (existingCart ? setConfirming(true) : void run())}
          className={`${primaryButtonClass} disabled:opacity-60`}
        >
          {busy ? t('web.orders.reordering') : t('web.orders.reorderButton')}
        </button>
      </div>

      {confirming ? (
        <div className="mt-4 rounded-lg bg-brand-50 p-4">
          <p className="font-medium text-ink">{t('web.orders.reorderConfirmTitle')}</p>
          <p className="mt-1 text-sm text-ink-muted">{t('web.orders.reorderConfirmHint')}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run()}
              className={`${primaryButtonClass} disabled:opacity-60`}
            >
              {busy ? t('web.orders.reordering') : t('web.orders.reorderConfirmYes')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className={secondaryButtonClass}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      {result !== null ? (
        <div role="status" className="mt-4">
          <p className="text-ink">
            {result.addedItemCount > 0
              ? result.addedItemCount === 1
                ? t('web.orders.reorderAddedOne')
                : t('web.orders.reorderAdded', {
                    count: formatCount(result.addedItemCount, locale),
                  })
              : t('web.orders.reorderNoneAdded')}
          </p>
          {result.replacedExistingCart ? (
            <p className="mt-1 text-sm text-ink-muted">{t('web.orders.reorderReplaced')}</p>
          ) : null}
          {result.skippedItems.length > 0 ? (
            <>
              <p className="mt-3 font-medium text-ink">{t('web.orders.reorderSkippedTitle')}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-muted">
                {result.skippedItems.map((skipped) => (
                  <li key={skipped.variantId}>
                    {t('web.orders.reorderSkippedLine', {
                      name: localizedName(skipped.productNameEn, skipped.productNameNe, locale),
                      quantity: formatQuantityLabel(skipped.quantity, skipped.unit, locale, t),
                      reason: t(`web.orders.reorderSkipReason.${skipped.reason}`, {
                        available: formatQuantityLabel(
                          skipped.availableUnits,
                          skipped.unit,
                          locale,
                          t,
                        ),
                      }),
                    })}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {result.addedItemCount > 0 ? (
            <button
              type="button"
              onClick={() => openDrawer(order.store.id)}
              className={`${secondaryButtonClass} mt-3`}
            >
              {t('web.orders.reorderViewCart')}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// ---- review --------------------------------------------------------------------------

export function StarRating({
  legend,
  name,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const { locale, t } = useI18n();
  return (
    <fieldset>
      <legend className={labelClass}>{legend}</legend>
      <div className="mt-1 flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((stars) => (
          <label key={stars} className="cursor-pointer rounded p-1">
            <input
              type="radio"
              name={name}
              value={stars}
              checked={value === stars}
              onChange={() => onChange(stars)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={`text-3xl leading-none peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-700 ${
                value !== null && stars <= value ? 'text-accent-700' : 'text-neutral-500'
              }`}
            >
              {'★'}
            </span>
            <span className="sr-only">
              {stars === 1
                ? t('web.orders.starLabelOne')
                : t('web.orders.starLabel', { count: formatCount(stars, locale) })}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ReviewPanel({
  order,
  review,
  loadState,
  onReviewed,
  onRetry,
}: {
  order: OrderDetail;
  review: Review | null;
  loadState: 'loading' | 'ready' | 'error';
  onReviewed: (review: Review) => void;
  onRetry: () => void;
}) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const [storeRating, setStoreRating] = useState<number | null>(null);
  const [riderRating, setRiderRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groupId = useId();

  if (order.status !== 'delivered') return null;

  if (loadState === 'loading') {
    return (
      <section aria-label={t('web.orders.reviewTitle')} className={cardClass}>
        <p role="status" className="text-ink-muted">
          {t('common.loading')}
        </p>
      </section>
    );
  }
  if (loadState === 'error') {
    return (
      <section aria-label={t('web.orders.reviewTitle')} className={cardClass}>
        <p role="alert" className="text-ink">
          {t('web.orders.reviewLoadError')}
        </p>
        <button type="button" onClick={onRetry} className={`${secondaryButtonClass} mt-3`}>
          {t('common.retry')}
        </button>
      </section>
    );
  }
  if (review !== null) {
    return (
      <section aria-labelledby={`${groupId}-title`} className={cardClass}>
        <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
          {t('web.orders.reviewYours')}
        </h2>
        <p className="mt-2 text-ink">
          {t('web.orders.storeRatingLabel')}
          {': '}
          <span aria-hidden="true" className="text-accent-700">
            {'★'.repeat(review.storeRating ?? 0)}
          </span>{' '}
          {review.storeRating === 1
            ? t('web.orders.starLabelOne')
            : t('web.orders.starLabel', {
                count: formatCount(review.storeRating ?? 0, locale),
              })}
        </p>
        {review.riderRating !== null ? (
          <p className="mt-1 text-ink">
            {t('web.orders.riderRatingLabel')}
            {': '}
            <span aria-hidden="true" className="text-accent-700">
              {'★'.repeat(review.riderRating)}
            </span>{' '}
            {review.riderRating === 1
              ? t('web.orders.starLabelOne')
              : t('web.orders.starLabel', { count: formatCount(review.riderRating, locale) })}
          </p>
        ) : null}
        {review.comment !== null ? <p className="mt-2 text-ink">{review.comment}</p> : null}
        <p className="mt-2 text-sm text-ink-muted">
          {t('web.orders.reviewedOn', { date: formatOrderDate(review.createdAt, locale) })}
        </p>
      </section>
    );
  }

  const submit = async () => {
    const judgement = judgeReview({ storeRating, riderRating, comment });
    if (!judgement.ok || judgement.body === null) {
      setError(t(`web.orders.${judgement.errorKey ?? 'reviewStoreRequired'}`));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await getApiClient().operations.createReview({
        path: { id: order.id },
        body: judgement.body,
      });
      toast.push(t('web.orders.reviewThanks'), 'success');
      onReviewed(created);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      if (rendered.code === 'REVIEW_ALREADY_EXISTS') onRetry();
      toast.push(rendered.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`${groupId}-title`} className={cardClass}>
      <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
        {t('web.orders.reviewTitle')}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{t('web.orders.reviewHint')}</p>
      <div className="mt-4 space-y-4">
        <StarRating
          legend={t('web.orders.storeRatingLabel')}
          name={`${groupId}-store`}
          value={storeRating}
          onChange={setStoreRating}
        />
        <div>
          <StarRating
            legend={t('web.orders.riderRatingLabel')}
            name={`${groupId}-rider`}
            value={riderRating}
            onChange={setRiderRating}
          />
          {riderRating !== null ? (
            <button
              type="button"
              onClick={() => setRiderRating(null)}
              className="mt-1 text-sm font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.orders.clearRiderRating')}
            </button>
          ) : null}
        </div>
        <div>
          <label htmlFor={`${groupId}-comment`} className={labelClass}>
            {t('web.orders.commentLabel')}
          </label>
          <textarea
            id={`${groupId}-comment`}
            value={comment}
            maxLength={1000}
            rows={3}
            onChange={(event) => setComment(event.target.value)}
            placeholder={t('web.orders.commentPlaceholder')}
            className={`${inputClass} mt-1`}
          />
          <p className="mt-1 text-xs text-ink-muted">
            {t('web.orders.commentCount', { count: formatCount(comment.length, locale) })}
          </p>
        </div>
      </div>
      {error !== null ? (
        <p role="alert" className="mt-3 text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => void submit()}
        className={`${primaryButtonClass} mt-4 disabled:opacity-60`}
      >
        {busy ? t('web.orders.reviewSubmitting') : t('web.orders.reviewSubmit')}
      </button>
    </section>
  );
}

// ---- returns ---------------------------------------------------------------------------

/**
 * One photo through the upload flow (T3.02): grant, PUT the raw
 * bytes to the grant URL (session + CSRF only when the target is
 * the API itself — a presigned S3 URL is signed as-is), confirm.
 * The typed client is JSON-only, so the byte PUT is a direct
 * fetch; grant and confirm stay typed operations.
 */
export async function uploadReturnPhoto(file: File): Promise<string> {
  const api = getApiClient();
  const grant = await api.operations.createUpload({
    body: {
      purpose: 'return_photo',
      contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      sizeBytes: file.size,
    },
  });
  const target = uploadPutTarget(grant, apiBaseUrl());
  const headers: Record<string, string> = { ...grant.headers };
  if (target.withSession) {
    const csrf = readCsrfToken();
    if (csrf !== null) headers['X-CSRF-Token'] = csrf;
  }
  const put = await fetchWithSessionRefresh(target.url, {
    method: 'PUT',
    headers,
    body: file,
    credentials: target.withSession ? 'include' : 'omit',
  });
  if (!put.ok) {
    const body: unknown = await put.json().catch(() => null);
    throw body ?? new Error(`upload PUT ${put.status}`);
  }
  const confirmed = await api.operations.confirmUpload({ path: { id: grant.uploadId } });
  return confirmed.uploadId;
}

export function ReturnPanel({
  order,
  returns,
  returnsState,
  onCreated,
}: {
  order: OrderDetail;
  returns: readonly ReturnDetail[];
  returnsState: 'loading' | 'ready' | 'error';
  onCreated: (ret: ReturnDetail) => void;
}) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const groupId = useId();
  const [now] = useState(() => new Date());
  const eligibility = useMemo(() => returnEligibility(order, returns, now), [order, returns, now]);
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [reason, setReason] = useState<ReturnReason>('damaged');
  const [resolution, setResolution] = useState<ReturnResolution>('refund');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'idle' | 'uploading' | 'sending'>('idle');
  // Confirmed photo ids by file signature, so a retry after a
  // failed claim does not re-upload (or orphan duplicates).
  const uploaded = useRef(new Map<string, string>());

  if (order.status !== 'delivered') return null;
  if (returnsState !== 'ready') {
    // Eligibility depends on prior claims; offering the form
    // before they load could promise quantities already claimed.
    return (
      <section aria-labelledby={`${groupId}-title`} className={cardClass}>
        <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
          {t('web.orders.returnTitle')}
        </h2>
        <p role="status" className="mt-3 text-ink-muted">
          {returnsState === 'loading' ? t('common.loading') : t('web.orders.returnsLoadError')}
        </p>
      </section>
    );
  }
  const anyEligible = eligibility.some((entry) => entry.eligible);
  const chosenItems = eligibility
    .filter((entry) => selected.has(entry.item.id))
    .map((entry) => entry.item);
  const admitted = admittedResolutions(chosenItems);

  const toggle = (itemId: string, remaining: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Map(current);
      if (checked) next.set(itemId, remaining);
      else next.delete(itemId);
      return next;
    });
  };

  const submit = async () => {
    const judgement = judgeReturnForm({ eligibility, selected, resolution, description });
    if (!judgement.ok) {
      setError(t(`web.orders.${judgement.errorKey ?? 'returnNoItems'}`));
      return;
    }
    if (!judgeReturnPhotos(files)) {
      setError(t('web.orders.returnPhotoInvalid'));
      return;
    }
    setError(null);
    try {
      const photoUploadIds: string[] = [];
      if (files.length > 0) setBusy('uploading');
      for (const file of files) {
        const signature = `${file.name}:${file.size}:${file.lastModified}`;
        let uploadId = uploaded.current.get(signature);
        if (uploadId === undefined) {
          uploadId = await uploadReturnPhoto(file);
          uploaded.current.set(signature, uploadId);
        }
        photoUploadIds.push(uploadId);
      }
      setBusy('sending');
      const created = await getApiClient().operations.createReturn({
        path: { id: order.id },
        body: {
          items: judgement.items,
          reason,
          resolution,
          ...(description.trim() === '' ? {} : { description: description.trim() }),
          ...(photoUploadIds.length === 0 ? {} : { photoUploadIds }),
        },
      });
      toast.push(t('web.orders.returnSent'), 'success');
      setSelected(new Map());
      setDescription('');
      setFiles([]);
      uploaded.current.clear();
      onCreated(created);
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy('idle');
    }
  };

  return (
    <section aria-labelledby={`${groupId}-title`} className={cardClass}>
      <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
        {t('web.orders.returnTitle')}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{t('web.orders.returnHint')}</p>

      <ul className="mt-4 space-y-3">
        {eligibility.map((entry) => {
          const name = localizedName(entry.item.productNameEn, entry.item.productNameNe, locale);
          const variant = localizedName(entry.item.variantNameEn, entry.item.variantNameNe, locale);
          return (
            <li key={entry.item.id} className="rounded-lg border border-line p-3">
              {entry.eligible ? (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={selected.has(entry.item.id)}
                      onChange={(event) =>
                        toggle(entry.item.id, entry.remaining, event.target.checked)
                      }
                      aria-label={t('web.orders.returnSelectItem', { name })}
                      className="h-4 w-4 shrink-0 accent-brand-700"
                    />
                    <span>
                      <span className="font-medium">{name}</span>
                      <span className="block text-sm text-ink-muted">
                        {variant}
                        {' · '}
                        {t('web.orders.returnRemaining', {
                          quantity: formatQuantityLabel(
                            entry.remaining,
                            entry.item.unit,
                            locale,
                            t,
                          ),
                        })}
                        {entry.windowEndsAt !== null
                          ? ` · ${t('web.orders.returnEligibleUntil', {
                              date: formatOrderDate(entry.windowEndsAt, locale),
                            })}`
                          : ''}
                      </span>
                    </span>
                  </label>
                  {selected.has(entry.item.id) ? (
                    <div>
                      <label
                        htmlFor={`${groupId}-qty-${entry.item.id}`}
                        className="block text-xs font-medium text-ink-muted"
                      >
                        {t('web.orders.returnQuantityLabel', { name })}
                      </label>
                      <input
                        id={`${groupId}-qty-${entry.item.id}`}
                        inputMode="decimal"
                        value={selected.get(entry.item.id) ?? ''}
                        onChange={(event) =>
                          setSelected((current) =>
                            new Map(current).set(entry.item.id, event.target.value),
                          )
                        }
                        className="mt-1 w-28 rounded-lg border border-line bg-surface px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-ink-muted">
                  <span className="font-medium text-ink">{name}</span>
                  {' · '}
                  {entry.ineligibleReason === 'window_closed'
                    ? t('web.orders.returnIneligibleWindow')
                    : entry.ineligibleReason === 'fully_claimed'
                      ? t('web.orders.returnIneligibleClaimed')
                      : t('web.orders.returnIneligiblePolicy')}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {anyEligible ? (
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor={`${groupId}-reason`} className={labelClass}>
              {t('web.orders.returnReasonLabel')}
            </label>
            <select
              id={`${groupId}-reason`}
              value={reason}
              onChange={(event) => setReason(event.target.value as ReturnReason)}
              className={`${inputClass} mt-1`}
            >
              {RETURN_REASONS.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {t(`web.orders.returnReason.${candidate}`)}
                </option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend className={labelClass}>{t('web.orders.returnResolutionLabel')}</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {RETURN_RESOLUTIONS.map((candidate) => {
                const disabled = chosenItems.length > 0 && !admitted.includes(candidate);
                return (
                  <label
                    key={candidate}
                    className={`flex items-center gap-2 ${disabled ? 'text-ink-muted' : 'text-ink'}`}
                  >
                    <input
                      type="radio"
                      name={`${groupId}-resolution`}
                      checked={resolution === candidate}
                      disabled={disabled}
                      onChange={() => setResolution(candidate)}
                      className="h-4 w-4 accent-brand-700"
                    />
                    {t(`web.orders.returnResolution.${candidate}`)}
                  </label>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-ink-muted">{t('web.orders.returnResolutionHint')}</p>
          </fieldset>
          <div>
            <label htmlFor={`${groupId}-description`} className={labelClass}>
              {t('web.orders.returnDescriptionLabel')}
            </label>
            <textarea
              id={`${groupId}-description`}
              value={description}
              maxLength={1000}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('web.orders.returnDescriptionPlaceholder')}
              className={`${inputClass} mt-1`}
            />
          </div>
          <div>
            <label htmlFor={`${groupId}-photos`} className={labelClass}>
              {t('web.orders.returnPhotosLabel')}
            </label>
            <input
              id={`${groupId}-photos`}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(event) => setFiles([...(event.target.files ?? [])])}
              className="mt-1 block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-2 file:font-medium"
            />
            <p className="mt-1 text-xs text-ink-muted">{t('web.orders.returnPhotosHint')}</p>
            {files.length > 0 ? (
              <p className="mt-1 text-sm text-ink-muted">
                {files.length === 1
                  ? t('web.orders.returnPhotosCountOne')
                  : t('web.orders.returnPhotosCount', {
                      count: formatCount(files.length, locale),
                    })}
              </p>
            ) : null}
          </div>
          {error !== null ? (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={busy !== 'idle'}
            onClick={() => void submit()}
            className={`${primaryButtonClass} disabled:opacity-60`}
          >
            {busy === 'uploading'
              ? t('web.orders.returnUploading')
              : busy === 'sending'
                ? t('web.orders.returnSubmitting')
                : t('web.orders.returnSubmit')}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function ReturnsList({
  returns,
  loadState,
  onRetry,
}: {
  returns: readonly ReturnDetail[];
  loadState: 'loading' | 'ready' | 'error';
  onRetry: () => void;
}) {
  const { locale, t } = useI18n();
  const groupId = useId();
  return (
    <section aria-labelledby={`${groupId}-title`} className={cardClass}>
      <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
        {t('web.orders.returnsTitle')}
      </h2>
      {loadState === 'loading' ? (
        <p role="status" className="mt-3 text-ink-muted">
          {t('common.loading')}
        </p>
      ) : loadState === 'error' ? (
        <>
          <p role="alert" className="mt-3 text-ink">
            {t('web.orders.returnsLoadError')}
          </p>
          <button type="button" onClick={onRetry} className={`${secondaryButtonClass} mt-3`}>
            {t('common.retry')}
          </button>
        </>
      ) : returns.length === 0 ? (
        <p className="mt-3 text-ink-muted">{t('web.orders.returnsEmpty')}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {returns.map((ret) => (
            <li key={ret.id} className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-900">
                  {t(`web.orders.returnStatus.${ret.status}`)}
                </span>
                <span className="text-sm text-ink-muted">
                  {t('web.orders.returnRequestedOn', {
                    date: formatOrderDate(ret.createdAt, locale),
                  })}
                </span>
              </div>
              <p className="mt-2 font-medium text-ink">
                {t('web.orders.returnLine', {
                  amount: formatCardMoney(ret.amount, locale),
                  reason: t(`web.orders.returnReason.${ret.reason}`),
                  resolution: t(`web.orders.returnResolution.${ret.resolution}`),
                })}
              </p>
              <ul className="mt-1 list-disc pl-5 text-sm text-ink-muted">
                {ret.items.map((item) => (
                  <li key={item.orderItemId}>
                    {localizedName(item.productNameEn, item.productNameNe, locale)}
                    {' · '}
                    {formatQuantityLabel(item.quantity, item.unit, locale, t)}
                    {' · '}
                    {formatCardMoney(item.amount, locale)}
                  </li>
                ))}
              </ul>
              {ret.photos.length > 0 ? (
                <p className="mt-1 text-sm text-ink-muted">
                  {ret.photos.length === 1
                    ? t('web.orders.returnPhotosCountOne')
                    : t('web.orders.returnPhotosCount', {
                        count: formatCount(ret.photos.length, locale),
                      })}
                </p>
              ) : null}
              {ret.description !== null ? (
                <p className="mt-1 text-sm text-ink">{ret.description}</p>
              ) : null}
              {ret.reviewNote !== null ? (
                <p className="mt-1 text-sm text-ink-muted">
                  {t('web.orders.returnReviewNote', { note: ret.reviewNote })}
                </p>
              ) : null}
              {ret.replacementOrderId !== null ? (
                <Link
                  href={localePath(locale, `/orders/${ret.replacementOrderId}`)}
                  className="mt-2 inline-block text-sm font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {t('web.orders.viewReplacement')}
                  {ret.replacementOrderNumber !== null
                    ? ` · ${t('web.orders.returnReplacementOrder', {
                        orderNumber: localizeDigits(ret.replacementOrderNumber, locale === 'ne'),
                      })}`
                    : ''}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- report issue -------------------------------------------------------------------------

export function ReportPanel({ order }: { order: OrderDetail }) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const groupId = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ReportCategory>('quality');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ referenceId: string; deduplicated: boolean } | null>(null);
  const [supportPhone, setSupportPhone] = useState('');

  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.getAppSupport()
      .then((info) => {
        if (!cancelled) setSupportPhone(info.supportPhone);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async () => {
    const judged = judgeReport(description);
    if (judged === null) {
      setError(t('web.orders.reportDescriptionRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await getApiClient().operations.reportOrderIssue({
        path: { id: order.id },
        body: { category, description: judged },
      });
      setResult({ referenceId: response.referenceId, deduplicated: response.deduplicated });
      setDescription('');
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`${groupId}-title`} className={cardClass}>
      <h2 id={`${groupId}-title`} className="text-lg font-semibold text-brand-900">
        {t('web.orders.reportTitle')}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{t('web.orders.reportHint')}</p>
      {supportPhone !== '' ? (
        <p className="mt-1 text-sm text-ink-muted">
          <a
            href={`tel:${supportPhone}`}
            className="font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.orders.supportPhone', {
              phone: localizeDigits(supportPhone, locale === 'ne'),
            })}
          </a>
        </p>
      ) : null}
      {result !== null ? (
        <p role="status" className="mt-3 rounded-lg bg-brand-50 p-3 text-ink">
          {result.deduplicated
            ? t('web.orders.reportDuplicate', { referenceId: result.referenceId })
            : t('web.orders.reportSent', { referenceId: result.referenceId })}
        </p>
      ) : null}
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${secondaryButtonClass} mt-4`}
        >
          {t('web.orders.reportButton')}
        </button>
      ) : (
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor={`${groupId}-category`} className={labelClass}>
              {t('web.orders.reportCategoryLabel')}
            </label>
            <select
              id={`${groupId}-category`}
              value={category}
              onChange={(event) => setCategory(event.target.value as ReportCategory)}
              className={`${inputClass} mt-1`}
            >
              {REPORT_CATEGORIES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {t(`support.issueCategory.${candidate}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${groupId}-description`} className={labelClass}>
              {t('web.orders.reportDescriptionLabel')}
            </label>
            <textarea
              id={`${groupId}-description`}
              value={description}
              maxLength={1000}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('web.orders.reportDescriptionPlaceholder')}
              className={`${inputClass} mt-1`}
            />
            <p className="mt-1 text-xs text-ink-muted">{t('web.orders.reportWarning')}</p>
          </div>
          {error !== null ? (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit()}
              className={`${primaryButtonClass} disabled:opacity-60`}
            >
              {busy ? t('web.orders.reportSubmitting') : t('web.orders.reportSubmit')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className={secondaryButtonClass}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
