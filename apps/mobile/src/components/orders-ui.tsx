import { useMemo, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { localizeDigits } from '@etarkari/shared/i18n';
import { judgeReportDescription, REPORT_CATEGORIES, type ReportCategory } from '../lib/account';
import { apiBaseUrl, getAccessToken, getApiClient, uploadTimeoutSignal } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import { formatCardMoney, formatQuantityLabel, localizedName } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import {
  admittedResolutions,
  canCancel,
  CANCEL_REASON_KEYS,
  formatCoordinate,
  formatCount,
  formatOrderDate,
  formatOrderNumber,
  isActiveStatus,
  judgeCancelReason,
  judgeReturnForm,
  judgeReturnPhotos,
  judgeReview,
  mapsUrl,
  RETURN_PHOTO_MAX_COUNT,
  RETURN_REASONS,
  RETURN_RESOLUTIONS,
  returnEligibility,
  timelineSteps,
  type CancelReasonKey,
  type CustomerOrderSummary,
  type OrderDetail,
  type OrderTracking,
  type ReturnDetail,
  type ReturnReason,
  type ReturnResolution,
  type Review,
  type TimelineStep,
} from '../lib/orders';
import type { PickedPhoto, UploadablePhoto } from '../lib/photo-picker';
import { photoSignature } from '../lib/photo-picker';
import { uploadReturnPhotoWith } from '../lib/return-photo-upload';
import { theme, TOUCH_TARGET } from '../lib/theme';
import { Card, CardTitle, CheckRow, OptionRow, TextField } from './checkout-ui';
import { Badge, Chip, Notice } from './discovery-ui';
import { StarIcon, RatingStars, TimelineMarker } from './icons';
import { InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Order building blocks (T10.04): list card, status timeline,
 * tracking card (ETA + rider as the API exposes them, external
 * maps links for pins), and the cancel / reorder / review /
 * return panels. Same rules as web T8.06; the delivery code never
 * appears here — detail explains it was shown once at placement.
 * Brand palette, ≥48dp targets, a11y on every control.
 */

export function statusTone(status: CustomerOrderSummary['status']): 'green' | 'orange' | 'muted' {
  if (status === 'delivered') return 'green';
  if (status === 'cancelled' || status === 'rejected') return 'muted';
  return 'orange';
}

export function OrderCard({
  order,
  onPress,
}: {
  order: CustomerOrderSummary;
  onPress: () => void;
}) {
  const { t, locale } = useApp();
  const storeName = localizedName(order.store.nameEn, order.store.nameNe, locale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('web.orders.detailTitle', {
        orderNumber: formatOrderNumber(order.orderNumber, locale),
      })}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.cardTitleRow}>
        <Text style={styles.cardTitle}>
          {t('web.orders.orderNumber', {
            orderNumber: formatOrderNumber(order.orderNumber, locale),
          })}
        </Text>
        <Badge label={t(`order.status.${order.status}`)} tone={statusTone(order.status)} />
      </View>
      <Text style={styles.cardLine}>{t('web.orders.fromStore', { store: storeName })}</Text>
      <Text style={styles.cardLine}>
        {t('web.orders.placedOn', { date: formatOrderDate(order.placedAt, locale) })} ·{' '}
        {order.itemCount === 1
          ? t('web.orders.itemCountOne')
          : t('web.orders.itemsCount', { count: formatCount(order.itemCount, locale) })}
      </Text>
      {order.scheduledFor !== null ? (
        <Text style={styles.cardLine}>
          {t('web.orders.scheduledFor', { date: formatOrderDate(order.scheduledFor, locale) })}
        </Text>
      ) : null}
      <Text style={styles.cardTotal}>{formatCardMoney(order.total, locale)}</Text>
    </Pressable>
  );
}

export function Timeline({ order }: { order: OrderDetail }) {
  const { t, locale } = useApp();
  const steps = timelineSteps(order);
  return (
    <Card>
      <CardTitle title={t('web.orders.timelineTitle')} />
      {steps.map((step, index) => (
        <TimelineRow key={`${step.status}-${index}`} step={step} locale={locale} />
      ))}
    </Card>
  );
}

