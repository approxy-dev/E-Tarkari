import { localizeDigits } from '@etarkari/shared/i18n';
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './text';
import { useApp } from '../lib/app-provider';
import {
  formatCardMoney,
  formatDistanceValue,
  formatQuantityLabel,
  localizedName,
} from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import { parseManualPin } from '../lib/location';
import { formatOrderNumber, mapsUrl } from '../lib/orders';
import type { RiderProfile } from '../lib/rider';
import {
  collectsCash,
  deliveryStage,
  judgeDeliveryCode,
  judgeReasonText,
  liveOffers,
  mapClaimError,
  mapCodeError,
  mapOfferError,
  offerSecondsRemaining,
  sanitizeDeliveryCode,
  DROP_REASON_KEYS,
  FAILURE_REASON_KEYS,
  type RiderAssignmentOffer,
  type RiderAvailableOrder,
  type RiderCurrentOrder,
} from '../lib/rider-ops';
import { useRiderOps } from '../lib/rider-ops-provider';
import { cardShadow, theme } from '../lib/theme';
import { Card, CardTitle, OptionRow, TextField } from './checkout-ui';
import { Badge, ErrorState, LoadingState, Notice } from './discovery-ui';
import { PinPicker } from './rider-ui';
import { InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Rider operations building blocks (T10.07): the sharing
 * indicator, the assignment offer with its server-clock
 * countdown, the claimable-deliveries list, the current
 * delivery (pickup → code → delivered, drop and failed-delivery
 * exits), and today's summary. Riding context rules: primary
 * actions are ≥56dp, the countdown is large type with a timer
 * role, money is the API's decimal strings formatted shared, and
 * customer details render exactly as the API exposes them (first
 * name only, phone masked until pickup). The delivery code lives
 * in this component's state for one verify call and is cleared
 * on every outcome — never persisted, never logged.
 */

type NoticeState = { message: string; isError: boolean } | null;

/** Large riding-context button (≥56dp, full width). */
function BigButton({
  label,
  onPress,
  tone,
  busy,
  disabled,
}: {
  label: string;
  onPress: () => void;
  tone: 'primary' | 'secondary' | 'danger' | 'accent';
  busy?: boolean;
  disabled?: boolean;
}) {
  const inactive = disabled === true || busy === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: busy === true }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bigButton,
        tone === 'primary' && styles.bigPrimary,
        tone === 'accent' && styles.bigAccent,
        tone === 'secondary' && styles.bigSecondary,
        tone === 'danger' && styles.bigDanger,
        inactive && styles.bigDisabled,
        pressed && !inactive && styles.bigPressed,
      ]}
    >
      <Text
        style={[
          styles.bigButtonText,
          tone === 'accent' && styles.bigAccentText,
          tone === 'secondary' && styles.bigSecondaryText,
          tone === 'danger' && styles.bigDangerText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function itemCountLabel(
  count: number,
  t: ReturnType<typeof useApp>['t'],
  locale: 'en' | 'ne',
): string {
  const digits = localizeDigits(String(count), locale === 'ne');
  return t(count === 1 ? 'mobile.riderItemCountOne' : 'mobile.riderItemCountMany', {
    count: digits,
  });
}

function readyAgeLabel(
  readyAt: string | null,
  readyAgeSeconds: number | null,
  nowMs: number,
  t: ReturnType<typeof useApp>['t'],
  locale: 'en' | 'ne',
): string | null {
  const ageSeconds =
    readyAgeSeconds ??
    (readyAt === null ? null : Math.max(0, Math.floor((nowMs - Date.parse(readyAt)) / 1000)));
  if (ageSeconds === null || !Number.isFinite(ageSeconds)) return null;
  if (ageSeconds < 60) return t('mobile.riderReadyJustNow');
  return t('mobile.riderReadyAgo', {
    minutes: localizeDigits(String(Math.floor(ageSeconds / 60)), locale === 'ne'),
  });
}

/** The privacy-exact job summary shared by offers and the pull list. */
function JobLines({
  store,
  pickupDistanceM,
  deliveryDistanceM,
  riderFeeEstimate,
  orderTotal,
  paymentMethod,
  itemCount,
  readyLabel,
}: {
  store: { nameEn: string; nameNe: string; addressText: string };
  pickupDistanceM: number;
  deliveryDistanceM: number | null;
  riderFeeEstimate: string;
  orderTotal: string;
  paymentMethod: string;
  itemCount: number;
  readyLabel: string | null;
}) {
  const { t, locale } = useApp();
  return (
    <View style={styles.block}>
      <Text style={styles.jobStore}>{localizedName(store.nameEn, store.nameNe, locale)}</Text>
      <Text style={styles.cardLine}>{store.addressText}</Text>
      <Text style={styles.cardLine}>
        {t('mobile.riderPickupDistance', {
          distance: formatDistanceValue(pickupDistanceM, locale, t),
        })}
        {deliveryDistanceM !== null
          ? ` · ${t('mobile.riderDeliveryDistance', {
              distance: formatDistanceValue(deliveryDistanceM, locale, t),
            })}`
          : ''}
      </Text>
      <Text style={styles.feeLine}>
        {t('mobile.riderFeeEstimate', { amount: formatCardMoney(riderFeeEstimate, locale) })}
      </Text>
      <Text style={styles.cardLine}>
        {t('mobile.riderOrderTotalLabel')}: {formatCardMoney(orderTotal, locale)} ·{' '}
        {t(`console.orders.paymentMethod.${paymentMethod}`)} ·{' '}
        {itemCountLabel(itemCount, t, locale)}
        {readyLabel !== null ? ` · ${readyLabel}` : ''}
      </Text>
    </View>
  );
}

// ---- sharing indicator -----------------------------------------------------------

function SharingCard({ profile }: { profile: RiderProfile }) {
  const { t } = useApp();
  const { sharing, updateManualPin } = useRiderOps();
  const [showPin, setShowPin] = useState(false);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [notice, setNotice] = useState<NoticeState>(null);
  const [saving, setSaving] = useState(false);

  if (profile.status === 'offline') return null;
  const paused = sharing.source === 'unknown' || sharing.gpsProblem;

  const savePin = async () => {
    const pin = parseManualPin(latitude, longitude, '');
    if (pin === null) {
      setNotice({ message: t('mobile.riderPinRequired'), isError: true });
      return;
    }
    setSaving(true);
    setNotice(null);
    const result = await updateManualPin({ latitude: pin.latitude, longitude: pin.longitude });
    setSaving(false);
    if (result.ok) {
      setShowPin(false);
      setNotice({ message: t('mobile.riderAreaUpdated'), isError: false });
    } else {
      setNotice({ message: t('mobile.riderAreaUpdateFailed'), isError: true });
    }
  };

  return (
    <Card>
      <View style={styles.titleRow}>
        <CardTitle
          title={
            profile.status === 'busy'
              ? t('mobile.riderBusyDelivery')
              : t('mobile.riderOnlineWaiting')
          }
        />
        <Badge
          label={profile.status === 'busy' ? t('mobile.riderBusyDelivery') : t('rider.online')}
          tone={paused ? 'orange' : 'green'}
        />
      </View>
      <Text style={styles.cardLine} accessibilityLiveRegion="polite">
        {paused
          ? t('mobile.riderSharingPaused')
          : sharing.source === 'gps'
            ? t('mobile.riderSharingGps')
            : t('mobile.riderSharingManual')}
      </Text>
      <Text style={styles.hint}>{t('mobile.riderSharingHint')}</Text>
      {sharing.queuedLocationCount > 0 ? (
        <Text style={styles.hint} accessibilityLiveRegion="polite">
          {t('mobile.riderLocationQueued', { count: sharing.queuedLocationCount })}
        </Text>
      ) : null}
      <Notice notice={notice} />
      {showPin ? (
        <View style={styles.block}>
          <PinPicker
            latitude={latitude}
            longitude={longitude}
            onChange={(lat, lng) => {
              setLatitude(lat);
              setLongitude(lng);
            }}
          />
          <PrimaryButton
            label={t('mobile.riderUpdateArea')}
            onPress={() => void savePin()}
            busy={saving}
          />
          <SecondaryButton label={t('common.cancel')} onPress={() => setShowPin(false)} />
        </View>
      ) : (
        <SecondaryButton label={t('mobile.riderUpdateArea')} onPress={() => setShowPin(true)} />
      )}
    </Card>
  );
}

// ---- offers ------------------------------------------------------------------------

function OfferCard({ offer, nowMs }: { offer: RiderAssignmentOffer; nowMs: number }) {
  const { t, locale } = useApp();
  const { acceptOffer, rejectOffer, busyAction, serverOffsetMs } = useRiderOps();
  const [notice, setNotice] = useState<NoticeState>(null);
  const seconds = offerSecondsRemaining(offer, nowMs, serverOffsetMs);
  const accepting = busyAction === `accept:${offer.id}`;
  const rejecting = busyAction === `reject:${offer.id}`;

  const act = async (kind: 'accept' | 'reject') => {
    setNotice(null);
    const result = kind === 'accept' ? await acceptOffer(offer.id) : await rejectOffer(offer.id);
    if (result.ok) return;
    const rendered = renderApiError(result.error, locale);
    const mapping = mapOfferError(
      rendered.code,
      (result.error as { params?: Record<string, unknown> }).params ?? null,
    );
    setNotice({
      message:
        mapping.kind === 'expired'
          ? t('mobile.riderOfferExpired')
          : mapping.kind === 'taken'
            ? t('mobile.riderOfferTaken')
            : rendered.message,
      isError: true,
    });
  };

  return (
    <View style={styles.requestCard}>
      <View style={styles.titleRow}>
        <Text style={styles.requestEyebrow}>{t('mobile.riderNewRequest')}</Text>
        <Badge
          label={t('mobile.riderOrderNumber', {
            number: formatOrderNumber(offer.orderNumber, locale),
          })}
          tone="orange"
        />
      </View>
      <Text
        style={[styles.countdown, seconds <= 10 && styles.countdownUrgent]}
        accessibilityRole="timer"
        accessibilityLabel={t('mobile.riderOfferExpiresIn', {
          seconds: localizeDigits(String(seconds), locale === 'ne'),
        })}
        accessibilityLiveRegion="polite"
      >
        {t('mobile.riderOfferExpiresIn', {
          seconds: localizeDigits(String(seconds), locale === 'ne'),
        })}
      </Text>
      <JobLines
        store={offer.store}
        pickupDistanceM={offer.pickupDistanceM}
        deliveryDistanceM={offer.deliveryDistanceM}
        riderFeeEstimate={offer.riderFeeEstimate}
        orderTotal={offer.orderTotal}
        paymentMethod={offer.paymentMethod}
        itemCount={offer.itemCount}
        readyLabel={readyAgeLabel(offer.readyAt, null, nowMs + serverOffsetMs, t, locale)}
      />
      <Notice notice={notice} />
      <View style={styles.buttonRow}>
        <View style={styles.buttonCell}>
          <BigButton
            label={rejecting ? t('mobile.riderOfferRejecting') : t('mobile.riderOfferReject')}
            tone="secondary"
            busy={rejecting}
            disabled={busyAction !== null}
            onPress={() => void act('reject')}
          />
        </View>
        <View style={styles.buttonCell}>
          <BigButton
            label={
              accepting
                ? t('mobile.riderOfferAccepting')
                : t('mobile.riderAcceptTotal', {
                    amount: formatCardMoney(offer.riderFeeEstimate, locale),
                  })
            }
            tone="accent"
            busy={accepting}
            disabled={busyAction !== null}
            onPress={() => void act('accept')}
          />
        </View>
      </View>
    </View>
  );
}

// ---- available orders ------------------------------------------------------------------

export function AvailableCard({ nowMs }: { nowMs: number }) {
  const { t, locale } = useApp();
  const { available, claimOrder, busyAction, refreshOps } = useRiderOps();
  const [notice, setNotice] = useState<NoticeState>(null);

  const claim = async (order: RiderAvailableOrder) => {
    setNotice(null);
    const result = await claimOrder(order.orderId);
    if (result.ok) return;
    const rendered = renderApiError(result.error, locale);
    const mapping = mapClaimError(
      rendered.code,
      (result.error as { params?: Record<string, unknown> }).params ?? null,
    );
    const message =
      mapping.kind === 'taken' || mapping.kind === 'gone'
        ? t('mobile.riderClaimTaken')
        : mapping.kind === 'previously-dropped'
          ? t('mobile.riderClaimDropped')
          : mapping.kind === 'out-of-range'
            ? t('mobile.riderClaimOutOfRange')
            : mapping.kind === 'location'
              ? t('mobile.riderClaimLocation')
              : rendered.message;
    setNotice({ message, isError: true });
  };

  return (
    <Card>
      <CardTitle title={t('rider.availableDeliveries')} />
      {available.status === 'ready' && available.data !== null ? (
        <Text style={styles.hint}>
          {t('mobile.riderRadiusNote', {
            distance: formatDistanceValue(available.data.radiusM, locale, t),
          })}
        </Text>
      ) : null}
      <Notice notice={notice} />
      {available.status === 'loading' || available.status === 'idle' ? <LoadingState /> : null}
      {available.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderAvailableError')}
          error={renderApiError(available.error, locale)}
          onRetry={() => void refreshOps()}
        />
      ) : null}
      {available.status === 'ready' &&
      available.data !== null &&
      available.data.items.length === 0 ? (
        <Text style={styles.cardLine}>{t('mobile.riderAvailableEmpty')}</Text>
      ) : null}
      {available.data?.items.map((order) => {
        const claiming = busyAction === `claim:${order.orderId}`;
        return (
          <View key={order.orderId} style={styles.jobRow}>
            <JobLines
              store={order.store}
              pickupDistanceM={order.pickupDistanceM}
              deliveryDistanceM={order.deliveryDistanceM}
              riderFeeEstimate={order.riderFeeEstimate}
              orderTotal={order.orderTotal}
              paymentMethod={order.paymentMethod}
              itemCount={order.itemCount}
              readyLabel={readyAgeLabel(order.readyAt, order.readyAgeSeconds, nowMs, t, locale)}
            />
            <BigButton
              label={claiming ? t('mobile.riderClaiming') : t('mobile.riderClaim')}
              tone="primary"
              busy={claiming}
              disabled={busyAction !== null}
              onPress={() => void claim(order)}
            />
          </View>
        );
      })}
    </Card>
  );
}

// ---- reason picker ------------------------------------------------------------------------

function ReasonPicker({
  keys,
  labelPrefix,
  choice,
  onChoice,
  otherText,
  onOtherText,
}: {
  keys: readonly string[];
  labelPrefix: string;
  choice: string | null;
  onChoice: (key: string) => void;
  otherText: string;
  onOtherText: (value: string) => void;
}) {
  const { t } = useApp();
  return (
    <View style={styles.block}>
      {keys.map((key) => (
        <OptionRow
          key={key}
          label={t(`${labelPrefix}.${key}`)}
          selected={choice === key}
          onPress={() => onChoice(key)}
        />
      ))}
      {choice === 'other' ? (
        <TextField
          label={t('mobile.riderReasonOtherPlaceholder')}
          value={otherText}
          onChangeText={onOtherText}
          placeholder={t('mobile.riderReasonOtherPlaceholder')}
          multiline
          maxLength={500}
        />
      ) : null}
    </View>
  );
}

// ---- current delivery ------------------------------------------------------------------------

function CurrentDeliveryCard({ order }: { order: RiderCurrentOrder }) {
  const { t, locale } = useApp();
  const { pickUp, verifyCode, deliver, drop, reportFailure, busyAction } = useRiderOps();
  const [notice, setNotice] = useState<NoticeState>(null);
  const [code, setCode] = useState('');
  const [codeLocked, setCodeLocked] = useState(false);
  const [showDrop, setShowDrop] = useState(false);
  const [dropChoice, setDropChoice] = useState<string | null>(null);
  const [dropOther, setDropOther] = useState('');
  const [showFailure, setShowFailure] = useState(false);
  const [failureChoice, setFailureChoice] = useState<string | null>(null);
  const [failureOther, setFailureOther] = useState('');

  const stage = deliveryStage(order);
  const verified = order.deliveryVerifiedAt !== null;
  const cash = collectsCash(order);

  const fail = (error: unknown) =>
    setNotice({ message: renderApiError(error, locale).message, isError: true });

  const doPickup = async () => {
    setNotice(null);
    const result = await pickUp(order.orderId);
    if (result.ok) setNotice({ message: t('mobile.riderPickedUpNotice'), isError: false });
    else fail(result.error);
  };

  const doVerify = async () => {
    const judged = judgeDeliveryCode(code);
    if (!judged.ok) {
      setNotice({ message: t('mobile.riderCodeIncomplete'), isError: true });
      return;
    }
    setNotice(null);
    const result = await verifyCode(order.orderId, judged.code);
    // Cleared on every outcome: the code is never kept around.
    setCode('');
    if (result.ok) {
      setNotice({ message: t('mobile.riderCodeVerified'), isError: false });
      return;
    }
    if (result.error instanceof Error && result.error.message === 'offline-verify') {
      setNotice({ message: t('mobile.riderCodeNeedsConnection'), isError: true });
      return;
    }
    const rendered = renderApiError(result.error, locale);
    const mapping = mapCodeError(
      rendered.code,
      (result.error as { params?: Record<string, unknown> }).params ?? null,
    );
    if (mapping.kind === 'locked' || mapping.attemptsRemaining === 0) setCodeLocked(true);
    const message =
      mapping.kind === 'wrong-code'
        ? mapping.attemptsRemaining === 1
          ? t('mobile.riderCodeWrongOne')
          : mapping.attemptsRemaining !== null && mapping.attemptsRemaining > 1
            ? t('mobile.riderCodeWrong', {
                remaining: localizeDigits(String(mapping.attemptsRemaining), locale === 'ne'),
              })
            : rendered.message
        : mapping.kind === 'locked'
          ? t('mobile.riderCodeLockedNote')
          : mapping.kind === 'rate-limited'
            ? t('mobile.riderCodeRateLimited')
            : rendered.message;
    setNotice({ message, isError: true });
  };

  const doDeliver = async () => {
    setNotice(null);
    const result = await deliver(order.orderId);
    if (!result.ok) fail(result.error);
  };

  const doDrop = async () => {
    const reason = judgeReasonText(dropChoice, dropOther, (key) =>
      t(`mobile.riderDropReason.${key}`),
    );
    if (dropChoice !== null && reason === null) {
      setNotice({ message: t('mobile.riderReasonRequired'), isError: true });
      return;
    }
    setNotice(null);
    const result = await drop(order.orderId, reason);
    if (!result.ok) fail(result.error);
  };

  const doReportFailure = async () => {
    const reason = judgeReasonText(failureChoice, failureOther, (key) =>
      t(`mobile.riderFailureReason.${key}`),
    );
    if (reason === null) {
      setNotice({ message: t('mobile.riderReasonRequired'), isError: true });
      return;
    }
    setNotice(null);
    const result = await reportFailure(order.orderId, reason);
    if (result.ok) {
      setShowFailure(false);
      setNotice({ message: t('mobile.riderFailedSentNotice'), isError: false });
    } else {
      fail(result.error);
    }
  };

  const openMaps = (latitude: number, longitude: number) =>
    void Linking.openURL(mapsUrl(latitude, longitude)).catch(() => undefined);
  const call = (phone: string) => void Linking.openURL(`tel:${phone}`).catch(() => undefined);

  return (
    <Card>
      <Text style={styles.requestEyebrow}>{t('mobile.riderActiveDelivery')}</Text>
      <View style={styles.titleRow}>
        <CardTitle title={t('mobile.riderCurrentJob')} />
        <Badge
          label={t('mobile.riderOrderNumber', {
            number: formatOrderNumber(order.orderNumber, locale),
          })}
          tone="muted"
        />
        <Badge label={t(`order.status.${order.status}`)} tone="green" />
      </View>
      <Notice notice={notice} />
      {/* Stitch progress: Accepted → Picked up → Delivering → Delivered. */}
      <View style={styles.stepper} accessibilityElementsHidden>
        {[
          t('order.status.accepted'),
          t('order.status.picked_up'),
          t('mobile.riderDeliveringTitle'),
          t('order.status.delivered'),
        ].map((label, index) => {
          const current = stage === 'pickup' ? 0 : 2;
          const done = index < current;
          const active = index === current;
          return (
            <View key={label} style={styles.stepCell}>
              <View style={styles.stepDotRow}>
                <View
                  style={[
                    styles.stepLine,
                    (done || active) && styles.stepLineDone,
                    index === 0 && styles.stepLineHidden,
                  ]}
                />
                <View
                  style={[
                    styles.stepDot,
                    done && styles.stepDotDone,
                    active && styles.stepDotActive,
                  ]}
                />
                <View
                  style={[
                    styles.stepLine,
                    done && styles.stepLineDone,
                    index === 3 && styles.stepLineHidden,
                  ]}
                />
              </View>
              <Text
                style={[styles.stepLabel, (done || active) && styles.stepLabelActive]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </View>
          );
        })}
      </View>

      <View style={styles.routeRow}>
        <View style={[styles.routeDot, styles.routeDotPickup]} accessibilityElementsHidden />
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('mobile.riderPickupTitle')}
        </Text>
      </View>
      <Text style={styles.jobStore}>
        {localizedName(order.store.nameEn, order.store.nameNe, locale)}
      </Text>
      <Text style={styles.cardLine}>{order.store.addressText}</Text>
      <View style={styles.buttonRow}>
        <View style={styles.buttonCell}>
          <SecondaryButton
            label={t('mobile.riderOpenInMaps')}
            onPress={() => openMaps(order.store.latitude, order.store.longitude)}
          />
        </View>
        <View style={styles.buttonCell}>
          <SecondaryButton
            label={t('mobile.riderCallStore')}
            onPress={() => call(order.store.phone)}
          />
        </View>
      </View>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('mobile.riderItemsTitle')}
      </Text>
      {order.items.map((item, index) => (
        <Text key={`${item.productNameEn}-${index}`} style={styles.cardLine}>
          {localizedName(item.productNameEn, item.productNameNe, locale)}
          {item.variantNameEn !== '' && item.variantNameEn !== item.productNameEn
            ? ` (${localizedName(item.variantNameEn, item.variantNameNe, locale)})`
            : ''}{' '}
          · {formatQuantityLabel(item.quantityFulfilled ?? item.quantity, item.unit, locale, t)}
        </Text>
      ))}

      <View style={styles.routeRow}>
        <View style={[styles.routeDot, styles.routeDotDrop]} accessibilityElementsHidden />
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('mobile.riderDeliveringTitle')}
        </Text>
      </View>
      <Text style={styles.cardLine}>
        {t('mobile.riderCustomerLabel')}: {order.dropOff.customerFirstName}
      </Text>
      <Text style={styles.cardLine}>{order.dropOff.addressText}</Text>
      {order.dropOff.instructions !== null && order.dropOff.instructions !== '' ? (
        <Text style={styles.cardLine}>
          {t('mobile.riderInstructionsLabel')}: {order.dropOff.instructions}
        </Text>
      ) : null}
      <Text style={styles.cardLine}>
        {order.dropOff.customerPhoneMasked
          ? `${order.dropOff.customerPhone} · ${t('mobile.riderCustomerMaskedNote')}`
          : order.dropOff.customerPhone}
      </Text>
      <View style={styles.buttonRow}>
        <View style={styles.buttonCell}>
          <SecondaryButton
            label={t('mobile.riderOpenInMaps')}
            onPress={() => openMaps(order.dropOff.latitude, order.dropOff.longitude)}
          />
        </View>
        {!order.dropOff.customerPhoneMasked ? (
          <View style={styles.buttonCell}>
            <SecondaryButton
              label={t('mobile.riderCallCustomer')}
              onPress={() => call(order.dropOff.customerPhone)}
            />
          </View>
        ) : null}
      </View>

      <View style={[styles.codStrip, !cash && styles.prepaidStrip]}>
        <Text style={[styles.feeLine, !cash && styles.prepaidLine]}>
          {cash
            ? t('mobile.riderCodCollect', {
                amount: formatCardMoney(order.codAmountToCollect, locale),
              })
            : t('mobile.riderPrepaidNote')}
        </Text>
      </View>
      <Text style={styles.cardLine}>
        {t('mobile.riderFeeEstimate', { amount: formatCardMoney(order.riderFeeEstimate, locale) })}
        {' · '}
        {t(`console.orders.paymentMethod.${order.paymentMethod}`)}
      </Text>

      {stage === 'failure-pending' && order.deliveryFailure !== null ? (
        <View style={styles.block}>
          <InfoBanner
            message={`${t('mobile.riderFailedPendingTitle')}. ${t('mobile.riderFailedPendingBody')}`}
          />
          <Text style={styles.cardLine}>
            {t('mobile.riderFailedReportedReason', { reason: order.deliveryFailure.reason })}
          </Text>
        </View>
      ) : null}

      {stage === 'pickup' ? (
        <BigButton
          label={
            busyAction === 'pickup' ? t('mobile.riderPickingUp') : t('mobile.riderPickedUpAction')
          }
          tone="primary"
          busy={busyAction === 'pickup'}
          disabled={busyAction !== null}
          onPress={() => void doPickup()}
        />
      ) : null}

      {stage !== 'pickup' && !verified ? (
        <View style={styles.block}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('mobile.riderCodeTitle')}
          </Text>
          <Text style={styles.cardLine}>{t('mobile.riderCodeHint')}</Text>
          {codeLocked ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {t('mobile.riderCodeLockedNote')}
            </Text>
          ) : (
            <>
              <TextInput
                value={code}
                onChangeText={(value) => setCode(sanitizeDeliveryCode(value))}
                placeholder="••••"
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('mobile.riderCodeLabel')}
                keyboardType="number-pad"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                maxLength={4}
                maxFontSizeMultiplier={1.2}
                style={styles.codeInput}
              />
              <BigButton
                label={
                  busyAction === 'verify'
                    ? t('mobile.riderCodeVerifying')
                    : t('mobile.riderCodeVerify')
                }
                tone="primary"
                busy={busyAction === 'verify'}
                disabled={busyAction !== null || code.length !== 4}
                onPress={() => void doVerify()}
              />
            </>
          )}
        </View>
      ) : null}

      {stage !== 'pickup' && verified ? (
        <View style={styles.block}>
          <Text style={styles.cardLine} accessibilityLiveRegion="polite">
            {t('mobile.riderCodeVerified')}
          </Text>
          <BigButton
            label={
              busyAction === 'deliver'
                ? t('mobile.riderDelivering')
                : t('mobile.riderDeliverAction')
            }
            tone="primary"
            busy={busyAction === 'deliver'}
            disabled={busyAction !== null}
            onPress={() => void doDeliver()}
          />
        </View>
      ) : null}

      {stage === 'pickup' ? (
        showDrop ? (
          <View style={styles.block}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('mobile.riderDropTitle')}
            </Text>
            <Text style={styles.cardLine}>{t('mobile.riderDropBody')}</Text>
            <Text style={styles.fieldLabel}>{t('mobile.riderDropReasonLabel')}</Text>
            <ReasonPicker
              keys={DROP_REASON_KEYS}
              labelPrefix="mobile.riderDropReason"
              choice={dropChoice}
              onChoice={setDropChoice}
              otherText={dropOther}
              onOtherText={setDropOther}
            />
            <BigButton
              label={
                busyAction === 'drop' ? t('mobile.riderDropping') : t('mobile.riderDropConfirm')
              }
              tone="danger"
              busy={busyAction === 'drop'}
              disabled={busyAction !== null}
              onPress={() => void doDrop()}
            />
            <SecondaryButton label={t('common.cancel')} onPress={() => setShowDrop(false)} />
          </View>
        ) : (
          <SecondaryButton label={t('mobile.riderDropAction')} onPress={() => setShowDrop(true)} />
        )
      ) : null}

      {stage !== 'pickup' ? (
        showFailure ? (
          <View style={styles.block}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('mobile.riderFailedTitle')}
            </Text>
            <Text style={styles.cardLine}>{t('mobile.riderFailedBody')}</Text>
            <Text style={styles.fieldLabel}>{t('mobile.riderFailedReasonLabel')}</Text>
            <ReasonPicker
              keys={FAILURE_REASON_KEYS}
              labelPrefix="mobile.riderFailureReason"
              choice={failureChoice}
              onChoice={setFailureChoice}
              otherText={failureOther}
              onOtherText={setFailureOther}
            />
            <BigButton
              label={
                busyAction === 'failed'
                  ? t('mobile.riderFailedSending')
                  : t('mobile.riderFailedConfirm')
              }
              tone="danger"
              busy={busyAction === 'failed'}
              disabled={busyAction !== null}
              onPress={() => void doReportFailure()}
            />
            <SecondaryButton label={t('common.cancel')} onPress={() => setShowFailure(false)} />
          </View>
        ) : (
          <SecondaryButton
            label={
              stage === 'failure-pending'
                ? t('mobile.riderFailedUpdate')
                : t('mobile.riderFailedAction')
            }
            onPress={() => setShowFailure(true)}
          />
        )
      ) : null}
    </Card>
  );
}

