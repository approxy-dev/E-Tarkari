import { ApiClientError } from '@etarkari/shared/api-types';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../../src/components/customer-header';
import { Text } from '../../../src/components/text';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { Card, CardTitle, MoneyRow } from '../../../src/components/checkout-ui';
import { PackageTimelineCard } from '../../../src/components/commerce-ui';
import { ErrorState, LoadingState } from '../../../src/components/discovery-ui';
import {
  CancelPanel,
  ReorderPanel,
  ReportIssuePanel,
  ReturnPanel,
  ReturnsList,
  ReviewPanel,
  statusTone,
  Timeline,
  TrackingCard,
} from '../../../src/components/orders-ui';
import { Badge } from '../../../src/components/discovery-ui';
import { PayOnlinePanel } from '../../../src/components/online-payment-ui';
import { InfoBanner, SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { moneyIsZero } from '../../../src/lib/checkout';
import { formatCardMoney, formatQuantityLabel, localizedName } from '../../../src/lib/discovery';
import { renderApiError, type RenderedApiError } from '../../../src/lib/errors';
import {
  formatOrderDate,
  formatOrderNumber,
  isActiveStatus,
  moneyNonZero,
  paidByMethodRows,
  pollDelayMs,
  reviewForOrder,
  shouldPoll,
  type OrderDetail,
  type OrderTracking,
  type ReturnDetail,
  type Review,
} from '../../../src/lib/orders';
import { readCache } from '../../../src/lib/offline';
import { isOnlineMethod } from '../../../src/lib/online-payment';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * Order detail + tracking (T10.04): snapshot lines with fulfilled
 * quantities, money breakdown with payment summary and refunds,
 * delivery snapshot, status timeline, live tracking (ETA, rider
 * card/pin as the API exposes them), and the cancel / reorder /
 * review / return actions.
 *
 * Polling follows ADR 0022 like web T8.06: detail and tracking
 * revalidate with `If-None-Match` (304 = nothing changed, keep
 * what's on screen), 10s while a rider is moving / 20s earlier,
 * backoff on failure with Retry-After as a floor, paused while
 * the app is backgrounded and resumed with an immediate poll on
 * foreground. Terminal orders never poll. The delivery code is
 * never returned by these reads — while the order is active the
 * screen says it was shown once at placement.
 */
export default function OrderDetailScreen() {
  const { t, locale, sessionStatus } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const orderId = params.id;

  const [order, setOrder] = useState<OrderDetail | null>(
    () => readCache.get<OrderDetail>(`order|${orderId}`)?.data ?? null,
  );
  const [savedAtMs, setSavedAtMs] = useState<number | undefined>(
    () => readCache.get(`order|${orderId}`)?.storedAtMs,
  );
  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const [trackingError, setTrackingError] = useState(false);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [backgrounded, setBackgrounded] = useState(AppState.currentState !== 'active');
  const [returns, setReturns] = useState<ReturnDetail[]>([]);
  const [returnsState, setReturnsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [review, setReview] = useState<Review | null>(null);
  const [reviewState, setReviewState] = useState<'loading' | 'ready' | 'error'>('loading');

  const etags = useRef<{ detail: string | null; tracking: string | null }>({
    detail: null,
    tracking: null,
  });
  const orderRef = useRef<OrderDetail | null>(null);
  orderRef.current = order;

  /** One revalidation round; returns the failure flag + Retry-After. */
  const pollOnce = useCallback(async (): Promise<{
    failed: boolean;
    retryAfter: number | null;
    detailLoaded: boolean;
  }> => {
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
      }),
      api.requestWithMeta('getOrderTracking', {
        path: { id: orderId },
        headers: etags.current.tracking === null ? {} : { 'If-None-Match': etags.current.tracking },
      }),
    ]);
    if (detailResult.status === 'fulfilled') {
      const meta = detailResult.value;
      etags.current.detail = meta.headers.get('etag') ?? etags.current.detail;
      if (!meta.notModified && meta.body !== null) {
        detailLoaded = true;
        setOrder(meta.body);
        setSavedAtMs(undefined);
        // Saved for offline surfing; sanitizer strips any
        // delivery code before it touches disk (offline.ts).
        readCache.set(`order|${orderId}`, meta.body);
      }
      setLoadError(null);
    } else {
      noteFailure(detailResult.reason);
      if (orderRef.current === null) {
        setLoadError(renderApiError(detailResult.reason, locale));
      }
    }
    if (trackingResult.status === 'fulfilled') {
      const meta = trackingResult.value;
      etags.current.tracking = meta.headers.get('etag') ?? etags.current.tracking;
      if (!meta.notModified && meta.body !== null) setTracking(meta.body);
      setTrackingError(false);
    } else {
      noteFailure(trackingResult.reason);
      setTrackingError(true);
    }
    return { failed, retryAfter, detailLoaded };
  }, [locale, orderId]);

  const loadReturns = useCallback(async () => {
    setReturnsState('loading');
    try {
      const api = getApiClient();
      const mine: string[] = [];
      let cursor: string | null = null;
      // The customer returns list has no order filter; walk it
      // (100/page, five pages — web's bounded walk) and read the
      // details for this order. The API still judges eligibility
      // on submit.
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
    if (sessionStatus !== 'signed-in') return;
    etags.current = { detail: null, tracking: null };
    // Saved copy first: offline cold start surfs the order
    // instead of an error screen; poll revalidates underneath.
    const cached = readCache.get<OrderDetail>(`order|${orderId}`);
    setOrder(cached?.data ?? null);
    setSavedAtMs(cached?.storedAtMs);
    setTracking(null);
    setLoadError(null);
    void pollOnce();
  }, [pollOnce, sessionStatus]);

  // Adopt the saved order if cache hydration lands after mount.
  useEffect(
    () =>
      readCache.subscribe(() => {
        if (orderRef.current !== null) return;
        const cached = readCache.get<OrderDetail>(`order|${orderId}`);
        if (cached !== null) {
          setOrder(cached.data);
          setSavedAtMs(cached.storedAtMs);
          setLoadError(null);
        }
      }),
    [orderId],
  );

  // Ancillary sections once delivered (review/return panels).
  const status = order?.status;
  const ancillaryFor = useRef<string | null>(null);
  useEffect(() => {
    if (status !== 'delivered') return;
    if (ancillaryFor.current === orderId) return;
    ancillaryFor.current = orderId;
    void loadReturns();
    void loadReview();
  }, [status, orderId, loadReturns, loadReview]);

  // Polling loop while active and foregrounded.
  useEffect(() => {
    if (status === undefined || !isActiveStatus(status)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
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
      timer = setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      if (cancelled) return;
      if (
        !shouldPoll(orderRef.current?.status ?? 'delivered', AppState.currentState ?? 'background')
      ) {
        schedule(null);
        return;
      }
      const result = await pollOnce();
      if (cancelled) return;
      failures = result.failed ? failures + 1 : 0;
      schedule(result.retryAfter);
    };
    const subscription = AppState.addEventListener('change', (next) => {
      setBackgrounded(next !== 'active');
      if (next === 'active' && !cancelled) {
        if (timer !== undefined) clearTimeout(timer);
        void tick();
      }
    });
    setBackgrounded(AppState.currentState !== 'active');
    schedule(null);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      subscription.remove();
    };
  }, [status, pollOnce]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await pollOnce();
      if (orderRef.current?.status === 'delivered') {
        ancillaryFor.current = null;
        await Promise.allSettled([loadReturns(), loadReview()]);
        ancillaryFor.current = orderId;
      }
    } finally {
      setRefreshing(false);
    }
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (order === null) {
    return (
      <View style={styles.screen}>
        {loadError !== null ? (
          <ErrorState
            title={t('web.orders.detailErrorTitle')}
            error={loadError}
            onRetry={() => void pollOnce()}
          />
        ) : (
          <LoadingState label={t('web.orders.detailLoading')} />
        )}
        <View style={styles.body}>
          <SecondaryButton
            label={t('web.orders.backToOrders')}
            onPress={() => router.push('/(customer)/(tabs)/orders' as Href)}
          />
        </View>
      </View>
    );
  }

  const storeName = localizedName(order.store.nameEn, order.store.nameNe, locale);
  const summary = order.paymentSummary;
  const active = isActiveStatus(order.status);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
    >
      <CustomerHeader bleed={20} showBack />
      {savedAtMs !== undefined ? <SavedDataNote savedAtMs={savedAtMs} /> : null}
      <View style={styles.headerRow}>
        <Text style={styles.title} accessibilityRole="header">
          {t('web.orders.detailTitle', {
            orderNumber: formatOrderNumber(order.orderNumber, locale),
          })}
        </Text>
        <Badge label={t(`order.status.${order.status}`)} tone={statusTone(order.status)} />
      </View>
      <Text style={styles.note}>{t('web.orders.fromStore', { store: storeName })}</Text>
      <Text style={styles.note}>
        {t('web.orders.placedOn', { date: formatOrderDate(order.placedAt, locale) })}
      </Text>
      {order.scheduledFor !== null ? (
        <Text style={styles.note}>
          {t('web.orders.scheduledFor', { date: formatOrderDate(order.scheduledFor, locale) })}
        </Text>
      ) : null}
      <Text style={styles.note}>
        {t('web.orders.currentStatus', { status: t(`order.status.${order.status}`) })}
      </Text>
      {active ? (
        <Text style={styles.note}>
          {backgrounded ? t('mobile.liveUpdatesPaused') : t('mobile.liveUpdates')}
        </Text>
      ) : null}
      {order.cancellationReason !== null ? (
        <Text style={styles.note}>
          {t('web.orders.cancelledReason', { reason: order.cancellationReason })}
        </Text>
      ) : null}
      {active ? <InfoBanner message={t('web.checkout.deliveryCodeUnavailable')} /> : null}

      <PackageTimelineCard status={order.status} />

      <Timeline order={order} />

      {tracking !== null ? (
        <TrackingCard tracking={tracking} />
      ) : trackingError ? (
        <Card>
          <CardTitle title={t('web.orders.trackingTitle')} />
          <Text style={styles.note}>{t('web.orders.trackingError')}</Text>
          <SecondaryButton label={t('common.retry')} onPress={() => void pollOnce()} />
        </Card>
      ) : null}

      <Card>
        <CardTitle title={t('web.orders.itemsTitle')} />
        {order.items.map((item) => {
          const name = localizedName(item.productNameEn, item.productNameNe, locale);
          const variant = localizedName(item.variantNameEn, item.variantNameNe, locale);
          return (
            <View key={item.id} style={styles.block}>
              <MoneyRow
                label={`${name} · ${variant}`}
                value={formatCardMoney(item.lineTotal, locale)}
              />
              <Text style={styles.note}>
                {t('web.orders.quantityOrdered', {
                  quantity: formatQuantityLabel(item.quantity, item.unit, locale, t),
                })}
                {item.quantityFulfilled !== null
                  ? ` · ${t('web.orders.quantityFulfilled', {
                      quantity: formatQuantityLabel(item.quantityFulfilled, item.unit, locale, t),
                    })}`
                  : ''}
                {' · '}
                {t('web.orders.unitPrice', { price: formatCardMoney(item.unitPrice, locale) })}
              </Text>
              {!moneyIsZero(item.discountAmount) ? (
                <Text style={styles.note}>
                  {t('web.orders.lineDiscount', {
                    amount: formatCardMoney(item.discountAmount, locale),
                  })}
                </Text>
              ) : null}
            </View>
          );
        })}
      </Card>

      <Card>
        <CardTitle title={t('web.orders.moneyTitle')} />
        <MoneyRow label={t('order.subtotal')} value={formatCardMoney(order.subtotal, locale)} />
        {!moneyIsZero(order.discount) ? (
          <MoneyRow
            label={t('order.discount')}
            value={`−${formatCardMoney(order.discount, locale)}`}
          />
        ) : null}
        <MoneyRow
          label={t('order.deliveryFee')}
          value={formatCardMoney(order.deliveryFee, locale)}
        />
        {!moneyIsZero(order.deliveryDiscount) ? (
          <MoneyRow
            label={t('web.orders.deliveryDiscount')}
            value={`−${formatCardMoney(order.deliveryDiscount, locale)}`}
          />
        ) : null}
        {!moneyIsZero(order.taxTotal) ? (
          <MoneyRow label={t('order.tax')} value={formatCardMoney(order.taxTotal, locale)} />
        ) : null}
        {!moneyIsZero(order.packagingFee) ? (
          <MoneyRow
            label={t('order.packaging')}
            value={formatCardMoney(order.packagingFee, locale)}
          />
        ) : null}
        <MoneyRow label={t('order.total')} value={formatCardMoney(order.total, locale)} emphasis />
        {order.offerCode !== null ? (
          <Text style={styles.note}>{t('web.orders.offerCode', { code: order.offerCode })}</Text>
        ) : null}
        <MoneyRow label={t('web.orders.paymentMethodLabel')} value={t(`order.${summary.method}`)} />
        <MoneyRow
          label={t('web.orders.paymentStatusLabel')}
          value={t(`web.orders.paymentStatus.${summary.status}`)}
        />
        {moneyNonZero(summary.amountDue) ? (
          <MoneyRow
            label={t('web.orders.amountDue')}
            value={formatCardMoney(summary.amountDue, locale)}
            emphasis
          />
        ) : null}
        {moneyNonZero(summary.paidAmount) ? (
          <MoneyRow
            label={t('web.orders.paidAmount')}
            value={formatCardMoney(summary.paidAmount, locale)}
          />
        ) : null}
        {paidByMethodRows(summary).map((row) => (
          <MoneyRow
            key={row.method}
            label={t('web.orders.paidBy', { method: t(`order.${row.method}`) })}
            value={formatCardMoney(row.amount, locale)}
          />
        ))}
        {moneyNonZero(summary.refundedAmount) ? (
          <MoneyRow
            label={t('web.orders.refundedAmount')}
            value={formatCardMoney(summary.refundedAmount, locale)}
          />
        ) : null}
        {moneyNonZero(summary.pendingRefundAmount) ? (
          <MoneyRow
            label={t('web.orders.pendingRefund')}
            value={formatCardMoney(summary.pendingRefundAmount, locale)}
          />
        ) : null}
      </Card>

      {moneyNonZero(summary.amountDue) &&
      order.status !== 'cancelled' &&
      order.status !== 'rejected' &&
      order.status !== 'delivered' ? (
        <PayOnlinePanel
          orderId={order.id}
          preferredMethod={isOnlineMethod(summary.method) ? summary.method : null}
          showCodeWarning={false}
          onPaid={() => void refresh()}
        />
      ) : null}

      {order.refunds.length > 0 ? (
        <Card>
          <CardTitle title={t('web.orders.refundsTitle')} />
          {order.refunds.map((refund) => (
            <View key={refund.id} style={styles.block}>
              <Text style={styles.note}>
                {t('web.orders.refundLine', {
                  amount: formatCardMoney(refund.amount, locale),
                  destination: t(`web.orders.refundDestination.${refund.destination}`),
                  status: t(`web.orders.refundStatus.${refund.status}`),
                })}
              </Text>
              {refund.reason !== null ? (
                <Text style={styles.note}>
                  {t('web.orders.refundReason', { reason: refund.reason })}
                </Text>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        <CardTitle title={t('web.orders.deliveryTitle')} />
        <Text style={styles.note}>
          {t('web.orders.recipient')}: {order.delivery.recipientName} ·{' '}
          {order.delivery.recipientPhone}
        </Text>
        <Text style={styles.note}>
          {t('web.orders.address')}: {order.delivery.addressText}
        </Text>
        {order.delivery.instructions !== null ? (
          <Text style={styles.note}>
            {t('web.orders.instructions')}: {order.delivery.instructions}
          </Text>
        ) : null}
        <Text style={styles.note}>{t('web.orders.storePhone', { phone: order.store.phone })}</Text>
        <SecondaryButton
          label={t('web.store.callStore', { phone: order.store.phone })}
          onPress={() => void Linking.openURL(`tel:${order.store.phone}`).catch(() => undefined)}
        />
        <SecondaryButton
          label={t('web.orders.visitStore')}
          onPress={() => router.push(`/(customer)/store/${order.store.id}` as Href)}
        />
      </Card>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('web.orders.actionsTitle')}
      </Text>
      <CancelPanel
        order={order}
        onCancelled={() => {
          etags.current.detail = null;
          void pollOnce();
        }}
      />
      <ReorderPanel
        order={order}
        onViewCart={() => router.push('/(customer)/(tabs)/cart' as Href)}
      />
      <ReportIssuePanel order={order} />
      {order.status === 'delivered' ? (
        <>
          <ReviewPanel
            order={order}
            review={review}
            reviewState={reviewState}
            onReviewed={(created) => {
              setReview(created);
              setReviewState('ready');
            }}
          />
          <ReturnPanel
            order={order}
            returns={returns}
            returnsState={returnsState}
            onCreated={(created) =>
              setReturns((current) => [created, ...current.filter((ret) => ret.id !== created.id)])
            }
          />
          <ReturnsList
            returns={returns}
            returnsState={returnsState}
            onViewOrder={(id) => router.push(`/(customer)/order/${id}` as Href)}
          />
        </>
      ) : null}

      <SecondaryButton
        label={t('web.orders.backToOrders')}
        onPress={() => router.push('/(customer)/(tabs)/orders' as Href)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 16,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  title: { fontSize: 24, fontWeight: '800', color: theme.ink, letterSpacing: -0.4 },
  sectionTitle: { fontSize: 20, fontWeight: '700', color: theme.ink },
  note: { fontSize: 15, lineHeight: 21, color: theme.muted },
  block: { gap: 4 },
});
