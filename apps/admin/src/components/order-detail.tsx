'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import { formatQuantity } from '@etarkari/shared/quantity';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  ORDER_POLL_INTERVAL_MS,
  actionsForStatus,
  allItemsWeighed,
  canDecideOrders,
  canPerformAction,
  isTerminalOrderStatus,
  nextUnweighedItemId,
  shouldPoll,
  tolerancePctFor,
  unweighedCount,
  validateReason,
  maxFulfilledQuantity,
  validateWeighInput,
  type OrderDetailItem,
  type StoreOrderAction,
  type StoreOrderDetail,
} from '../lib/orders';
import { ErrorBanner, Field, inputClassName, secondaryButtonClassName } from './auth-shell';
import { useI18n } from './i18n-provider';
import { OrderStatusBadge, useOrderFormatters } from './orders-shared';
import { useSession } from './session-provider';
import { ErrorState, LoadingState } from './states';
import { SavedNote, useStoreSection } from './store-section';

/**
 * Order detail + packing bench (T9.04) on the T4.09 store routes.
 * Accept/reject (pending; reject is owner/manager with a required
 * reason shown to the customer), start preparing, weigh each line
 * (keyboard flow: Enter saves and advances to the next unweighed
 * line), then mark ready once every line is weighed. There is no
 * store cancel after acceptance in the API — the screen says so
 * instead of offering a button that would 409. The delivery code is
 * never returned by the API and never shown. Detail polls while the
 * order is live; weighing drafts are separate state, so a poll never
 * clobbers typing. Money/quantities are server decimal strings.
 */

export function OrderDetail({ orderId }: { orderId: string }) {
  const { store, panel } = useStoreSection('orders');
  if (panel !== null || store === null) return panel;
  return <OrderDetailInner key={store.id} storeId={store.id} orderId={orderId} />;
}

