import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { Card, CardTitle, CartLineRow, MoneyRow } from '../../../src/components/checkout-ui';
import { FreeDeliveryBar } from '../../../src/components/commerce-ui';
import { EmptyState, ErrorState, LoadingState, Notice } from '../../../src/components/discovery-ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import {
  InfoBanner,
  PrimaryButton,
  ReplacementCallout,
  SecondaryButton,
  StickyActionBar,
} from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import {
  nonEmptyCarts,
  priceChangedLines,
  priceChangePending,
  type CartLine,
  type CartListItem,
} from '../../../src/lib/checkout';
import { useCustomer } from '../../../src/lib/customer-provider';
import { buildStoresQuery, formatCardMoney, localizedName } from '../../../src/lib/discovery';
import { renderApiError } from '../../../src/lib/errors';
import { formatCount } from '../../../src/lib/orders';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Cart tab (T10.04): per-store carts in API order, line steppers
 * on the min/max/step grid, remove, clear (confirmed inline),
 * server stock/price-change warnings with price acknowledgement,
 * and checkout per store. Every figure is the server's; mutations
 * merge the whole-cart envelope back through the provider.
 */
export default function CartScreen() {
  const { t, locale } = useApp();
  const router = useRouter();
  const {
    carts,
    cartsStatus,
    cartsError,
    cartsFromCache,
    refreshCarts,
    mutateCart,
    pendingCartMutations,
    cartSyncConflicts,
    dismissCartSyncConflicts,
    acknowledgedPrices,
    acknowledgePrices,
    location,
  } = useCustomer();
  const [refreshing, setRefreshing] = useState(false);
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [clearConfirmStoreId, setClearConfirmStoreId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const usable = nonEmptyCarts(carts);
  // Free-delivery thresholds live on the store list, not the cart
  // summary; a failed read simply hides the progress bar.
  const stores = useResource(
    'cart-stores',
    () =>
      getApiClient().operations.listStores({
        query: buildStoresQuery({ location, limit: 50 }),
      }),
    locale,
  );
  const thresholdByStore = new Map(
    stores.state.status === 'ready'
      ? stores.state.data.items.map((store) => [store.id, store.freeDeliveryAbove])
      : [],
  );

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshCarts();
    } catch {
      // The classified error is already in cartsError; a failed
      // refresh keeps the carts on screen.
    } finally {
      setRefreshing(false);
    }
  };

  // Mutations go through the provider so offline intent queues
  // and replays in order (T10.09); 'queued' is a success state
  // with its own copy, not an error.
  const mutateLine = async (
    cart: CartListItem,
    line: CartLine,
    mutation: { kind: 'update'; quantity: string } | { kind: 'remove' },
    done?: string,
  ) => {
    if (busyLineId !== null) return;
    setBusyLineId(line.id);
    setNotice(null);
    try {
      const outcome = await mutateCart({
        ...mutation,
        storeId: cart.storeId,
        itemId: line.id,
        queuedAtMs: Date.now(),
      });
      if (outcome === 'queued') {
        setNotice({ message: t('mobile.cartChangeQueued'), isError: false });
      } else if (done !== undefined) {
        setNotice({ message: done, isError: false });
      }
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
      void refreshCarts().catch(() => undefined);
    } finally {
      setBusyLineId(null);
    }
  };

  const clearCart = async (cart: CartListItem) => {
    setBusyLineId(`clear-${cart.storeId}`);
    setNotice(null);
    try {
      const outcome = await mutateCart({
        kind: 'clear',
        storeId: cart.storeId,
        queuedAtMs: Date.now(),
      });
      setClearConfirmStoreId(null);
      setNotice({
        message: outcome === 'queued' ? t('mobile.cartChangeQueued') : t('web.cart.cleared'),
        isError: false,
      });
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusyLineId(null);
    }
  };

  const header = (
    <View style={styles.header}>
      <Text style={styles.title} accessibilityRole="header">
        {t('web.cart.title')}
      </Text>
      <Notice notice={notice} />
      {cartsFromCache ? <SavedDataNote /> : null}
      {pendingCartMutations.length > 0 ? (
        <InfoBanner message={t('mobile.cartPendingSync', { count: pendingCartMutations.length })} />
      ) : null}
      {cartSyncConflicts.length > 0 ? (
        <>
          <InfoBanner message={t('mobile.cartSyncFailed', { count: cartSyncConflicts.length })} />
          <SecondaryButton label={t('common.confirm')} onPress={dismissCartSyncConflicts} />
        </>
      ) : null}
    </View>
  );

  if (cartsStatus === 'loading') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState label={t('web.cart.loading')} />
      </View>
    );
  }
  if (cartsStatus === 'error') {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.cart.errorTitle')}
          error={renderApiError(cartsError, locale)}
          onRetry={() => void refresh()}
        />
      </View>
    );
  }

  const singleCart = usable.length === 1 ? usable[0] : undefined;
  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={theme.primary}
          />
        }
      >
        {header}
        {usable.length === 0 ? (
          <EmptyState
            title={t('web.cart.emptyTitle')}
            body={t('web.cart.emptyDescription')}
            actionLabel={t('web.cart.continueShopping')}
            onAction={() => router.push('/(customer)/(tabs)/stores' as Href)}
          />
        ) : (
          usable.map((cart, cartIndex) => {
            const storeName = localizedName(cart.store.nameEn, cart.store.nameNe, locale);
            const pricePending = priceChangePending(cart, acknowledgedPrices);
            const changed = priceChangedLines(cart);
            const storeUnavailable = cart.store.status !== 'approved';
            return (
              <View key={cart.storeId} style={styles.cartBlock}>
                <Text style={styles.packageLabel}>
                  {t('web.cart.packageOf', { index: cartIndex + 1, total: usable.length })}
                </Text>
                <View style={styles.storeRow}>
                  <Text style={styles.storeName} accessibilityRole="header">
                    {storeName}
                  </Text>
                  <Text style={styles.storeMeta}>
                    {cart.itemCount === 1
                      ? t('web.cart.itemCountOne')
                      : t('web.cart.itemsCount', { count: formatCount(cart.itemCount, locale) })}
                  </Text>
                </View>
                {storeUnavailable || !cart.store.openNow ? (
                  <InfoBanner message={t('web.cart.storeUnavailable')} />
                ) : null}
                {cart.items.map((line) => (
                  <CartLineRow
                    key={line.id}
                    line={line}
                    busy={busyLineId !== null}
                    onStep={(quantity) => void mutateLine(cart, line, { kind: 'update', quantity })}
                    onRemove={() =>
                      void mutateLine(
                        cart,
                        line,
                        { kind: 'remove' },
                        t('web.cart.removedItem', {
                          name: localizedName(line.productNameEn, line.productNameNe, locale),
                        }),
                      )
                    }
                  />
                ))}

                {pricePending ? (
                  <Card>
                    <CardTitle title={t('web.cart.priceChangedTitle')} />
                    <Text style={styles.note}>{t('web.cart.priceChangedDescription')}</Text>
                    {changed.map((line) => (
                      <Text key={line.id} style={styles.note}>
                        {t('web.cart.priceChangedLine', {
                          name: localizedName(line.productNameEn, line.productNameNe, locale),
                          was: formatCardMoney(line.unitPriceAtAdd, locale),
                          now: formatCardMoney(line.currentUnitPrice, locale),
                        })}
                      </Text>
                    ))}
                    <SecondaryButton
                      label={t('web.cart.acceptPrices')}
                      onPress={() => acknowledgePrices(cart)}
                    />
                  </Card>
                ) : null}

                <SecondaryButton
                  label={t('web.cart.continueShopping')}
                  onPress={() => router.push(`/(customer)/store/${cart.storeId}` as Href)}
                />
                <ReplacementCallout />
                <Card>
                  <CardTitle title={t('web.checkout.summaryTitle')} />
                  <FreeDeliveryBar
                    subtotal={cart.subtotal}
                    threshold={thresholdByStore.get(cart.storeId) ?? null}
                  />
                  <MoneyRow
                    label={
                      cart.itemCount === 1
                        ? t('web.cart.itemCountOne')
                        : t('web.cart.itemsCount', { count: formatCount(cart.itemCount, locale) })
                    }
                    value={formatCardMoney(cart.subtotal, locale)}
                  />
                  <MoneyRow
                    label={t('order.subtotal')}
                    value={formatCardMoney(cart.subtotal, locale)}
                    emphasis
                  />
                  <Text style={styles.note}>{t('web.cart.subtotalNote')}</Text>
                  {usable.length > 1 ? (
                    <PrimaryButton
                      label={`${t('web.cart.checkout')} · ${formatCardMoney(cart.subtotal, locale)}`}
                      onPress={() =>
                        router.push(`/(customer)/checkout?storeId=${cart.storeId}` as Href)
                      }
                    />
                  ) : null}
                  {clearConfirmStoreId === cart.storeId ? (
                    <>
                      <Text style={styles.note}>{t('web.cart.clearConfirm')}</Text>
                      <SecondaryButton
                        label={t('web.cart.clearYes')}
                        onPress={() => void clearCart(cart)}
                        busy={busyLineId === `clear-${cart.storeId}`}
                      />
                      <SecondaryButton
                        label={t('common.cancel')}
                        onPress={() => setClearConfirmStoreId(null)}
                      />
                    </>
                  ) : (
                    <SecondaryButton
                      label={t('web.cart.clearCart')}
                      onPress={() => setClearConfirmStoreId(cart.storeId)}
                    />
                  )}
                </Card>
              </View>
            );
          })
        )}
      </ScrollView>
      {singleCart !== undefined ? (
        <StickyActionBar>
          <PrimaryButton
            label={`${t('web.cart.checkout')} · ${formatCardMoney(singleCart.subtotal, locale)}`}
            onPress={() =>
              router.push(`/(customer)/checkout?storeId=${singleCart.storeId}` as Href)
            }
          />
        </StickyActionBar>
      ) : null}
    </View>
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
  header: { gap: 10 },
  title: { fontSize: 26, fontWeight: '800', color: theme.ink, letterSpacing: -0.4 },
  cartBlock: { gap: 12 },
  storeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  storeName: { flex: 1, fontSize: 20, fontWeight: '700', color: theme.ink },
  storeMeta: { fontSize: 14, color: theme.muted },
  note: { fontSize: 14, lineHeight: 20, color: theme.muted },
  packageLabel: { fontSize: 13, fontWeight: '800', color: theme.orangeText },
});
