'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@etarkari/shared/api-types';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { formatQuantityLabel } from '../lib/catalog';
import { formatCardMoney, formatDistanceValue, localizedName } from '../lib/discovery';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import {
  formatCoordinate,
  formatCount,
  formatOrderDate,
  isActiveStatus,
  moneyNonZero,
  paidByMethodRows,
  pollDelayMs,
  reviewForOrder,
  shouldPoll,
  timelineSteps,
  type OrderDetail as OrderDetailData,
  type OrderTracking,
  type ReturnDetail,
  type Review,
} from '../lib/orders';
import { isOnlineMethod } from '../lib/online-payment';
import { mapDeepLink, packageSteps } from '../lib/redesign';
import { PackageTimeline } from '@etarkari/ui/web';
import { EmptyState, SectionError } from './discovery-states';
import { useI18n } from './i18n-provider';
import { PayOnlinePanel } from './online-payment-panel';
import {
  CancelPanel,
  ReorderPanel,
  ReportPanel,
  ReturnPanel,
  ReturnsList,
  ReviewPanel,
} from './order-actions';
import { StatusBadge } from './orders-list';

/**
 * Order detail (T8.06): snapshot items, money breakdown with the
 * payment summary, the status timeline from history, delivery
 * snapshot, rider/tracking card (pin coordinates as text — no
 * map library), and the action panels.
 *
 * Live status: while the order is active the detail and tracking
 * reads revalidate on an interval with their weak ETags
 * (ADR 0022) — a 304 keeps the rendered copy, a 200 replaces it.
 * Polling pauses in a hidden tab, backs off on failures (honouring
 * Retry-After), aborts on unmount, and stops at a terminal status.
 * The delivery code is never shown here: it exists only in the
 * placement response (confirmation page, in memory).
 */

const cardClass = 'rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5';