function OrderDetailInner({ storeId, orderId }: { storeId: string; orderId: string }) {
  const { locale, t } = useI18n();
  const fmt = useOrderFormatters();
  const { membership } = useSession();
  const [detail, setDetail] = useState<StoreOrderDetail | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [weighErrors, setWeighErrors] = useState<Record<string, string>>({});
  const [showReject, setShowReject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const detailRef = useRef<StoreOrderDetail | null>(null);
  detailRef.current = detail;

  const load = useCallback(async () => {
    try {
      const fresh = await getApiClient().operations.getStoreOrder({
        path: { id: storeId, orderId },
      });
      setDetail(fresh);
      setError(null);
    } catch (err) {
      setError(renderApiError(err, locale));
    }
  }, [storeId, orderId, locale]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      const current = detailRef.current;
      if (current !== null && isTerminalOrderStatus(current.status)) return;
      if (shouldPoll(document.visibilityState)) void load();
    }, ORDER_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const focusNextUnweighed = (updated: StoreOrderDetail, afterItemId: string) => {
    const nextId = nextUnweighedItemId(updated.items, afterItemId);
    if (nextId !== null) inputRefs.current.get(nextId)?.focus();
  };

  const weigh = async (item: OrderDetailItem) => {
    if (detail === null || busy) return;
    const raw = drafts[item.id] ?? formatQuantity(item.quantityFulfilled ?? item.quantity);
    const validated = validateWeighInput(raw, item.quantity, detail.paymentMethod);
    if (!validated.ok) {
      const message =
        validated.error === 'overTolerance'
          ? t('console.orders.weigh.validation.overTolerance', {
              max: fmt.digits(formatQuantity(validated.maxQuantity)),
              unit: t(`console.orders.units.${item.unit}`),
            })
          : t(`console.orders.weigh.validation.${validated.error}`);
      setWeighErrors((prev) => ({ ...prev, [item.id]: message }));
      return;
    }
    setBusy(true);
    try {
      const updated = await getApiClient().operations.weighStoreOrderItem({
        path: { id: storeId, orderId, itemId: item.id },
        body: { quantityFulfilled: validated.quantityFulfilled },
      });
      setDetail(updated);
      setWeighErrors((prev) => ({ ...prev, [item.id]: '' }));
      setSaved(true);
      setError(null);
      focusNextUnweighed(updated, item.id);
    } catch (err) {
      // Server refusal (e.g. tolerance tightened by an admin) is shown
      // on the line as well as in the banner.
      const rendered = renderApiError(err, locale);
      setError(rendered);
      setWeighErrors((prev) => ({ ...prev, [item.id]: rendered.message }));
    } finally {
      setBusy(false);
    }
  };

  const act = async (action: StoreOrderAction) => {
    if (detail === null || busy) return;
    setBusy(true);
    try {
      const api = getApiClient();
      const path = { id: storeId, orderId };
      const updated =
        action === 'accept'
          ? await api.operations.acceptStoreOrder({ path })
          : action === 'preparing'
            ? await api.operations.prepareStoreOrder({ path })
            : await api.operations.readyStoreOrder({ path });
      setDetail(updated);
      setSaved(true);
      setError(null);
    } catch (err) {
      setError(renderApiError(err, locale));
      void load();
    } finally {
      setBusy(false);
    }
  };

  const reject = async (event: FormEvent) => {
    event.preventDefault();
    if (detail === null || busy) return;
    const validated = validateReason(rejectReason);
    if (!validated.ok) {
      setRejectError(
        t(
          validated.error === 'required'
            ? 'console.orders.weigh.validation.reasonRequired'
            : 'console.orders.weigh.validation.reasonTooLong',
        ),
      );
      return;
    }
    setBusy(true);
    try {
      const updated = await getApiClient().operations.rejectStoreOrder({
        path: { id: storeId, orderId },
        body: { reason: validated.reason },
      });
      setDetail(updated);
      setShowReject(false);
      setSaved(true);
      setError(null);
    } catch (err) {
      setError(renderApiError(err, locale));
    } finally {
      setBusy(false);
    }
  };

  if (detail === null) {
    return (
      <div className="space-y-4">
        <Link
          href="/orders"
          className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
        >
          {t('console.orders.detail.backToQueue')}
        </Link>
        {error !== null ? (
          <ErrorState error={error} onRetry={() => void load()} />
        ) : (
          <LoadingState message={t('console.orders.detail.loading')} />
        )}
      </div>
    );
  }

  const actions = actionsForStatus(detail.status);
  const preparing = detail.status === 'preparing';
  const readyBlocked = preparing && !allItemsWeighed(detail.items);
  const tolerancePct = tolerancePctFor(detail.paymentMethod);

  const moneyRow = (label: string, amount: string, strong = false) => (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className={strong ? 'font-bold' : 'text-ink-muted'}>{label}</span>
      <span
        className={
          strong ? 'whitespace-nowrap font-bold text-accent-700' : 'whitespace-nowrap font-medium'
        }
      >
        {fmt.money(amount)}
      </span>
    </div>
  );

  return (
    <div className="space-y-5">
      <Link
        href="/orders"
        className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50"
      >
        {t('console.orders.detail.backToQueue')}
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="console-page-title">
          {t('console.orders.detail.title', { number: fmt.digits(detail.orderNumber) })}
        </h1>
        <OrderStatusBadge status={detail.status} />
        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
          {t(`console.orders.paymentMethod.${detail.paymentMethod}`)}
        </span>
        <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
          {t(`console.orders.paymentStatus.${detail.paymentStatus}`)}
        </span>
        <span className="ml-auto whitespace-nowrap text-xl font-extrabold text-accent-700">
          {fmt.money(detail.total)}
        </span>
      </header>
      <ErrorBanner error={error} />
      <SavedNote show={saved} message={t('console.orders.detail.saved')} />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="console-card p-4 sm:p-5 xl:col-start-2 xl:row-start-1">
          <h2 className="console-section-title">{t('console.orders.detail.customer')}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
              {detail.customerName}
            </span>
            <a
              href={`tel:${detail.customerPhone}`}
              className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink min-h-9 text-brand-800"
            >
              {fmt.digits(detail.customerPhone)}
            </a>
            {detail.delivery.distanceM !== null ? (
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                {t('console.orders.detail.distance', {
                  metres: fmt.digits(String(detail.delivery.distanceM)),
                })}
              </span>
            ) : null}
          </div>
          <p className="mt-2 break-words text-sm text-ink-muted">
            {t('console.orders.detail.deliveryTo')}: {detail.delivery.recipientName},{' '}
            {detail.delivery.addressText}
          </p>
          {detail.delivery.instructions !== null ? (
            <p className="mt-2 break-words rounded-[14px] bg-brand-cream px-3 py-2 text-sm text-ink">
              {t('console.orders.detail.instructions')}: {detail.delivery.instructions}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
              {t('console.orders.placedAt', { time: fmt.timestamp(detail.placedAt) })}
            </span>
            {detail.scheduledFor !== null ? (
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                {t('console.orders.scheduledFor', { time: fmt.timestamp(detail.scheduledFor) })}
              </span>
            ) : null}
          </div>
          {detail.cancellationReason !== null ? (
            <p className="mt-2 break-words rounded-[14px] bg-danger-50 px-3 py-2 text-sm font-medium text-danger-700">
              {t('console.orders.detail.cancellationReason')}: {detail.cancellationReason}
            </p>
          ) : null}
        </section>

        {actions.length > 0 ? (
          <section className="console-card p-4 sm:p-5 xl:col-start-1 xl:row-start-1">
            <div className="flex flex-wrap gap-2">
              {actions
                .filter((action) => action !== 'reject')
                .map((action) => (
                  <button
                    key={action}
                    type="button"
                    disabled={
                      busy ||
                      !canPerformAction(action, detail.status, membership) ||
                      (action === 'ready' && readyBlocked)
                    }
                    onClick={() => void act(action)}
                    className="sheet-btn-primary min-h-11"
                  >
                    {busy
                      ? t('console.orders.actions.working')
                      : t(`console.orders.actions.${action}`)}
                  </button>
                ))}
              {actions.includes('reject') && canDecideOrders(membership) && !showReject ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowReject(true)}
                  className="sheet-btn-danger min-h-11"
                >
                  {t('console.orders.actions.reject')}
                </button>
              ) : null}
            </div>
            {readyBlocked ? (
              <p className="mt-3">
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                  {t('console.orders.actions.readyBlocked', {
                    count: unweighedCount(detail.items),
                  })}
                </span>
              </p>
            ) : null}
            {showReject ? (
              <form onSubmit={(event) => void reject(event)} className="mt-4 space-y-3">
                <h2 className="font-bold">{t('console.orders.actions.rejectTitle')}</h2>
                <Field
                  id="reject-reason"
                  label={t('console.orders.actions.rejectReason')}
                  error={rejectError}
                >
                  <textarea
                    id="reject-reason"
                    value={rejectReason}
                    onChange={(event) => setRejectReason(event.target.value)}
                    className={inputClassName}
                    rows={3}
                    maxLength={600}
                    autoFocus
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="sheet-btn-danger min-h-11 border-danger-600 bg-danger-600 text-white hover:bg-danger-700"
                  >
                    {t('console.orders.actions.confirmReject')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowReject(false)}
                    className={secondaryButtonClassName}
                  >
                    {t('console.orders.actions.cancel')}
                  </button>
                </div>
              </form>
            ) : null}
          </section>
        ) : null}

        <section className="console-card p-4 sm:p-5 xl:col-start-1">
          <h2 className="console-section-title">
            {preparing ? t('console.orders.weigh.title') : t('console.orders.detail.items')}
          </h2>
          {preparing ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                {detail.paymentMethod === 'cod'
                  ? t('console.orders.weigh.toleranceCodShort', {
                      pct: fmt.digits(String(tolerancePct)),
                    })
                  : t('console.orders.weigh.tolerancePrepaidShort')}
              </span>
            </div>
          ) : null}
          <ul className="mt-4 divide-y divide-line">
            {detail.items.map((item) => {
              const name = `${pickLocalized(locale, item.productNameEn, item.productNameNe)} — ${pickLocalized(locale, item.variantNameEn, item.variantNameNe)}`;
              const draft =
                drafts[item.id] ?? formatQuantity(item.quantityFulfilled ?? item.quantity);
              const lineError = weighErrors[item.id];
              return (
                <li key={item.id} className="py-3">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="min-w-0 break-words font-medium">{name}</span>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-ink">
                      {t('console.orders.detail.ordered')}:{' '}
                      {fmt.quantityWithBase(item.quantity, item.unit)}
                    </span>
                    <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-accent-700">
                      {t('console.orders.detail.unitPrice')}: {fmt.money(item.unitPrice)}
                    </span>
                    <span className="ml-auto whitespace-nowrap font-bold text-accent-700">
                      {fmt.money(item.lineTotal)}
                    </span>
                  </div>
                  {preparing ? (
                    <form
                      className="mt-2 flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void weigh(item);
                      }}
                    >
                      <div className="min-w-0 flex-1 basis-48">
                        <Field
                          id={`weigh-${item.id}`}
                          label={t('console.orders.weigh.inputLabel', {
                            name,
                            unit: t(`console.orders.units.${item.unit}`),
                          })}
                          hint={
                            detail.paymentMethod === 'cod'
                              ? t('console.orders.weigh.toleranceCod', {
                                  pct: fmt.digits(String(tolerancePct)),
                                  max: fmt.digits(
                                    formatQuantity(
                                      maxFulfilledQuantity(item.quantity, detail.paymentMethod),
                                    ),
                                  ),
                                  unit: t(`console.orders.units.${item.unit}`),
                                })
                              : t('console.orders.weigh.tolerancePrepaid', {
                                  max: fmt.digits(formatQuantity(item.quantity)),
                                  unit: t(`console.orders.units.${item.unit}`),
                                })
                          }
                          error={lineError !== undefined && lineError !== '' ? lineError : null}
                        >
                          <input
                            id={`weigh-${item.id}`}
                            ref={(node) => {
                              if (node !== null) inputRefs.current.set(item.id, node);
                              else inputRefs.current.delete(item.id);
                            }}
                            value={draft}
                            onChange={(event) =>
                              setDrafts((prev) => ({ ...prev, [item.id]: event.target.value }))
                            }
                            inputMode="decimal"
                            autoComplete="off"
                            aria-invalid={lineError !== undefined && lineError !== ''}
                            className={inputClassName}
                          />
                        </Field>
                      </div>
                      <button type="submit" disabled={busy} className="sheet-btn-primary min-h-11">
                        {t('console.orders.weigh.save')}
                      </button>
                      <span className="text-sm text-ink-muted">
                        {item.quantityFulfilled !== null
                          ? `${t('console.orders.detail.packed')}: ${fmt.quantityWithBase(item.quantityFulfilled, item.unit)}`
                          : t('console.orders.detail.notWeighed')}
                      </span>
                    </form>
                  ) : (
                    <p className="mt-1 text-sm text-ink-muted">
                      {item.quantityFulfilled !== null
                        ? `${t('console.orders.detail.packed')}: ${fmt.quantityWithBase(item.quantityFulfilled, item.unit)}`
                        : t('console.orders.detail.notWeighed')}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <div className="grid gap-4 xl:col-start-2">
          <section className="console-card p-4 sm:p-5">
            <h2 className="console-section-title mb-2">{t('console.orders.detail.money')}</h2>
            {moneyRow(t('console.orders.detail.subtotal'), detail.subtotal)}
            {moneyRow(t('console.orders.detail.discount'), detail.discount)}
            {moneyRow(t('console.orders.detail.deliveryFee'), detail.deliveryFee)}
            {moneyRow(t('console.orders.detail.deliveryDiscount'), detail.deliveryDiscount)}
            {moneyRow(t('console.orders.detail.tax'), detail.taxTotal)}
            {moneyRow(t('console.orders.detail.packaging'), detail.packagingFee)}
            {moneyRow(t('console.orders.total'), detail.total, true)}
            {moneyRow(t('console.orders.detail.paidAmount'), detail.paymentSummary.paidAmount)}
            {moneyRow(
              t('console.orders.detail.refundedAmount'),
              detail.paymentSummary.refundedAmount,
            )}
            {moneyRow(
              t('console.orders.detail.pendingRefund'),
              detail.paymentSummary.pendingRefundAmount,
            )}
            {moneyRow(t('console.orders.detail.amountDue'), detail.paymentSummary.amountDue)}
            {detail.offerCode !== null ? (
              <p className="mt-2">
                <span className="inline-flex max-w-full items-center rounded-full border border-line bg-brand-cream px-2.5 py-1 text-xs font-semibold text-accent-700">
                  {t('console.orders.detail.offer', { code: detail.offerCode })}
                </span>
              </p>
            ) : null}
            {detail.refunds.length > 0 ? (
              <>
                <h3 className="mt-3 font-semibold">{t('console.orders.detail.refunds')}</h3>
                <ul className="mt-1 space-y-1 text-sm text-ink-muted">
                  {detail.refunds.map((refund) => (
                    <li key={refund.id} className="break-words">
                      {t('console.orders.detail.refundLine', {
                        amount: fmt.money(refund.amount),
                        method: t(`console.orders.paymentMethod.${refund.method}`),
                        status: t(`console.orders.refundStatus.${refund.status}`),
                      })}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
          <section className="console-card p-4 sm:p-5">
            <h2 className="console-section-title mb-2">{t('console.orders.detail.history')}</h2>
            <ol className="space-y-2 border-l border-line pl-4 text-sm text-ink-muted">
              {detail.statusHistory.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="relative">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-brand-500 ring-2 ring-white"
                  />
                  {entry.fromStatus === null
                    ? t('console.orders.detail.historyPlaced', { time: fmt.timestamp(entry.at) })
                    : t('console.orders.detail.historyLine', {
                        from: t(`console.orders.status.${entry.fromStatus}`),
                        to: t(`console.orders.status.${entry.toStatus}`),
                        time: fmt.timestamp(entry.at),
                      })}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