function TimelineRow({ step, locale }: { step: TimelineStep; locale: 'en' | 'ne' }) {
  const { t } = useApp();
  return (
    <View style={styles.timelineRow}>
      <TimelineMarker state={step.state} color={theme.primary} mutedColor={theme.muted} />
      <View style={styles.timelineBody}>
        <Text
          style={[
            styles.timelineLabel,
            step.state === 'upcoming' && styles.timelineUpcoming,
            step.state === 'current' && styles.timelineCurrent,
          ]}
        >
          {t(`order.status.${step.status}`)}
          {step.state === 'current'
            ? ` · ${t('web.orders.timelineCurrent')}`
            : step.state === 'upcoming'
              ? ` · ${t('web.orders.timelineUpcoming')}`
              : ''}
        </Text>
        {step.at !== null ? (
          <Text style={styles.cardLine}>{formatOrderDate(step.at, locale)}</Text>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Tracking as the API exposes it: ETA range, rider card only
 * while the delivery is active (first name, vehicle, rating —
 * never phone/plate), rider pin with live/stale honesty, and
 * external maps links for the pins the API returned.
 */
export function TrackingCard({ tracking }: { tracking: OrderTracking }) {
  const { t, locale } = useApp();
  const rider = tracking.rider;
  const riderLocation = rider?.location ?? null;
  const openMaps = (latitude: number, longitude: number) => {
    void Linking.openURL(mapsUrl(latitude, longitude)).catch(() => undefined);
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.trackingTitle')} />
      {isActiveStatus(tracking.status) ? (
        tracking.eta !== null ? (
          <Text style={styles.cardLine}>
            {t('web.orders.eta', {
              min: formatCount(tracking.eta.minMinutes, locale),
              max: formatCount(tracking.eta.maxMinutes, locale),
            })}
          </Text>
        ) : (
          <Text style={styles.cardLine}>{t('web.orders.etaUnknown')}</Text>
        )
      ) : null}

      {rider !== null ? (
        <View style={styles.block}>
          <Text style={styles.blockTitle}>{t('web.orders.riderTitle')}</Text>
          <Text style={styles.cardLine}>
            {t('web.orders.riderName', { name: rider.firstName })} ·{' '}
            {t(`web.orders.vehicle.${rider.vehicleType}`)}
          </Text>
          <Text style={styles.cardLine}>
            {rider.ratingCount > 0
              ? t('web.orders.riderRating', {
                  rating: localizeDigits(Number(rider.ratingAvg).toFixed(1), locale === 'ne'),
                  count: formatCount(rider.ratingCount, locale),
                })
              : t('web.orders.riderRatingNone')}
          </Text>
          {riderLocation !== null ? (
            <>
              <Text style={styles.cardLine}>
                {riderLocation.stale ? t('web.orders.riderPinStale') : t('web.orders.riderPinLive')}
              </Text>
              {riderLocation.locationUpdatedAt !== null ? (
                <Text style={styles.cardLine}>
                  {t('web.orders.riderPinUpdated', {
                    date: formatOrderDate(riderLocation.locationUpdatedAt, locale),
                  })}
                </Text>
              ) : null}
              <Text style={styles.cardLine}>
                {t('web.orders.riderPin', {
                  lat: formatCoordinate(riderLocation.latitude, locale),
                  lng: formatCoordinate(riderLocation.longitude, locale),
                })}
              </Text>
              <SecondaryButton
                label={t('mobile.riderInMaps')}
                onPress={() => openMaps(riderLocation.latitude, riderLocation.longitude)}
              />
            </>
          ) : null}
        </View>
      ) : null}

      <View style={styles.block}>
        <Text style={styles.cardLine}>
          {t('web.orders.storePin', {
            lat: formatCoordinate(tracking.store.latitude, locale),
            lng: formatCoordinate(tracking.store.longitude, locale),
          })}
        </Text>
        <SecondaryButton
          label={t('mobile.storeInMaps')}
          onPress={() => openMaps(tracking.store.latitude, tracking.store.longitude)}
        />
        <Text style={styles.cardLine}>
          {t('web.orders.deliveryPin', {
            lat: formatCoordinate(tracking.delivery.latitude, locale),
            lng: formatCoordinate(tracking.delivery.longitude, locale),
          })}
        </Text>
        <SecondaryButton
          label={t('mobile.deliveryInMaps')}
          onPress={() => openMaps(tracking.delivery.latitude, tracking.delivery.longitude)}
        />
      </View>
    </Card>
  );
}

// ---- cancel ---------------------------------------------------------------------------------

export function CancelPanel({
  order,
  onCancelled,
}: {
  order: OrderDetail;
  onCancelled: () => void;
}) {
  const { t, locale } = useApp();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<CancelReasonKey | null>(null);
  const [otherText, setOtherText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  if (!canCancel(order.status)) return null;

  const submit = async () => {
    const reason = judgeCancelReason(choice, otherText, (key) =>
      t(`web.orders.cancelReasons.${key}`),
    );
    if (reason === null) {
      setNotice({ message: t('web.orders.cancelReasonRequired'), isError: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await getApiClient().operations.cancelOrder({
        path: { id: order.id },
        body: { reason },
      });
      setNotice({ message: t('web.orders.cancelledToast'), isError: false });
      setOpen(false);
      onCancelled();
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.cancelTitle')} />
      <Text style={styles.cardLine}>{t('web.orders.cancelHint')}</Text>
      <Notice notice={notice} />
      {!open ? (
        <SecondaryButton label={t('web.orders.cancelButton')} onPress={() => setOpen(true)} />
      ) : (
        <View style={styles.block}>
          <Text style={styles.blockTitle}>{t('web.orders.cancelConfirmTitle')}</Text>
          <Text style={styles.cardLine}>{t('web.orders.cancelConfirmHint')}</Text>
          <Text style={styles.fieldLabel}>{t('web.orders.cancelReasonLabel')}</Text>
          {CANCEL_REASON_KEYS.map((key) => (
            <OptionRow
              key={key}
              label={t(`web.orders.cancelReasons.${key}`)}
              selected={choice === key}
              onPress={() => setChoice(key)}
            />
          ))}
          {choice === 'other' ? (
            <TextField
              label={t('web.orders.cancelOtherLabel')}
              value={otherText}
              onChangeText={setOtherText}
              placeholder={t('web.orders.cancelOtherPlaceholder')}
              multiline
              maxLength={500}
            />
          ) : null}
          <PrimaryButton
            label={busy ? t('web.orders.cancelling') : t('web.orders.cancelYes')}
            onPress={() => void submit()}
            busy={busy}
          />
          <SecondaryButton
            label={t('web.orders.cancelKeep')}
            onPress={() => setOpen(false)}
            disabled={busy}
          />
        </View>
      )}
    </Card>
  );
}

// ---- reorder ----------------------------------------------------------------------------------

export function ReorderPanel({
  order,
  onViewCart,
}: {
  order: OrderDetail;
  onViewCart: (storeId: string) => void;
}) {
  const { t, locale } = useApp();
  const { applyCartResponse, refreshCarts } = useCustomer();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [result, setResult] = useState<{
    added: number;
    replaced: boolean;
    skipped: Array<{ name: string; quantity: string; reason: string }>;
    storeId: string;
  } | null>(null);

  const submit = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const response = await getApiClient().operations.reorderOrder({
        path: { id: order.id },
      });
      // The reorder envelope is cart-shaped; merge it so the badge
      // and cart tab agree, then refetch for the store summary.
      applyCartResponse({
        cart: response.cart,
        itemCount: response.itemCount,
        items: response.items,
        storeId: response.storeId,
        subtotal: response.subtotal,
      });
      void refreshCarts().catch(() => undefined);
      setResult({
        added: response.addedItemCount,
        replaced: response.replacedExistingCart,
        storeId: response.storeId,
        skipped: response.skippedItems.map((item) => ({
          name: localizedName(item.productNameEn, item.productNameNe, locale),
          quantity: formatQuantityLabel(item.quantity, item.unit, locale, t),
          reason:
            item.reason === 'insufficient_stock'
              ? t('web.orders.reorderSkipReason.insufficient_stock', {
                  available: formatQuantityLabel(item.availableUnits, item.unit, locale, t),
                })
              : t(`web.orders.reorderSkipReason.${item.reason}`),
        })),
      });
      setOpen(false);
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.reorderButton')} />
      <Notice notice={notice} />
      {result !== null ? (
        <View style={styles.block}>
          <InfoBanner
            message={
              result.added > 0
                ? result.added === 1
                  ? t('web.orders.reorderAddedOne')
                  : t('web.orders.reorderAdded', { count: formatCount(result.added, locale) })
                : t('web.orders.reorderNoneAdded')
            }
          />
          {result.replaced ? (
            <Text style={styles.cardLine}>{t('web.orders.reorderReplaced')}</Text>
          ) : null}
          {result.skipped.length > 0 ? (
            <>
              <Text style={styles.blockTitle}>{t('web.orders.reorderSkippedTitle')}</Text>
              {result.skipped.map((item, index) => (
                <Text key={index} style={styles.cardLine}>
                  {t('web.orders.reorderSkippedLine', item)}
                </Text>
              ))}
            </>
          ) : null}
          {result.added > 0 ? (
            <PrimaryButton
              label={t('web.orders.reorderViewCart')}
              onPress={() => onViewCart(result.storeId)}
            />
          ) : null}
        </View>
      ) : !open ? (
        <SecondaryButton label={t('web.orders.reorderButton')} onPress={() => setOpen(true)} />
      ) : (
        <View style={styles.block}>
          <Text style={styles.blockTitle}>{t('web.orders.reorderConfirmTitle')}</Text>
          <Text style={styles.cardLine}>{t('web.orders.reorderConfirmHint')}</Text>
          <PrimaryButton
            label={busy ? t('web.orders.reordering') : t('web.orders.reorderConfirmYes')}
            onPress={() => void submit()}
            busy={busy}
          />
          <SecondaryButton
            label={t('common.cancel')}
            onPress={() => setOpen(false)}
            disabled={busy}
          />
        </View>
      )}
    </Card>
  );
}

// ---- review -------------------------------------------------------------------------------------

function StarRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const { t, locale } = useApp();
  return (
    <View style={styles.block}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.starRow} accessibilityLabel={label}>
        {[1, 2, 3, 4, 5].map((stars) => {
          const selected = value !== null && stars <= value;
          return (
            <Pressable
              key={stars}
              accessibilityRole="button"
              accessibilityLabel={
                stars === 1
                  ? t('web.orders.starLabelOne')
                  : t('web.orders.starLabel', { count: formatCount(stars, locale) })
              }
              accessibilityState={{ selected: value === stars }}
              onPress={() => onChange(stars)}
              style={styles.starButton}
            >
              <StarIcon
                color={selected ? theme.orangeText : theme.muted}
                size={32}
                filled={selected}
              />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ReviewPanel({
  order,
  review,
  reviewState,
  onReviewed,
}: {
  order: OrderDetail;
  review: Review | null;
  reviewState: 'loading' | 'ready' | 'error';
  onReviewed: (review: Review) => void;
}) {
  const { t, locale } = useApp();
  const [storeRating, setStoreRating] = useState<number | null>(null);
  const [riderRating, setRiderRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  if (order.status !== 'delivered') return null;

  if (reviewState === 'loading') {
    return (
      <Card>
        <CardTitle title={t('web.orders.reviewTitle')} />
        <Text style={styles.cardLine}>{t('common.loading')}</Text>
      </Card>
    );
  }
  if (reviewState === 'error') {
    return (
      <Card>
        <CardTitle title={t('web.orders.reviewTitle')} />
        <Text style={styles.cardLine}>{t('web.orders.reviewLoadError')}</Text>
      </Card>
    );
  }
  if (review !== null) {
    return (
      <Card>
        <CardTitle title={t('web.orders.reviewYours')} />
        <Text style={styles.cardLine}>
          {t('web.orders.reviewedOn', { date: formatOrderDate(review.createdAt, locale) })}
        </Text>
        {review.storeRating !== null ? (
          <View style={styles.ratingRow}>
            <Text style={styles.cardLine}>{t('web.orders.storeRatingLabel')}:</Text>
            <RatingStars
              rating={review.storeRating}
              color={theme.orangeText}
              mutedColor={theme.muted}
            />
          </View>
        ) : null}
        {review.riderRating !== null ? (
          <View style={styles.ratingRow}>
            <Text style={styles.cardLine}>{t('web.orders.riderRatingLabel')}:</Text>
            <RatingStars
              rating={review.riderRating}
              color={theme.orangeText}
              mutedColor={theme.muted}
            />
          </View>
        ) : null}
        {review.comment !== null ? <Text style={styles.cardLine}>{review.comment}</Text> : null}
      </Card>
    );
  }

  const submit = async () => {
    const judgement = judgeReview({ storeRating, riderRating, comment });
    if (!judgement.ok || judgement.body === null) {
      setNotice({
        message: t(`web.orders.${judgement.errorKey ?? 'reviewStoreRequired'}`),
        isError: true,
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const created = await getApiClient().operations.createReview({
        path: { id: order.id },
        body: judgement.body,
      });
      setNotice({ message: t('web.orders.reviewThanks'), isError: false });
      onReviewed(created);
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.reviewTitle')} />
      <Text style={styles.cardLine}>{t('web.orders.reviewHint')}</Text>
      <Notice notice={notice} />
      <StarRow
        label={t('web.orders.storeRatingLabel')}
        value={storeRating}
        onChange={setStoreRating}
      />
      <StarRow
        label={t('web.orders.riderRatingLabel')}
        value={riderRating}
        onChange={setRiderRating}
      />
      {riderRating !== null ? (
        <SecondaryButton
          label={t('web.orders.clearRiderRating')}
          onPress={() => setRiderRating(null)}
        />
      ) : null}
      <TextField
        label={t('web.orders.commentLabel')}
        value={comment}
        onChangeText={setComment}
        placeholder={t('web.orders.commentPlaceholder')}
        multiline
      />
      <Text style={styles.cardLine}>
        {t('web.orders.commentCount', { count: formatCount(comment.length, locale) })}
      </Text>
      <PrimaryButton
        label={busy ? t('web.orders.reviewSubmitting') : t('web.orders.reviewSubmit')}
        onPress={() => void submit()}
        busy={busy}
      />
    </Card>
  );
}

// ---- returns --------------------------------------------------------------------------------------

export function ReturnsList({
  returns,
  returnsState,
  onViewOrder,
}: {
  returns: readonly ReturnDetail[];
  returnsState: 'loading' | 'ready' | 'error';
  onViewOrder: (orderId: string) => void;
}) {
  const { t, locale } = useApp();
  return (
    <Card>
      <CardTitle title={t('web.orders.returnsTitle')} />
      {returnsState === 'loading' ? (
        <Text style={styles.cardLine}>{t('common.loading')}</Text>
      ) : returnsState === 'error' ? (
        <Text style={styles.cardLine}>{t('web.orders.returnsLoadError')}</Text>
      ) : returns.length === 0 ? (
        <Text style={styles.cardLine}>{t('web.orders.returnsEmpty')}</Text>
      ) : (
        returns.map((ret) => (
          <View key={ret.id} style={styles.block}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.blockTitle}>
                {t('web.orders.returnLine', {
                  amount: formatCardMoney(ret.amount, locale),
                  reason: t(`web.orders.returnReason.${ret.reason}`),
                  resolution: t(`web.orders.returnResolution.${ret.resolution}`),
                })}
              </Text>
              <Badge label={t(`web.orders.returnStatus.${ret.status}`)} tone="orange" />
            </View>
            <Text style={styles.cardLine}>
              {t('web.orders.returnRequestedOn', {
                date: formatOrderDate(ret.createdAt, locale),
              })}
              {ret.photos.length > 0
                ? ` · ${
                    ret.photos.length === 1
                      ? t('web.orders.returnPhotosCountOne')
                      : t('web.orders.returnPhotosCount', {
                          count: formatCount(ret.photos.length, locale),
                        })
                  }`
                : ''}
            </Text>
            {ret.reviewNote !== null ? (
              <Text style={styles.cardLine}>
                {t('web.orders.returnReviewNote', { note: ret.reviewNote })}
              </Text>
            ) : null}
            {ret.replacementOrderId !== null && ret.replacementOrderNumber !== null ? (
              <>
                <Text style={styles.cardLine}>
                  {t('web.orders.returnReplacementOrder', {
                    orderNumber: formatOrderNumber(ret.replacementOrderNumber, locale),
                  })}
                </Text>
                <SecondaryButton
                  label={t('web.orders.viewReplacement')}
                  onPress={() => onViewOrder(ret.replacementOrderId as string)}
                />
              </>
            ) : null}
          </View>
        ))
      )}
    </Card>
  );
}

/**
 * The app-wired return-photo upload: typed grant/confirm plus a
 * fetch byte PUT (bytes read from the picked URI via fetch→blob,
 * which works for `file://`/`content://` on native and blob URLs
 * on web). Pure flow in return-photo-upload.ts.
 */
function uploadReturnPhoto(photo: UploadablePhoto): Promise<string> {
  return uploadReturnPhotoWith(photo, {
    createUpload: (body) => getApiClient().operations.createUpload({ body }),
    confirmUpload: (uploadId) =>
      getApiClient().operations.confirmUpload({ path: { id: uploadId } }),
    putBytes: async ({ url, headers, photoUri }) => {
      const bytes = await fetch(photoUri).then((response) => response.blob());
      const put = await fetch(url, {
        method: 'PUT',
        headers,
        body: bytes,
        signal: uploadTimeoutSignal(),
      });
      if (!put.ok) {
        const body: unknown = await put.json().catch(() => null);
        throw body ?? new Error(`upload PUT ${put.status}`);
      }
    },
    apiBaseUrl: apiBaseUrl(),
    getAccessToken,
  });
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
  const { t, locale } = useApp();
  const { photoPicker } = useCustomer();
  const [now] = useState(() => new Date());
  const eligibility = useMemo(() => returnEligibility(order, returns, now), [order, returns, now]);
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [reason, setReason] = useState<ReturnReason>('damaged');
  const [resolution, setResolution] = useState<ReturnResolution>('refund');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [busy, setBusy] = useState<'idle' | 'uploading' | 'sending'>('idle');
  // Confirmed photo ids by signature: a retry after a failed
  // claim does not re-upload (or orphan duplicates).
  const uploaded = useRef(new Map<string, string>());

  if (order.status !== 'delivered') return null;
  if (returnsState !== 'ready') {
    // Eligibility depends on prior claims; offering the form
    // before they load could promise quantities already claimed.
    return (
      <Card>
        <CardTitle title={t('web.orders.returnTitle')} />
        <Text style={styles.cardLine}>
          {returnsState === 'loading' ? t('common.loading') : t('web.orders.returnsLoadError')}
        </Text>
      </Card>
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

  const addPhotos = async (source: 'library' | 'camera') => {
    const remainingSlots = RETURN_PHOTO_MAX_COUNT - photos.length;
    if (remainingSlots <= 0) {
      setNotice({ message: t('web.orders.returnPhotoInvalid'), isError: true });
      return;
    }
    const outcome =
      source === 'library'
        ? await photoPicker.pickFromLibrary(remainingSlots)
        : await photoPicker.takePhoto();
    if (outcome.kind === 'picked') {
      setPhotos((current) => [...current, ...outcome.photos].slice(0, RETURN_PHOTO_MAX_COUNT));
      setNotice(null);
    } else if (outcome.kind === 'permission-denied') {
      setNotice({ message: t('mobile.returnPhotoDenied'), isError: true });
    } else if (outcome.kind === 'unavailable') {
      setNotice({ message: t('mobile.returnPhotosUnavailable'), isError: true });
    }
    // cancelled: nothing to say.
  };

  const submit = async () => {
    const judgement = judgeReturnForm({ eligibility, selected, resolution, description });
    if (!judgement.ok) {
      setNotice({
        message: t(`web.orders.${judgement.errorKey ?? 'returnNoItems'}`),
        isError: true,
      });
      return;
    }
    if (!judgeReturnPhotos(photos)) {
      setNotice({ message: t('web.orders.returnPhotoInvalid'), isError: true });
      return;
    }
    setNotice(null);
    try {
      const photoUploadIds: string[] = [];
      if (photos.length > 0) setBusy('uploading');
      for (const photo of photos as UploadablePhoto[]) {
        const signature = photoSignature(photo);
        let uploadId = uploaded.current.get(signature);
        if (uploadId === undefined) {
          uploadId = await uploadReturnPhoto(photo);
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
      setNotice({ message: t('web.orders.returnSent'), isError: false });
      setSelected(new Map());
      setDescription('');
      setPhotos([]);
      uploaded.current.clear();
      onCreated(created);
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy('idle');
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.returnTitle')} />
      <Text style={styles.cardLine}>{t('web.orders.returnHint')}</Text>
      <Notice notice={notice} />
      {eligibility.map((entry) => {
        const name = localizedName(entry.item.productNameEn, entry.item.productNameNe, locale);
        const variant = localizedName(entry.item.variantNameEn, entry.item.variantNameNe, locale);
        const checked = selected.has(entry.item.id);
        if (!entry.eligible) {
          return (
            <View key={entry.item.id} style={styles.block}>
              <Text style={styles.blockTitle}>
                {name} · {variant}
              </Text>
              <Text style={styles.cardLine}>
                {entry.ineligibleReason === 'window_closed'
                  ? t('web.orders.returnIneligibleWindow')
                  : entry.ineligibleReason === 'policy'
                    ? t('web.orders.returnIneligiblePolicy')
                    : t('web.orders.returnIneligibleClaimed')}
              </Text>
            </View>
          );
        }
        return (
          <View key={entry.item.id} style={styles.block}>
            <CheckRow
              label={t('web.orders.returnSelectItem', { name })}
              detail={`${variant} · ${t('web.orders.returnRemaining', {
                quantity: formatQuantityLabel(entry.remaining, entry.item.unit, locale, t),
              })}${entry.windowEndsAt !== null ? ` · ${t('web.orders.returnEligibleUntil', { date: formatOrderDate(entry.windowEndsAt, locale) })}` : ''}`}
              checked={checked}
              onPress={() => toggle(entry.item.id, entry.remaining, !checked)}
            />
            {checked ? (
              <TextField
                label={t('web.orders.returnQuantityLabel', { name })}
                value={selected.get(entry.item.id) ?? ''}
                onChangeText={(value) =>
                  setSelected((current) => new Map(current).set(entry.item.id, value))
                }
                keyboardType="decimal-pad"
                autoCapitalize="none"
              />
            ) : null}
          </View>
        );
      })}

      {anyEligible ? (
        <>
          <Text style={styles.fieldLabel}>{t('web.orders.returnReasonLabel')}</Text>
          <View style={styles.chipRow}>
            {RETURN_REASONS.map((candidate) => (
              <Chip
                key={candidate}
                label={t(`web.orders.returnReason.${candidate}`)}
                selected={reason === candidate}
                onPress={() => setReason(candidate)}
              />
            ))}
          </View>
          <Text style={styles.fieldLabel}>{t('web.orders.returnResolutionLabel')}</Text>
          <Text style={styles.cardLine}>{t('web.orders.returnResolutionHint')}</Text>
          {RETURN_RESOLUTIONS.map((candidate) => (
            <OptionRow
              key={candidate}
              label={t(`web.orders.returnResolution.${candidate}`)}
              selected={resolution === candidate}
              disabled={chosenItems.length > 0 && !admitted.includes(candidate)}
              onPress={() => setResolution(candidate)}
            />
          ))}
          <TextField
            label={t('web.orders.returnDescriptionLabel')}
            value={description}
            onChangeText={setDescription}
            placeholder={t('web.orders.returnDescriptionPlaceholder')}
            multiline
          />

          <Text style={styles.fieldLabel}>{t('web.orders.returnPhotosLabel')}</Text>
          <Text style={styles.cardLine}>{t('web.orders.returnPhotosHint')}</Text>
          {photoPicker.available ? (
            <>
              {photos.length > 0 ? (
                <Text style={styles.cardLine}>
                  {photos.length === 1
                    ? t('mobile.returnPhotoAttachedOne')
                    : t('mobile.returnPhotoAttached', {
                        count: formatCount(photos.length, locale),
                      })}
                </Text>
              ) : null}
              {photos.map((photo, index) => {
                const name =
                  photo.fileName ??
                  t('mobile.returnPhotoName', { index: formatCount(index + 1, locale) });
                return (
                  <View key={`${photo.uri}-${index}`} style={styles.photoRow}>
                    <Text style={styles.photoName} numberOfLines={1}>
                      {name}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('mobile.returnPhotoRemove', { name })}
                      onPress={() => setPhotos((current) => current.filter((_, i) => i !== index))}
                      style={styles.removeButton}
                    >
                      <Text style={styles.removeText}>{t('common.delete')}</Text>
                    </Pressable>
                  </View>
                );
              })}
              <SecondaryButton
                label={t('mobile.returnAddPhotos')}
                onPress={() => void addPhotos('library')}
                disabled={busy !== 'idle' || photos.length >= RETURN_PHOTO_MAX_COUNT}
              />
              <SecondaryButton
                label={t('mobile.returnTakePhoto')}
                onPress={() => void addPhotos('camera')}
                disabled={busy !== 'idle' || photos.length >= RETURN_PHOTO_MAX_COUNT}
              />
            </>
          ) : (
            <InfoBanner message={t('mobile.returnPhotosUnavailable')} />
          )}

          <PrimaryButton
            label={
              busy === 'uploading'
                ? t('web.orders.returnUploading')
                : busy === 'sending'
                  ? t('web.orders.returnSubmitting')
                  : t('web.orders.returnSubmit')
            }
            onPress={() => void submit()}
            busy={busy !== 'idle'}
          />
        </>
      ) : null}
    </Card>
  );
}

/**
 * Report a problem with this order (T10.05, API T7.09): category
 * + description to support, deduplicated per order+category per
 * Nepal day server-side — the duplicate answer quotes the
 * original reference instead of pretending a second report
 * landed. The description is never logged client-side, and the
 * form warns against codes/identity numbers (the API stores it
 * in the admin audit trail).
 */
export function ReportIssuePanel({ order }: { order: OrderDetail }) {
  const { t, locale } = useApp();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ReportCategory>('other');
  const [description, setDescription] = useState('');
  const [descriptionError, setDescriptionError] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const submit = async () => {
    if (sending) return;
    const judged = judgeReportDescription(description);
    if (judged === null) {
      setDescriptionError(t('web.orders.reportDescriptionRequired'));
      return;
    }
    setDescriptionError(undefined);
    setSending(true);
    setNotice(null);
    try {
      const response = await getApiClient().operations.reportOrderIssue({
        path: { id: order.id },
        body: { category, description: judged },
      });
      setNotice({
        message: t(response.deduplicated ? 'web.orders.reportDuplicate' : 'web.orders.reportSent', {
          referenceId: response.referenceId,
        }),
        isError: false,
      });
      setDescription('');
      setOpen(false);
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setSending(false);
    }
  };

  return (
    <Card>
      <CardTitle title={t('web.orders.reportTitle')} />
      <Text style={styles.cardLine}>{t('web.orders.reportHint')}</Text>
      <Notice notice={notice} />
      {!open ? (
        <SecondaryButton label={t('web.orders.reportButton')} onPress={() => setOpen(true)} />
      ) : (
        <>
          <Text style={styles.fieldLabel}>{t('web.orders.reportCategoryLabel')}</Text>
          {REPORT_CATEGORIES.map((candidate) => (
            <OptionRow
              key={candidate}
              label={t(`support.issueCategory.${candidate}`)}
              selected={category === candidate}
              disabled={sending}
              onPress={() => setCategory(candidate)}
            />
          ))}
          <TextField
            label={t('web.orders.reportDescriptionLabel')}
            value={description}
            onChangeText={setDescription}
            placeholder={t('web.orders.reportDescriptionPlaceholder')}
            error={descriptionError}
            multiline
            maxLength={1000}
          />
          <Text style={styles.cardLine}>{t('web.orders.reportWarning')}</Text>
          <PrimaryButton
            label={sending ? t('web.orders.reportSubmitting') : t('web.orders.reportSubmit')}
            onPress={() => void submit()}
            busy={sending}
          />
          <SecondaryButton
            label={t('common.cancel')}
            disabled={sending}
            onPress={() => setOpen(false)}
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 6,
  },
  cardPressed: { backgroundColor: theme.cream },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 15, lineHeight: 21, color: theme.muted },
  cardTotal: { fontSize: 17, fontWeight: '700', color: theme.primary },
  block: { gap: 8 },
  blockTitle: { fontSize: 16, fontWeight: '700', color: theme.ink },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timelineRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  timelineUpcoming: { color: theme.muted },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timelineBody: { flex: 1, gap: 2 },
  timelineLabel: { fontSize: 15, color: theme.ink },
  timelineCurrent: { fontWeight: '700', color: theme.primary },
  starRow: { flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  starButton: {
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  star: { fontSize: 32, color: theme.muted },
  photoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  photoName: { flex: 1, fontSize: 15, color: theme.ink },
  removeButton: { minHeight: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: 12 },
  removeText: { fontSize: 15, fontWeight: '600', color: theme.danger },
});