export function OrderTimeline({ order }: { order: OrderDetailData }) {
  const { locale, t } = useI18n();
  const steps = timelineSteps(order);
  const pkg = packageSteps(order.status);
  const stepLabels = {
    confirmed: t('web.orders.stepConfirmed'),
    packed: t('web.orders.stepPacked'),
    pickedUp: t('web.orders.stepPickedUp'),
    outForDelivery: t('web.orders.stepOutForDelivery'),
    delivered: t('web.orders.stepDelivered'),
  } as const;
  return (
    <section aria-labelledby="order-timeline-title" className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="order-timeline-title" className="text-lg font-extrabold tracking-tight text-ink">
          {t('web.orders.deliveryProgress')}
        </h2>
        <StatusBadge status={order.status} />
      </div>
      {pkg !== null ? (
        <div className="mt-4">
          <PackageTimeline
            ariaLabel={t('web.orders.deliveryProgress')}
            steps={pkg.map((step) => ({
              label: stepLabels[step.key],
              state: step.state,
            }))}
          />
        </div>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {t('web.orders.currentStatus', { status: t(`order.status.${order.status}`) })}
      </p>
      {pkg === null ? (
        <ol className="mt-4 space-y-0">
          {steps.map((step, index) => (
            <li
              key={`${step.status}-${step.at ?? 'upcoming'}-${index}`}
              aria-current={step.state === 'current' ? 'step' : undefined}
              className="relative flex gap-3 pb-5 last:pb-0"
            >
              {index < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className={`absolute left-[7px] top-5 h-[calc(100%-16px)] w-0.5 ${
                    step.state === 'done' || step.state === 'current' ? 'bg-brand-500' : 'bg-line'
                  }`}
                />
              ) : null}
              <span
                aria-hidden="true"
                className={`relative z-10 mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${
                  step.state === 'current'
                    ? 'border-brand-600 bg-brand-600 ring-4 ring-brand-100'
                    : step.state === 'done'
                      ? 'border-brand-600 bg-brand-600'
                      : step.state === 'terminal'
                        ? order.status === 'delivered'
                          ? 'border-brand-600 bg-brand-600'
                          : 'border-danger-600 bg-danger-600'
                        : 'border-line bg-surface'
                }`}
              />
              <div>
                <p
                  className={step.state === 'upcoming' ? 'text-ink-muted' : 'font-medium text-ink'}
                >
                  {t(`order.status.${step.status}`)}
                  {step.state === 'current' ? (
                    <span className="sr-only"> — {t('web.orders.timelineCurrent')}</span>
                  ) : null}
                  {step.state === 'upcoming' ? (
                    <span className="sr-only"> — {t('web.orders.timelineUpcoming')}</span>
                  ) : null}
                </p>
                {step.at !== null ? (
                  <p className="text-sm text-ink-muted">{formatOrderDate(step.at, locale)}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {order.cancellationReason !== null ? (
        <p className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {t('web.orders.cancelledReason', { reason: order.cancellationReason })}
        </p>
      ) : null}
    </section>
  );
}

export function OrderItems({ order }: { order: OrderDetailData }) {
  const { locale, t } = useI18n();
  return (
    <section aria-labelledby="order-items-title" className={cardClass}>
      <h2 id="order-items-title" className="text-lg font-extrabold tracking-tight text-ink">
        {t('web.orders.itemsTitle')}
      </h2>
      <ul className="mt-3 divide-y divide-line">
        {order.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-3 py-3">
            <div>
              <p className="font-medium text-ink">
                {localizedName(item.productNameEn, item.productNameNe, locale)}
              </p>
              <p className="text-sm text-ink-muted">
                {localizedName(item.variantNameEn, item.variantNameNe, locale)}
                {' · '}
                {t('web.orders.quantityOrdered', {
                  quantity: formatQuantityLabel(item.quantity, item.unit, locale, t),
                })}
                {item.quantityFulfilled !== null && item.quantityFulfilled !== item.quantity
                  ? ` · ${t('web.orders.quantityFulfilled', {
                      quantity: formatQuantityLabel(item.quantityFulfilled, item.unit, locale, t),
                    })}`
                  : ''}
                {' · '}
                {t('web.orders.unitPrice', {
                  price: formatCardMoney(item.unitPrice, locale),
                })}
              </p>
              {moneyNonZero(item.discountAmount) ? (
                <p className="text-sm text-accent-700">
                  {t('web.orders.lineDiscount', {
                    amount: formatCardMoney(item.discountAmount, locale),
                  })}
                </p>
              ) : null}
            </div>
            <p className="shrink-0 font-medium text-ink">
              {formatCardMoney(item.lineTotal, locale)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MoneyRow({
  label,
  amount,
  strong = false,
  negative = false,
}: {
  label: string;
  amount: string;
  strong?: boolean;
  negative?: boolean;
}) {
  const { locale } = useI18n();
  return (
    <div className={`flex justify-between gap-3 py-1.5 ${strong ? 'text-lg font-bold' : ''}`}>
      <dt className={strong ? 'text-ink' : 'text-ink-muted'}>{label}</dt>
      <dd className="text-ink">
        {negative ? '− ' : ''}
        {formatCardMoney(amount, locale)}
      </dd>
    </div>
  );
}

export function MoneyBreakdown({ order }: { order: OrderDetailData }) {
  const { locale, t } = useI18n();
  const summary = order.paymentSummary;
  return (
    <section aria-labelledby="order-money-title" className={cardClass}>
      <h2 id="order-money-title" className="text-lg font-extrabold tracking-tight text-ink">
        {t('web.orders.moneyTitle')}
      </h2>
      <dl className="mt-3">
        <MoneyRow label={t('order.subtotal')} amount={order.subtotal} />
        {moneyNonZero(order.discount) ? (
          <MoneyRow label={t('order.discount')} amount={order.discount} negative />
        ) : null}
        <MoneyRow label={t('order.deliveryFee')} amount={order.deliveryFee} />
        {moneyNonZero(order.deliveryDiscount) ? (
          <MoneyRow
            label={t('web.orders.deliveryDiscount')}
            amount={order.deliveryDiscount}
            negative
          />
        ) : null}
        {moneyNonZero(order.packagingFee) ? (
          <MoneyRow label={t('order.packaging')} amount={order.packagingFee} />
        ) : null}
        {moneyNonZero(order.taxTotal) ? (
          <MoneyRow label={t('order.tax')} amount={order.taxTotal} />
        ) : null}
        <div className="border-t border-line">
          <MoneyRow label={t('order.total')} amount={order.total} strong />
        </div>
      </dl>
      {order.offerCode !== null ? (
        <p className="mt-1 text-sm text-ink-muted">
          {t('web.orders.offerCode', { code: order.offerCode })}
        </p>
      ) : null}

      <dl className="mt-4 border-t border-line pt-3">
        <div className="flex justify-between gap-3 py-1.5">
          <dt className="text-ink-muted">{t('web.orders.paymentMethodLabel')}</dt>
          <dd className="text-ink">{t(`order.${summary.method}`)}</dd>
        </div>
        <div className="flex justify-between gap-3 py-1.5">
          <dt className="text-ink-muted">{t('web.orders.paymentStatusLabel')}</dt>
          <dd className="text-ink">{t(`web.orders.paymentStatus.${summary.status}`)}</dd>
        </div>
        {moneyNonZero(summary.paidAmount) ? (
          <MoneyRow label={t('web.orders.paidAmount')} amount={summary.paidAmount} />
        ) : null}
        {paidByMethodRows(summary).map((row) => (
          <MoneyRow
            key={row.method}
            label={t('web.orders.paidBy', { method: t(`order.${row.method}`) })}
            amount={row.amount}
          />
        ))}
        {moneyNonZero(summary.refundedAmount) ? (
          <MoneyRow label={t('web.orders.refundedAmount')} amount={summary.refundedAmount} />
        ) : null}
        {moneyNonZero(summary.pendingRefundAmount) ? (
          <MoneyRow label={t('web.orders.pendingRefund')} amount={summary.pendingRefundAmount} />
        ) : null}
        {moneyNonZero(summary.amountDue) ? (
          <MoneyRow label={t('web.orders.amountDue')} amount={summary.amountDue} strong />
        ) : null}
      </dl>

      {order.refunds.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="font-medium text-ink">{t('web.orders.refundsTitle')}</h3>
          <ul className="mt-2 space-y-2 text-sm text-ink-muted">
            {order.refunds.map((refund) => (
              <li key={refund.id}>
                {t('web.orders.refundLine', {
                  amount: formatCardMoney(refund.amount, locale),
                  destination: t(`web.orders.refundDestination.${refund.destination}`),
                  status: t(`web.orders.refundStatus.${refund.status}`),
                })}
                {' · '}
                {formatOrderDate(refund.createdAt, locale)}
                {refund.reason !== null
                  ? ` · ${t('web.orders.refundReason', { reason: refund.reason })}`
                  : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function TrackingCard({
  tracking,
  error,
}: {
  tracking: OrderTracking | null;
  error: boolean;
}) {
  const { locale, t } = useI18n();
  if (tracking === null) {
    if (!error) return null;
    return (
      <section aria-label={t('web.orders.trackingTitle')} className={cardClass}>
        <p role="alert" className="text-ink">
          {t('web.orders.trackingError')}
        </p>
      </section>
    );
  }
  const rider = tracking.rider;
  if (!isActiveStatus(tracking.status) && rider === null) return null;
  return (
    <section aria-labelledby="order-tracking-title" className={cardClass}>
      <h2 id="order-tracking-title" className="text-lg font-extrabold tracking-tight text-ink">
        {t('web.orders.trackingTitle')}
      </h2>
      <div
        aria-hidden="true"
        className="relative mt-3 h-36 overflow-hidden rounded-2xl border border-line bg-brand-50 [background-image:linear-gradient(to_right,rgb(11_93_46/0.07)_1px,transparent_1px),linear-gradient(to_bottom,rgb(11_93_46/0.07)_1px,transparent_1px)] [background-size:28px_28px]"
      >
        <span className="absolute left-[12%] top-[62%] h-0.5 w-[68%] border-t-[3px] border-dashed border-brand-500" />
        <span className="absolute left-[10%] top-[58%] flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white shadow">
          {'⌂'}
        </span>
        <span className="absolute left-[48%] top-[38%] flex h-8 w-8 items-center justify-center rounded-full bg-accent-700 text-sm font-bold text-white shadow">
          {'●'}
        </span>
        <span className="absolute right-[12%] top-[30%] flex h-7 w-7 items-center justify-center rounded-full bg-danger-600 text-xs font-bold text-white shadow">
          {'⌖'}
        </span>
      </div>
      <p className="mt-2 text-ink" aria-live="polite">
        {tracking.eta !== null
          ? t('web.orders.eta', {
              min: formatCount(tracking.eta.minMinutes, locale),
              max: formatCount(tracking.eta.maxMinutes, locale),
            })
          : t('web.orders.etaUnknown')}
      </p>
      {rider !== null ? (
        <div className="mt-4 rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-600 text-lg font-extrabold text-white"
            >
              {rider.firstName.charAt(0)}
            </span>
            <div className="min-w-0">
              <h3 className="font-extrabold text-ink">{t('web.orders.riderTitle')}</h3>
              <p className="text-ink">
                {t('web.orders.riderName', { name: rider.firstName })}
                {' · '}
                {t(`web.orders.vehicle.${rider.vehicleType}`)}
              </p>
              <p className="text-sm text-ink-muted">
                {rider.ratingCount > 0
                  ? t('web.orders.riderRating', {
                      rating: localizeDigits(rider.ratingAvg, locale === 'ne'),
                      count: formatCount(rider.ratingCount, locale),
                    })
                  : t('web.orders.riderRatingNone')}
              </p>
            </div>
          </div>
          {rider.location !== null ? (
            <>
              <p className="mt-2 text-sm text-ink">
                {t('web.orders.riderPin', {
                  lat: formatCoordinate(rider.location.latitude, locale),
                  lng: formatCoordinate(rider.location.longitude, locale),
                })}
              </p>
              <p className="text-sm text-ink-muted">
                {rider.location.stale
                  ? t('web.orders.riderPinStale')
                  : t('web.orders.riderPinLive')}
                {rider.location.locationUpdatedAt !== null
                  ? ` ${t('web.orders.riderPinUpdated', {
                      date: formatOrderDate(rider.location.locationUpdatedAt, locale),
                    })}`
                  : ''}
              </p>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <a
          href={mapDeepLink(tracking.delivery.latitude, tracking.delivery.longitude)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center rounded-xl border border-brand-200 bg-brand-50 px-4 font-bold text-brand-800 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.orders.openInMaps')}
        </a>
        {rider?.location != null ? (
          <a
            href={mapDeepLink(rider.location.latitude, rider.location.longitude)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 font-bold text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.orders.riderAway')}
          </a>
        ) : null}
      </div>
      <p className="mt-4 rounded-2xl border border-dashed border-accent-200 bg-accent-50 p-4 text-center text-sm font-semibold text-accent-700">
        {t('web.orders.keepCodeReady')}
      </p>
      <p className="mt-3 text-sm text-ink-muted">
        {t('web.orders.storePin', {
          lat: formatCoordinate(tracking.store.latitude, locale),
          lng: formatCoordinate(tracking.store.longitude, locale),
        })}
        {' · '}
        {t('web.orders.deliveryPin', {
          lat: formatCoordinate(tracking.delivery.latitude, locale),
          lng: formatCoordinate(tracking.delivery.longitude, locale),
        })}
      </p>
    </section>
  );
}

export function DeliveryCard({ order }: { order: OrderDetailData }) {
  const { locale, t } = useI18n();
  const delivery = order.delivery;
  return (
    <section aria-labelledby="order-delivery-title" className={cardClass}>
      <h2 id="order-delivery-title" className="text-lg font-extrabold tracking-tight text-ink">
        {t('web.orders.deliveryTitle')}
      </h2>
      <dl className="mt-3 space-y-2">
        <div>
          <dt className="text-sm text-ink-muted">{t('web.orders.recipient')}</dt>
          <dd className="text-ink">
            {delivery.recipientName}
            {' · '}
            {localizeDigits(delivery.recipientPhone, locale === 'ne')}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-ink-muted">{t('web.orders.address')}</dt>
          <dd className="text-ink">{delivery.addressText}</dd>
        </div>
        {delivery.instructions !== null && delivery.instructions !== '' ? (
          <div>
            <dt className="text-sm text-ink-muted">{t('web.orders.instructions')}</dt>
            <dd className="text-ink">{delivery.instructions}</dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-3 text-sm text-ink-muted">
        {t('web.orders.deliveryPin', {
          lat: formatCoordinate(delivery.latitude, locale),
          lng: formatCoordinate(delivery.longitude, locale),
        })}
        {delivery.distanceM !== null
          ? ` · ${t('web.orders.distance', {
              value: formatDistanceValue(delivery.distanceM, locale, t),
            })}`
          : ''}
      </p>
    </section>
  );
}

// ---- page ---------------------------------------------------------------------------------

type LoadState = 'loading' | 'ready' | 'error';

export function OrderDetailPage({ orderId }: { orderId: string }) {
  const { locale, t } = useI18n();
  const [order, setOrder] = useState<OrderDetailData | null>(null);
  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const [trackingError, setTrackingError] = useState(false);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [hidden, setHidden] = useState(false);
  const [returns, setReturns] = useState<ReturnDetail[]>([]);
  const [returnsState, setReturnsState] = useState<LoadState>('loading');
  const [review, setReview] = useState<Review | null>(null);
  const [reviewState, setReviewState] = useState<LoadState>('loading');

  const etags = useRef<{ detail: string | null; tracking: string | null }>({
    detail: null,
    tracking: null,
  });
  const orderRef = useRef<OrderDetailData | null>(null);
  orderRef.current = order;

  /** One revalidation round; returns the failure count delta + Retry-After. */
  const pollOnce = useCallback(
    async (
      signal: AbortSignal,
    ): Promise<{ failed: boolean; retryAfter: number | null; detailLoaded: boolean }> => {
      const api = getApiClient();
      let failed = false;
      let retryAfter: number | null = null;
      let detailLoaded = false;
      const noteFailure = (caught: unknown) => {
        failed = true;
        if (caught instanceof ApiClientError && caught.retryAfterSeconds !== null) {
          retryAfter = caught.retryAfterSeconds;
        }
      };
      const [detailResult, trackingResult] = await Promise.allSettled([
        api.requestWithMeta('getOrder', {
          path: { id: orderId },
          headers: etags.current.detail === null ? {} : { 'If-None-Match': etags.current.detail },
          signal,
        }),
        api.requestWithMeta('getOrderTracking', {
          path: { id: orderId },
          headers:
            etags.current.tracking === null ? {} : { 'If-None-Match': etags.current.tracking },
          signal,
        }),
      ]);
      if (signal.aborted) return { failed: false, retryAfter: null, detailLoaded: false };
      if (detailResult.status === 'fulfilled') {
        const meta = detailResult.value;
        etags.current.detail = meta.headers.get('etag') ?? etags.current.detail;
        if (!meta.notModified && meta.body !== null) {
          detailLoaded = true;
          setOrder(meta.body);
        }
      } else if (!(
        detailResult.reason instanceof Error && detailResult.reason.name === 'AbortError'
      )) {
        noteFailure(detailResult.reason);
        if (orderRef.current === null) {
          setError(renderApiError(detailResult.reason, locale));
          setState('error');
        }
      }
      if (trackingResult.status === 'fulfilled') {
        const meta = trackingResult.value;
        etags.current.tracking = meta.headers.get('etag') ?? etags.current.tracking;
        if (!meta.notModified && meta.body !== null) setTracking(meta.body);
        setTrackingError(false);
      } else if (!(
        trackingResult.reason instanceof Error && trackingResult.reason.name === 'AbortError'
      )) {
        noteFailure(trackingResult.reason);
        setTrackingError(true);
      }
      return { failed, retryAfter, detailLoaded };
    },
    [locale, orderId],
  );

  const loadReturns = useCallback(async () => {
    setReturnsState('loading');
    try {
      const api = getApiClient();
      const mine: string[] = [];
      let cursor: string | null = null;
      // The customer returns list has no order filter; walk it
      // (100/page, five pages — the same bounded walk favorites
      // use) and read the details for this order. A customer with
      // >500 returns could miss an older claim here; the API still
      // judges eligibility on submit.
      for (let page = 0; page < 5; page += 1) {
        const result = await api.operations.listMyReturns({
          query: { limit: 100, ...(cursor === null ? {} : { cursor }) },
        });
        mine.push(
          ...result.items.filter((item) => item.orderId === orderId).map((item) => item.id),
        );
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      const details = await Promise.all(
        mine.map((id) => api.operations.getMyReturn({ path: { id } })),
      );
      details.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setReturns(details);
      setReturnsState('ready');
    } catch {
      setReturnsState('error');
    }
  }, [orderId]);

  const loadReview = useCallback(async () => {
    setReviewState('loading');
    try {
      const api = getApiClient();
      let cursor: string | null = null;
      let found: Review | null = null;
      for (let page = 0; page < 5 && found === null; page += 1) {
        const result = await api.operations.listMyReviews({
          query: { limit: 100, ...(cursor === null ? {} : { cursor }) },
        });
        found = reviewForOrder(result.items, orderId);
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      setReview(found);
      setReviewState('ready');
    } catch {
      setReviewState('error');
    }
  }, [orderId]);

  // Initial load.
  useEffect(() => {
    const controller = new AbortController();
    etags.current = { detail: null, tracking: null };
    setState('loading');
    void pollOnce(controller.signal).then((result) => {
      if (!controller.signal.aborted && result.detailLoaded) setState('ready');
    });
    return () => controller.abort();
  }, [pollOnce]);

  // Ancillary sections once the order is known (and again when a
  // poll delivers it: review/return panels appear then).
  const status = order?.status;
  const ancillaryFor = useRef<string | null>(null);
  useEffect(() => {
    if (status === undefined) return;
    if (status !== 'delivered') return;
    if (ancillaryFor.current === orderId) return;
    ancillaryFor.current = orderId;
    void loadReturns();
    void loadReview();
  }, [status, orderId, loadReturns, loadReview]);

  // Polling loop while active.
  useEffect(() => {
    if (status === undefined || !isActiveStatus(status)) return;
    let cancelled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let failures = 0;

    const schedule = (retryAfter: number | null) => {
      if (cancelled) return;
      const current = orderRef.current;
      if (current === null) return;
      const delay = pollDelayMs({
        status: current.status,
        consecutiveFailures: failures,
        retryAfterSeconds: retryAfter,
      });
      if (delay === null) return;
      timer = window.setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      if (cancelled) return;
      if (!shouldPoll(orderRef.current?.status ?? 'delivered', document.visibilityState)) {
        schedule(null);
        return;
      }
      controller = new AbortController();
      const result = await pollOnce(controller.signal);
      if (cancelled) return;
      failures = result.failed ? failures + 1 : 0;
      schedule(result.retryAfter);
    };
    const onVisibility = () => {
      setHidden(document.visibilityState !== 'visible');
      if (document.visibilityState === 'visible' && !cancelled) {
        window.clearTimeout(timer);
        void tick();
      }
    };
    setHidden(document.visibilityState !== 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    schedule(null);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [status, pollOnce]);

  if (state === 'loading' || order === null) {
    if (state === 'error' && error !== null) {
      return (
        <div className="mx-auto max-w-4xl px-4 py-10">
          <SectionError
            title={t('web.orders.detailErrorTitle')}
            error={error}
            onRetry={() => window.location.reload()}
          />
          <Link
            href={localePath(locale, '/orders')}
            className="mt-4 inline-block font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t('web.orders.backToOrders')}
          </Link>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-4xl px-4 py-16" role="status">
        <p className="text-ink-muted">{t('web.orders.detailLoading')}</p>
      </div>
    );
  }

  const storeName = localizedName(order.store.nameEn, order.store.nameNe, locale);
  const orderNumber = localizeDigits(order.orderNumber, locale === 'ne');
  const active = isActiveStatus(order.status);

  return (
    <div className="mx-auto max-w-6xl px-3 py-6 sm:px-4 sm:py-8">
      <Link
        href={localePath(locale, '/orders')}
        className="text-sm font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t('web.orders.backToOrders')}
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
          {t('web.orders.packageOf', { index: 1, total: 1 })}
          {' · '}
          {t(`order.status.${order.status}`)}
        </h1>
        <StatusBadge status={order.status} />
      </div>
      <p className="mt-2 text-ink-muted">
        {t('web.orders.detailTitle', { orderNumber })}
        {' · '}
        {t('web.orders.fromStore', { store: storeName })}
        {' · '}
        {t('web.orders.placedOn', { date: formatOrderDate(order.placedAt, locale) })}
        {order.scheduledFor !== null
          ? ` · ${t('web.orders.scheduledFor', {
              date: formatOrderDate(order.scheduledFor, locale),
            })}`
          : ''}
      </p>
      <p className="mt-1 text-sm text-ink-muted">
        <Link
          href={localePath(locale, `/stores/${order.store.slug}`)}
          className="font-medium text-brand-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.orders.visitStore')}
        </Link>
        {' · '}
        {t('web.orders.storePhone', {
          phone: localizeDigits(order.store.phone, locale === 'ne'),
        })}
      </p>
      {active ? (
        <p role="status" className="mt-3 text-sm text-brand-900">
          {hidden ? t('web.orders.pollingPaused') : t('web.orders.liveUpdates')}
        </p>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <OrderTimeline order={order} />
        <TrackingCard tracking={tracking} error={trackingError} />
        <OrderItems order={order} />
        <div>
          <MoneyBreakdown order={order} />
          {moneyNonZero(order.paymentSummary.amountDue) &&
          order.status !== 'cancelled' &&
          order.status !== 'rejected' &&
          order.status !== 'delivered' ? (
            <PayOnlinePanel
              orderId={order.id}
              preferredMethod={
                isOnlineMethod(order.paymentSummary.method) ? order.paymentSummary.method : null
              }
              showCodeWarning={false}
            />
          ) : null}
        </div>
        <DeliveryCard order={order} />
        <div className="space-y-4">
          <ReorderPanel order={order} />
          <CancelPanel
            order={order}
            onCancelled={(updated) => {
              etags.current.detail = null;
              setOrder(updated);
            }}
          />
        </div>
      </div>

      <div className="mt-4 space-y-4">
        <ReviewPanel
          order={order}
          review={review}
          loadState={reviewState}
          onReviewed={(created) => {
            setReview(created);
            setReviewState('ready');
          }}
          onRetry={() => void loadReview()}
        />
        {order.status === 'delivered' ? (
          <>
            <ReturnPanel
              order={order}
              returns={returns}
              returnsState={returnsState}
              onCreated={(created) => {
                setReturns((current) => [created, ...current]);
                setReturnsState('ready');
              }}
            />
            <ReturnsList
              returns={returns}
              loadState={returnsState}
              onRetry={() => void loadReturns()}
            />
          </>
        ) : null}
        <ReportPanel order={order} />
      </div>

      {order.items.length === 0 ? (
        <div className="mt-4">
          <EmptyState title={t('web.orders.itemsTitle')} description={t('common.emptyState')} />
        </div>
      ) : null}
    </div>
  );
}