/**
 * Active delivery alone (Packages tab, design sheet): the same
 * current-delivery card the dashboard ops panel shows, with its
 * navigate (maps deep-link) and mark-delivered flow intact.
 */
export function RiderActiveDelivery() {
  const { current } = useRiderOps();
  if (current.status !== 'ready' || current.data === null) return null;
  return <CurrentDeliveryCard order={current.data} />;
}

// ---- today's summary ------------------------------------------------------------------------

function TodayCard() {
  const { t, locale } = useApp();
  const { today, refreshOps } = useRiderOps();
  return (
    <Card>
      <CardTitle title={t('mobile.riderTodayTitle')} />
      {today.status === 'loading' || today.status === 'idle' ? <LoadingState /> : null}
      {today.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderTodayError')}
          error={renderApiError(today.error, locale)}
          onRetry={() => void refreshOps()}
        />
      ) : null}
      {today.status === 'ready' && today.data !== null ? (
        <View style={styles.block}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t('mobile.riderTodayDeliveries')}</Text>
            <Text style={styles.summaryValue}>
              {localizeDigits(String(today.data.deliveries), locale === 'ne')}
            </Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t('rider.todayEarnings')}</Text>
            <Text style={styles.summaryValue}>{formatCardMoney(today.data.earnings, locale)}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t('mobile.riderTodayCodCollected')}</Text>
            <Text style={styles.summaryValue}>
              {formatCardMoney(today.data.codCollected, locale)}
            </Text>
          </View>
          <Text style={styles.hint}>
            {today.data.codOrders === 1
              ? t('mobile.riderTodayCodOrdersOne')
              : t('mobile.riderTodayCodOrders', {
                  count: localizeDigits(String(today.data.codOrders), locale === 'ne'),
                })}
          </Text>
          {today.data.truncated ? (
            <Text style={styles.hint}>{t('mobile.riderTodayTruncated')}</Text>
          ) : null}
          <Text style={styles.hint}>{t('mobile.riderTodayMoneyHint')}</Text>
        </View>
      ) : null}
    </Card>
  );
}

