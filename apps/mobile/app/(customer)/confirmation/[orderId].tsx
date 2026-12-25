import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { localizeDigits } from '@etarkari/shared/i18n';
import { Card, CardTitle, MoneyRow } from '../../../src/components/checkout-ui';
import { ErrorState, LoadingState } from '../../../src/components/discovery-ui';
import { PayOnlinePanel } from '../../../src/components/online-payment-ui';
import { InfoBanner, PrimaryButton, SecondaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import type { PlaceOrderResponse } from '../../../src/lib/checkout';
import { useCustomer } from '../../../src/lib/customer-provider';
import { formatCardMoney, formatQuantityLabel, localizedName } from '../../../src/lib/discovery';
import { renderApiError, type RenderedApiError } from '../../../src/lib/errors';
import { isOnlineMethod } from '../../../src/lib/online-payment';
import { formatOrderDate, formatOrderNumber, type OrderDetail } from '../../../src/lib/orders';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * Order confirmation (T10.04): the delivery code from the
 * placement 201, shown prominently and exactly once. The code
 * arrives in provider memory (`lastPlacement`) and is cleared
 * when the customer leaves this screen; it is never persisted,
 * never logged, and no read can return it again (only its HMAC
 * is stored). A replay placement (`deliveryCode: null`), a
 * refresh, or a deep link here loads the order detail and says
 * honestly that the code cannot be shown again.
 */
export default function ConfirmationScreen() {
  const { t, locale, config, sessionStatus } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId: string }>();
  const orderId = params.orderId;
  const { lastPlacement, setLastPlacement } = useCustomer();
  const placed: PlaceOrderResponse | null =
    lastPlacement !== null && lastPlacement.id === orderId ? lastPlacement : null;

  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Without the in-memory placement (refresh/deep link/replay),
  // load the order so the screen still confirms what exists.
  useEffect(() => {
    if (placed !== null || sessionStatus !== 'signed-in') return;
    let cancelled = false;
    setLoadError(null);
    getApiClient()
      .operations.getOrder({ path: { id: orderId } })
      .then((order) => {
        if (!cancelled) setDetail(order);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(renderApiError(error, locale));
      });
    return () => {
      cancelled = true;
    };
  }, [placed, orderId, locale, attempt, sessionStatus]);

  const leave = (href: Href) => {
    // The code has been shown; drop the in-memory handoff so it
    // cannot resurface on a later visit to this route.
    setLastPlacement(null);
    router.replace(href);
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (placed === null && detail === null) {
    return (
      <View style={styles.screen}>
        {loadError !== null ? (
          <ErrorState
            title={t('web.checkout.confirmationError')}
            error={loadError}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : (
          <LoadingState label={t('web.checkout.confirmationLoading')} />
        )}
      </View>
    );
  }

  const orderNumber = placed?.orderNumber ?? detail?.orderNumber ?? '';
  const storeName =
    detail !== null ? localizedName(detail.store.nameEn, detail.store.nameNe, locale) : null;
  const total = placed?.total ?? detail?.total ?? null;
  const paymentStatus = placed?.paymentStatus ?? detail?.paymentStatus ?? null;
  const paymentMethod = placed?.paymentMethod ?? detail?.paymentMethod ?? null;
  const scheduledFor = placed?.scheduledFor ?? detail?.scheduledFor ?? null;
  const deliveryCode = placed?.deliveryCode ?? null;
  const supportPhone = config?.supportPhone ?? '';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      <Text style={styles.title} accessibilityRole="header">
        {t('web.checkout.confirmationTitle')}
      </Text>
      <Text style={styles.note}>
        {storeName !== null
          ? t('web.checkout.confirmationDescription', {
              orderNumber: formatOrderNumber(orderNumber, locale),
              store: storeName,
            })
          : t('web.checkout.confirmationDescriptionNoStore', {
              orderNumber: formatOrderNumber(orderNumber, locale),
            })}
      </Text>

      {deliveryCode !== null ? (
        <View style={styles.codeCard}>
          <Text style={styles.codeTitle}>{t('order.deliveryCode')}</Text>
          <Text
            style={styles.code}
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.2}
            accessibilityLabel={deliveryCode.split('').join(' ')}
            accessibilityLiveRegion="polite"
          >
            {localizeDigits(deliveryCode, locale === 'ne')}
          </Text>
          <Text style={styles.codeNote}>{t('web.checkout.deliveryCodeWarning')}</Text>
          <Text style={styles.codeNote}>{t('order.deliveryCodeHelp')}</Text>
        </View>
      ) : (
        <>
          <InfoBanner message={t('web.checkout.deliveryCodeUnavailable')} />
          {supportPhone !== '' ? (
            <SecondaryButton
              label={t('mobile.supportCall', { phone: supportPhone })}
              onPress={() => void Linking.openURL(`tel:${supportPhone}`).catch(() => undefined)}
            />
          ) : null}
        </>
      )}

      <Card>
        <CardTitle
          title={t('web.checkout.orderNumber', {
            orderNumber: formatOrderNumber(orderNumber, locale),
          })}
        />
        {placed !== null ? (
          <>
            {placed.items.map((item, index) => (
              <MoneyRow
                key={`${item.variantId}-${index}`}
                label={`${localizedName(item.productNameEn, item.productNameNe, locale)} · ${formatQuantityLabel(item.quantity, item.unit, locale, t)}`}
                value={formatCardMoney(item.lineTotal, locale)}
              />
            ))}
            <MoneyRow
              label={t('order.subtotal')}
              value={formatCardMoney(placed.subtotal, locale)}
            />
            <MoneyRow
              label={t('order.deliveryFee')}
              value={formatCardMoney(placed.deliveryFee, locale)}
            />
          </>
        ) : null}
        {total !== null ? (
          <MoneyRow label={t('order.total')} value={formatCardMoney(total, locale)} emphasis />
        ) : null}
        {paymentStatus !== null ? (
          <Text style={styles.note}>
            {t('web.checkout.paymentStatus', {
              status:
                paymentStatus === 'paid'
                  ? t('web.checkout.paymentPaid')
                  : t('web.checkout.paymentPending'),
            })}
          </Text>
        ) : null}
        {scheduledFor !== null ? (
          <Text style={styles.note}>
            {t('web.checkout.scheduledFor', { date: formatOrderDate(scheduledFor, locale) })}
          </Text>
        ) : null}
      </Card>

      {paymentMethod !== null && isOnlineMethod(paymentMethod) && paymentStatus !== 'paid' ? (
        <PayOnlinePanel
          orderId={orderId}
          preferredMethod={paymentMethod}
          showCodeWarning={deliveryCode !== null}
        />
      ) : null}

      <PrimaryButton
        label={t('web.checkout.viewOrder')}
        onPress={() => leave(`/(customer)/order/${orderId}` as Href)}
      />
      <SecondaryButton
        label={t('web.cart.continueShopping')}
        onPress={() => leave('/(customer)/(tabs)' as Href)}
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
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  note: { fontSize: 15, lineHeight: 22, color: theme.muted },
  codeCard: {
    backgroundColor: theme.primary,
    borderRadius: 16,
    padding: 20,
    gap: 8,
    alignItems: 'center',
  },
  codeTitle: { fontSize: 16, fontWeight: '700', color: theme.onPrimary },
  code: { fontSize: 48, fontWeight: '800', letterSpacing: 8, color: theme.onPrimary },
  codeNote: { fontSize: 14, lineHeight: 20, color: theme.onPrimary, textAlign: 'center' },
});