// ---- panel -------------------------------------------------------------------------------------

export function RiderOpsPanel({ profile }: { profile: RiderProfile }) {
  const { t, locale } = useApp();
  const {
    offers,
    current,
    completion,
    dismissCompletion,
    notice,
    dismissNotice,
    serverOffsetMs,
    refreshOps,
  } = useRiderOps();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const live =
    offers.status === 'ready' && offers.data !== null
      ? liveOffers(offers.data, nowMs, serverOffsetMs)
      : [];

  // Countdown tick only while an offer is on screen.
  useEffect(() => {
    if (live.length === 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [live.length]);

  const hasCurrent = current.status === 'ready' && current.data !== null;
  const online = profile.status === 'online';

  return (
    <View style={styles.panel}>
      {notice !== null ? (
        <View style={styles.block}>
          <InfoBanner message={notice} />
          <SecondaryButton label={t('common.confirm')} onPress={dismissNotice} />
        </View>
      ) : null}

      {completion !== null ? (
        <Card>
          <CardTitle title={t('mobile.riderDeliveredTitle')} />
          <Text style={styles.cardLine} accessibilityLiveRegion="polite">
            {t('mobile.riderDeliveredBody', {
              number: formatOrderNumber(completion.orderNumber, locale),
              fee: formatCardMoney(completion.riderFee, locale),
            })}
          </Text>
          {completion.paymentMethod === 'cod' ? (
            <Text style={styles.feeLine}>
              {t('mobile.riderDeliveredCod', {
                amount: formatCardMoney(completion.codCollectedAmount, locale),
              })}
            </Text>
          ) : null}
          <SecondaryButton label={t('common.confirm')} onPress={dismissCompletion} />
        </Card>
      ) : null}

      <SharingCard profile={profile} />

      {current.status === 'error' ? (
        <Card>
          <ErrorState
            title={t('mobile.riderCurrentError')}
            error={renderApiError(current.error, locale)}
            onRetry={() => void refreshOps()}
          />
        </Card>
      ) : null}
      {hasCurrent && current.data !== null ? <CurrentDeliveryCard order={current.data} /> : null}

      {online && !hasCurrent ? (
        <>
          {offers.status === 'error' ? (
            <Card>
              <ErrorState
                title={t('mobile.riderOffersError')}
                error={renderApiError(offers.error, locale)}
                onRetry={() => void refreshOps()}
              />
            </Card>
          ) : null}
          {live.map((offer) => (
            <OfferCard key={offer.id} offer={offer} nowMs={nowMs} />
          ))}
          {live.length === 0 && offers.status === 'ready' ? (
            <Text style={styles.cardLine} accessibilityLiveRegion="polite">
              {t('mobile.riderWaitingOffers')}
            </Text>
          ) : null}
        </>
      ) : null}

      <TodayCard />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 14 },
  requestCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 18,
    gap: 12,
    ...cardShadow,
  },
  stepper: { flexDirection: 'row', paddingVertical: 4 },
  stepCell: { flex: 1, alignItems: 'center', gap: 6 },
  stepDotRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  stepLine: { flex: 1, height: 2, backgroundColor: theme.border },
  stepLineDone: { backgroundColor: theme.primary },
  stepLineHidden: { backgroundColor: 'transparent' },
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: 999,
    backgroundColor: theme.card,
    borderWidth: 2,
    borderColor: theme.border,
  },
  stepDotDone: { backgroundColor: theme.primary, borderColor: theme.primary },
  stepDotActive: { backgroundColor: theme.cta, borderColor: theme.cta },
  stepLabel: { fontSize: 12, fontWeight: '600', color: theme.muted, textAlign: 'center' },
  stepLabelActive: { color: theme.ink, fontWeight: '800' },
  codStrip: {
    backgroundColor: theme.peach,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  prepaidStrip: { backgroundColor: '#EAF6EE' },
  prepaidLine: { color: theme.freshText },
  requestEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: theme.orangeText,
  },
  block: { gap: 10 },
  cardLine: { fontSize: 15, lineHeight: 22, color: theme.muted },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  fieldError: { fontSize: 15, lineHeight: 21, color: theme.danger },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: theme.ink, marginTop: 6 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  jobStore: { fontSize: 18, fontWeight: '800', color: theme.ink },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  routeDot: { width: 14, height: 14, borderRadius: 999 },
  routeDotPickup: { backgroundColor: theme.primary },
  routeDotDrop: { backgroundColor: theme.cta },
  feeLine: { fontSize: 17, fontWeight: '800', color: theme.orangeText },
  countdown: { fontSize: 20, fontWeight: '800', color: theme.orangeText },
  countdownUrgent: { color: theme.danger },
  jobRow: {
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingTop: 12,
    gap: 10,
  },
  buttonRow: { flexDirection: 'row', gap: 12 },
  buttonCell: { flex: 1 },
  bigButton: {
    minHeight: 56,
    borderRadius: 12,
    ...cardShadow,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  bigPrimary: { backgroundColor: theme.cta },
  bigAccent: { backgroundColor: theme.cta },
  bigAccentText: { color: theme.onPrimary },
  bigSecondary: { borderWidth: 1.5, borderColor: '#C4BBA8', backgroundColor: theme.card },
  bigDanger: { borderWidth: 1.5, borderColor: theme.danger, backgroundColor: theme.card },
  bigPressed: { opacity: 0.85 },
  bigDisabled: { opacity: 0.5 },
  bigButtonText: { fontSize: 18, fontWeight: '700', color: theme.onPrimary, textAlign: 'center' },
  bigSecondaryText: { color: theme.primary },
  bigDangerText: { color: theme.danger },
  codeInput: {
    minHeight: 64,
    borderWidth: 1.5,
    borderColor: '#D8D2C4',
    borderRadius: 12,
    backgroundColor: theme.card,
    fontSize: 32,
    fontWeight: '700',
    letterSpacing: 12,
    textAlign: 'center',
    color: theme.ink,
    paddingHorizontal: 16,
  },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  summaryLabel: { fontSize: 16, color: theme.muted, flexShrink: 1 },
  summaryValue: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
});
